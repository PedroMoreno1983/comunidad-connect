-- Run only against an isolated database with the migrations applied.
BEGIN;

DO $test$
DECLARE
  v_no_invite UUID := gen_random_uuid();
  v_personal UUID := gen_random_uuid();
  v_oauth UUID := gen_random_uuid();
  v_resident UUID := gen_random_uuid();
  v_community UUID := gen_random_uuid();
  v_token UUID;
  v_expired UUID;
BEGIN
  IF has_function_privilege('anon', 'public.issue_personal_signup_permit(text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.issue_personal_signup_permit(text)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.issue_personal_signup_permit(text)', 'EXECUTE')
     OR has_schema_privilege('anon', 'convive_auth_private', 'USAGE')
     OR has_schema_privilege('authenticated', 'convive_auth_private', 'USAGE') THEN
    RAISE EXCEPTION 'Unexpected personal signup permit privileges';
  END IF;

  SET LOCAL ROLE service_role;
  v_token := public.issue_personal_signup_permit('PERSONAL@example.test');
  v_expired := public.issue_personal_signup_permit('expired@example.test');
  RESET ROLE;

  UPDATE convive_auth_private.personal_signup_permits SET expires_at = now() - interval '1 minute'
    WHERE digest = sha256(convert_to('expired@example.test:' || v_expired::text, 'UTF8'));

  BEGIN
    INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
      VALUES (v_no_invite, 'anonymous@example.test', '{"provider":"email"}', '{}');
    RAISE EXCEPTION 'Unapproved email signup was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'A valid invitation code is required' THEN RAISE; END IF;
  END;

  BEGIN
    INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
      VALUES (gen_random_uuid(), 'other@example.test', '{"provider":"email"}', jsonb_build_object('convive_personal_permit', v_token));
    RAISE EXCEPTION 'Permit was not bound to its email';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'A valid invitation code is required' THEN RAISE; END IF;
  END;

  BEGIN
    INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
      VALUES (gen_random_uuid(), 'expired@example.test', '{"provider":"email"}', jsonb_build_object('convive_personal_permit', v_expired));
    RAISE EXCEPTION 'Expired permit was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'A valid invitation code is required' THEN RAISE; END IF;
  END;

  BEGIN
    INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
      VALUES (v_no_invite, 'personal@example.test', '{"provider":"email"}',
        jsonb_build_object('invite_code', 'INVALID_QA_CODE', 'convive_personal_permit', v_token));
    RAISE EXCEPTION 'Invalid community invitation was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'A valid invitation code is required' THEN RAISE; END IF;
  END;

  INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
    VALUES (v_personal, 'personal@example.test', '{"provider":"email"}', jsonb_build_object('convive_personal_permit', v_token));

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_personal AND role = 'resident' AND community_id IS NULL AND unit_id IS NULL)
     OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_personal AND email_confirmed_at IS NULL)
     OR EXISTS (SELECT 1 FROM convive_auth_private.personal_signup_permits
        WHERE digest = sha256(convert_to('personal@example.test:' || v_token::text, 'UTF8'))) THEN
    RAISE EXCEPTION 'Personal signup must create only a standalone, unconfirmed profile and consume its permit';
  END IF;

  INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
    VALUES (v_oauth, 'oauth@example.test', '{"provider":"google"}', '{}');
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_oauth AND role = 'resident' AND community_id IS NULL) THEN
    RAISE EXCEPTION 'OAuth personal signup regressed';
  END IF;

  INSERT INTO public.communities (id, name, resident_code) VALUES (v_community, 'QA - rollback', 'QA_TEST_RESIDENT');
  INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
    VALUES (v_resident, 'resident@example.test', '{"provider":"email"}',
      '{"invite_code":"QA_TEST_RESIDENT","department_number":"201"}');

  IF NOT EXISTS (SELECT 1 FROM public.profiles p JOIN public.units u ON u.id = p.unit_id
    WHERE p.id = v_resident AND p.community_id = v_community AND p.role = 'resident' AND u.community_id = v_community) THEN
    RAISE EXCEPTION 'Resident signup with a valid code regressed';
  END IF;
END;
$test$;

ROLLBACK;
