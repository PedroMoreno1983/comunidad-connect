-- El aviso de una rutina y su próximo horario se confirman juntos.
-- Solo servidor; el destinatario sale de la fila, nunca de la petición.
CREATE OR REPLACE FUNCTION public.complete_coco_routine_delivery(
  p_routine_id uuid,
  p_expected_run_at timestamptz,
  p_run_at timestamptz,
  p_next_run_at timestamptz,
  p_body text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_community_id uuid;
  v_recipient_id uuid;
BEGIN
  IF p_expected_run_at IS NULL OR p_run_at IS NULL OR p_next_run_at IS NULL
    OR p_expected_run_at > p_run_at OR p_next_run_at <= p_run_at
    OR p_body IS NULL OR btrim(p_body) = '' THEN
    RAISE EXCEPTION 'Rutina: ejecución inválida' USING ERRCODE = '22023';
  END IF;

  UPDATE public.coco_routines
    SET last_run_at = p_run_at, next_run_at = p_next_run_at, updated_at = p_run_at
    WHERE id = p_routine_id AND status = 'active' AND next_run_at = p_expected_run_at
      AND created_by IS NOT NULL
    RETURNING community_id, created_by INTO v_community_id, v_recipient_id;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  INSERT INTO public.notifications (user_id, community_id, type, category, title, body, link, read)
    VALUES (v_recipient_id, v_community_id, 'info', 'coco_routine', 'Tu rutina de CoCo', left(p_body, 400), '/chat', false);
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_coco_routine_delivery(uuid, timestamptz, timestamptz, timestamptz, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_coco_routine_delivery(uuid, timestamptz, timestamptz, timestamptz, text)
  TO service_role;
