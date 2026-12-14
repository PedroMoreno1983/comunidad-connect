-- El aporte voluntario al Fondo de Solidaridad que se suma al pagar el gasto
-- común en línea (expenses/page.tsx, "Redondear" o "+$1k/+$2k/+$5k") se cobraba
-- en la pasarela pero no quedaba registrado en ningún lado. Esta función lo
-- registra cuando la pasarela confirma el pago: aporte, saldo del fondo y
-- movimiento del libro, en una sola transacción.
--
-- Idempotencia: payment_reference es la referencia de la pasarela (la misma que
-- usa unit_payments), así que un reintento del webhook o del commit de Transbank
-- no duplica el aporte.
BEGIN;

ALTER TABLE public.solidarity_contributions
  ADD COLUMN IF NOT EXISTS payment_reference TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS solidarity_contributions_payment_reference_unique
  ON public.solidarity_contributions (payment_reference)
  WHERE payment_reference IS NOT NULL;

CREATE OR REPLACE FUNCTION public.record_online_solidarity_contribution(
  p_community_id UUID,
  p_expense_id UUID,
  p_user_id UUID,
  p_amount NUMERIC,
  p_payment_reference TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_contribution_id UUID;
  v_user_id UUID;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 50000 THEN
    RAISE EXCEPTION 'invalid-contribution-amount';
  END IF;
  IF COALESCE(btrim(p_payment_reference), '') = '' THEN
    RAISE EXCEPTION 'missing-payment-reference';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.expenses e
    WHERE e.id = p_expense_id AND e.community_id = p_community_id
  ) THEN
    RAISE EXCEPTION 'expense-not-in-community';
  END IF;

  -- Quien pagó, si sigue en la comunidad. Si no, el aporte queda anónimo.
  SELECT p.id INTO v_user_id
  FROM public.profiles p
  WHERE p.id = p_user_id AND p.community_id = p_community_id;

  INSERT INTO public.solidarity_contributions (community_id, user_id, amount, type, expense_id, payment_reference)
  VALUES (p_community_id, v_user_id, p_amount, 'donation', p_expense_id, p_payment_reference)
  ON CONFLICT (payment_reference) WHERE payment_reference IS NOT NULL DO NOTHING
  RETURNING id INTO v_contribution_id;

  IF v_contribution_id IS NULL THEN
    RETURN 'duplicate';
  END IF;

  INSERT INTO public.solidarity_funds (community_id, balance)
  VALUES (p_community_id, p_amount)
  ON CONFLICT (community_id) DO UPDATE
    SET balance = public.solidarity_funds.balance + EXCLUDED.balance,
        updated_at = NOW();

  INSERT INTO public.solidarity_ledger (community_id, entry_type, amount, hours, description)
  VALUES (p_community_id, 'contribution', p_amount, 0, 'Aporte voluntario al pagar el gasto común en línea');

  RETURN 'recorded';
END;
$$;

REVOKE ALL ON FUNCTION public.record_online_solidarity_contribution(UUID, UUID, UUID, NUMERIC, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_online_solidarity_contribution(UUID, UUID, UUID, NUMERIC, TEXT) TO service_role;

COMMIT;
