-- ============================================================
-- Lo que CoCo necesita de la base para cerrar sus últimas acciones
-- ============================================================
-- 1. Pedir acceso a los estacionamientos de otro condominio. La función usaba
--    auth.uid(), que con service_role es NULL: el cuerpo pasa a
--    request_parking_access_as(p_user_id, …) y quedan dos entradas, la pantalla
--    y CoCo, con las mismas reglas.
-- 2. Recibo de las acciones de una cuenta personal. Las de una comunidad se
--    registran en operation_events, que exige community_id: sin comunidad CoCo
--    no podía asegurar que la acción se ejecutara una sola vez y no escribía nada.

BEGIN;

CREATE OR REPLACE FUNCTION public.request_parking_access_as(
  p_user_id UUID,
  p_community_id UUID,
  p_message TEXT DEFAULT ''
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_driver_id UUID;
  v_external_enabled BOOLEAN;
  v_access_id UUID;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Se requiere autenticación' USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_driver_id FROM public.parking_drivers WHERE user_id = p_user_id;
  IF v_driver_id IS NULL THEN
    RAISE EXCEPTION 'Registra tu vehículo antes de solicitar acceso' USING ERRCODE = '42501';
  END IF;

  SELECT parking_external_enabled INTO v_external_enabled
  FROM public.communities WHERE id = p_community_id;

  IF v_external_enabled IS NULL THEN
    RAISE EXCEPTION 'La comunidad no existe' USING ERRCODE = '22023';
  END IF;

  IF NOT v_external_enabled THEN
    RAISE EXCEPTION 'Este condominio no recibe conductores externos' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.parking_community_access (driver_id, community_id, message)
  VALUES (v_driver_id, p_community_id, COALESCE(btrim(p_message), ''))
  ON CONFLICT (driver_id, community_id) DO UPDATE
  -- Reintentar tras un rechazo vuelve a dejar la solicitud pendiente; si ya está
  -- aprobada no se toca, para que un reenvío no revoque un acceso vigente.
  SET status = CASE WHEN public.parking_community_access.status = 'rejected'
                    THEN 'pending'
                    ELSE public.parking_community_access.status END,
      message = COALESCE(btrim(EXCLUDED.message), '')
  RETURNING id INTO v_access_id;

  RETURN v_access_id;
END;
$$;
REVOKE ALL ON FUNCTION public.request_parking_access_as(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.request_parking_community_access(
  p_community_id UUID,
  p_message TEXT DEFAULT ''
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN public.request_parking_access_as(auth.uid(), p_community_id, p_message);
END;
$$;
REVOKE ALL ON FUNCTION public.request_parking_community_access(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_parking_community_access(UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.coco_request_parking_community_access(
  p_user_id UUID,
  p_community_id UUID,
  p_message TEXT DEFAULT ''
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN public.request_parking_access_as(p_user_id, p_community_id, p_message);
END;
$$;
REVOKE ALL ON FUNCTION public.coco_request_parking_community_access(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.coco_request_parking_community_access(UUID, UUID, TEXT) TO service_role;

CREATE TABLE IF NOT EXISTS public.coco_personal_action_receipts (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  action TEXT NOT NULL,
  -- NULL mientras se ejecuta.
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, request_id)
);
COMMENT ON TABLE public.coco_personal_action_receipts IS
  'Una fila por acción que CoCo ejecutó para una cuenta sin comunidad: evita repetirla. Solo la lee el servidor.';

ALTER TABLE public.coco_personal_action_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.coco_personal_action_receipts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.coco_personal_action_receipts TO service_role;

COMMIT;
