-- Authorize only server-approved personal email signups at auth.users INSERT time.
BEGIN;

CREATE SCHEMA convive_auth_private;
REVOKE ALL ON SCHEMA convive_auth_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA convive_auth_private TO service_role;

CREATE TABLE convive_auth_private.personal_signup_permits (
  digest BYTEA PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE convive_auth_private.personal_signup_permits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE convive_auth_private.personal_signup_permits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE convive_auth_private.personal_signup_permits TO service_role;

CREATE FUNCTION public.issue_personal_signup_permit(p_email TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  v_token UUID := pg_catalog.gen_random_uuid();
  v_now TIMESTAMPTZ := pg_catalog.statement_timestamp();
BEGIN
  DELETE FROM convive_auth_private.personal_signup_permits WHERE expires_at <= v_now;
  INSERT INTO convive_auth_private.personal_signup_permits (digest, expires_at)
  VALUES (
    pg_catalog.sha256(pg_catalog.convert_to(
      pg_catalog.lower(pg_catalog.btrim(p_email)) || ':' || v_token::TEXT, 'UTF8'
    )),
    v_now + INTERVAL '5 minutes'
  );
  RETURN v_token;
END;
$function$;

REVOKE ALL ON FUNCTION public.issue_personal_signup_permit(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_personal_signup_permit(TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_community_id UUID;
  v_name TEXT;
  v_role TEXT;
  v_invite_code TEXT;
  v_department TEXT;
  v_unit_id UUID;
  v_tower TEXT;
  v_floor INTEGER;
  v_numeric_part TEXT;
  v_provider TEXT;
  v_personal_permit BOOLEAN := FALSE;
BEGIN
  v_invite_code := UPPER(BTRIM(COALESCE(NEW.raw_user_meta_data->>'invite_code', '')));
  v_provider := COALESCE(NEW.raw_app_meta_data->>'provider', 'email');

  v_name := COALESCE(
    NULLIF(NEW.raw_user_meta_data->>'full_name', ''),
    NULLIF(NEW.raw_user_meta_data->>'name', ''),
    NEW.email
  );

  SELECT c.id,
         CASE
           WHEN c.resident_code = v_invite_code THEN 'resident'
           WHEN c.concierge_code = v_invite_code THEN 'concierge'
           WHEN c.admin_code = v_invite_code THEN 'admin'
         END
    INTO v_community_id, v_role
  FROM public.communities c
  WHERE v_invite_code <> ''
    AND (c.resident_code = v_invite_code
      OR c.concierge_code = v_invite_code
      OR c.admin_code = v_invite_code)
  LIMIT 1;

  IF v_community_id IS NULL OR v_role IS NULL THEN
    -- GoTrue applies admin app_metadata after INSERT. User metadata is not
    -- trusted: consume an unexpired server-issued permit bound to this email.
    IF v_provider = 'email' AND v_invite_code = '' AND
        NEW.raw_user_meta_data ? 'convive_personal_permit' THEN
      DELETE FROM convive_auth_private.personal_signup_permits
      WHERE digest = pg_catalog.sha256(pg_catalog.convert_to(
        pg_catalog.lower(pg_catalog.btrim(NEW.email)) || ':' ||
        (NEW.raw_user_meta_data->>'convive_personal_permit'), 'UTF8'
      ))
      AND expires_at > pg_catalog.statement_timestamp()
      RETURNING TRUE INTO v_personal_permit;
    END IF;
    IF v_provider <> 'email' OR v_personal_permit IS TRUE THEN
      INSERT INTO public.profiles (id, name, full_name, email, role, community_id)
      VALUES (NEW.id, v_name, v_name, NEW.email, 'resident', NULL)
      ON CONFLICT (id) DO NOTHING;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'A valid invitation code is required';
  END IF;

  v_department := NULLIF(BTRIM(COALESCE(
    NEW.raw_user_meta_data->>'department_number',
    NEW.raw_user_meta_data->>'unit_number',
    ''
  )), '');

  INSERT INTO public.profiles (id, name, full_name, email, role, community_id, department_number)
  VALUES (NEW.id, v_name, v_name, NEW.email, v_role, v_community_id, v_department)
  ON CONFLICT (id) DO UPDATE SET
    name = COALESCE(public.profiles.name, EXCLUDED.name),
    full_name = COALESCE(public.profiles.full_name, EXCLUDED.full_name),
    email = COALESCE(public.profiles.email, EXCLUDED.email),
    role = EXCLUDED.role,
    community_id = EXCLUDED.community_id,
    department_number = COALESCE(public.profiles.department_number, EXCLUDED.department_number);

  IF v_role = 'resident' AND v_department IS NOT NULL THEN
    SELECT id INTO v_unit_id
    FROM public.units
    WHERE community_id = v_community_id
      AND number = v_department
    LIMIT 1;

    IF v_unit_id IS NULL THEN
      v_tower := COALESCE((regexp_match(v_department, '^(?:torre\s*)?([A-Za-z])[-\s]?'))[1], 'A');
      v_numeric_part := (regexp_match(v_department, '\d+'))[1];
      v_floor := CASE
        WHEN v_numeric_part IS NOT NULL AND v_numeric_part::INTEGER >= 100 THEN GREATEST(1, FLOOR(v_numeric_part::INTEGER / 100)::INTEGER)
        ELSE 1
      END;

      INSERT INTO public.units (community_id, tower, number, floor, type, owner_id, resident_profile_id)
      VALUES (v_community_id, UPPER(v_tower), v_department, v_floor, 'apartment', NEW.id, NEW.id)
      RETURNING id INTO v_unit_id;
    ELSE
      UPDATE public.units
      SET owner_id = COALESCE(owner_id, NEW.id),
          resident_profile_id = COALESCE(resident_profile_id, NEW.id)
      WHERE id = v_unit_id;
    END IF;

    UPDATE public.profiles
    SET unit_id = v_unit_id,
        department_number = v_department
    WHERE id = NEW.id;
  END IF;

  RETURN NEW;
END;
$function$;

COMMIT;
