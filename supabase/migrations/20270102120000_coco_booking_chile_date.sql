-- CoCo reserva para hoy también de noche (02-01-2027).
--
-- coco_create_booking comparaba la fecha con CURRENT_DATE, que en la base es UTC.
-- Desde las 21:00 de Chile (20:00 en invierno) ya es mañana en UTC, y CoCo
-- rechazaba como pasada una reserva para ese mismo día. Solo cambia esa
-- comparación: el resto de la función es igual a 039_coco_atomic_actions.sql.

CREATE OR REPLACE FUNCTION public.coco_create_booking(
  p_community_id uuid,
  p_amenity_id uuid,
  p_user_id uuid,
  p_date date,
  p_start_time time,
  p_end_time time
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_booking_id uuid;
BEGIN
  IF p_date < (now() AT TIME ZONE 'America/Santiago')::date OR p_start_time >= p_end_time THEN
    RAISE EXCEPTION 'INVALID_BOOKING_TIME';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.amenities
    WHERE id = p_amenity_id
      AND community_id = p_community_id
      AND is_active = true
  ) THEN
    RAISE EXCEPTION 'AMENITY_NOT_AVAILABLE';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = p_user_id
      AND community_id = p_community_id
  ) THEN
    RAISE EXCEPTION 'USER_OUTSIDE_COMMUNITY';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(p_community_id::text || ':' || p_amenity_id::text || ':' || p_date::text, 0)
  );

  IF EXISTS (
    SELECT 1
    FROM public.bookings
    WHERE community_id = p_community_id
      AND amenity_id = p_amenity_id
      AND date = p_date
      AND status <> 'cancelled'
      AND start_time < p_end_time
      AND end_time > p_start_time
  ) THEN
    RAISE EXCEPTION 'BOOKING_CONFLICT';
  END IF;

  INSERT INTO public.bookings (
    community_id,
    amenity_id,
    user_id,
    date,
    start_time,
    end_time,
    status
  ) VALUES (
    p_community_id,
    p_amenity_id,
    p_user_id,
    p_date,
    p_start_time,
    p_end_time,
    'confirmed'
  )
  RETURNING id INTO v_booking_id;

  RETURN v_booking_id;
END;
$$;

REVOKE ALL ON FUNCTION public.coco_create_booking(uuid, uuid, uuid, date, time, time) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.coco_create_booking(uuid, uuid, uuid, date, time, time) TO service_role;
