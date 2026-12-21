-- CoCo registra interesados en el CRM comercial y su gasto de IA con números
-- que no pertenecen a ninguna comunidad queda contado (y con tope).

-- WhatsApp entrega el teléfono, no el correo: varias fichas pueden no tener correo.
DROP INDEX IF EXISTS public.datawise_crm_mail;
CREATE UNIQUE INDEX datawise_crm_mail ON public.datawise_crm (lower(trim(contact->>'mail')))
  WHERE trim(contact->>'mail') <> '';

ALTER TABLE public.datawise_crm DROP CONSTRAINT IF EXISTS datawise_crm_reachable;
ALTER TABLE public.datawise_crm ADD CONSTRAINT datawise_crm_reachable
  CHECK (trim(contact->>'mail') <> '' OR trim(coalesce(contact->>'phone', '')) <> '') NOT VALID;

-- Gasto de un módulo que no se carga a ninguna comunidad ni persona. Se suma en
-- la base: leer las filas se cortaría en el máximo de filas de la API.
CREATE OR REPLACE FUNCTION public.platform_ai_cost_cents(p_module text, p_since timestamptz)
RETURNS numeric
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT coalesce(sum(estimated_cost_cents), 0)
  FROM public.ai_usage_events
  WHERE module = p_module
    AND community_id IS NULL
    AND user_id IS NULL
    AND status <> 'blocked'
    AND created_at >= p_since;
$$;

REVOKE ALL ON FUNCTION public.platform_ai_cost_cents(text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_ai_cost_cents(text, timestamptz) TO service_role;
