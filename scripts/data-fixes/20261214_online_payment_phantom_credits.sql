-- ============================================================================
-- Corrección de créditos fantasma por pagos en línea de gastos comunes
--
-- NO SE HA EJECUTADO. Revisar el resultado en modo simulación antes de aplicar.
--
-- Origen (corregido en el código en la misma rama):
-- 1. El webhook de Haulmer y el retorno de Transbank registraban en
--    unit_payments el monto bruto de la cuota (expenses.amount), no lo que se
--    cobró en el link. Con un abono previo de 30.000 sobre una cuota de 100.000,
--    pagar los 70.000 restantes dejaba 100.000 registrados: 30.000 de más.
-- 2. Antes de registrar el pago marcaban la cuota 'paid'. La conciliación que
--    corre antes del insert (recordPayment -> reconcileUnitStatuses) veía una
--    cuota "pagada" sin pagos que la cubrieran y congelaba el saldo como pagado
--    histórico (payment_metadata.legacy_settled_amount). Luego entraba el pago y
--    la cuota quedaba saldada dos veces. Esto pudo pasar en pagos completos, no
--    solo en parciales, porque cada link nuevo borraba ledger_reconciled.
--
-- Qué hace:
-- A. Pagos en línea (haulmer:/transbank:) con monto mayor que lo cobrado para la
--    cuota (base_amount - contribution_amount del link): se anulan y se vuelven a
--    registrar con el monto correcto. El trigger contable exige anular y
--    reinsertar (no permite UPDATE del monto); la anulación genera su asiento de
--    reversa. Se conserva referencia, fecha, notas y autor.
-- B. legacy_settled_amount de cuotas con pago en línea, cuando lo histórico más
--    lo pagado supera la cuota: se baja hasta que no sobre.
-- C. Cuotas que quedan con saldo y figuran 'paid': vuelven a 'pending' u
--    'overdue'. Si la unidad tiene crédito sin destino que las cubra, la
--    próxima conciliación (cualquier pago nuevo) las vuelve a marcar pagadas.
--
-- Qué NO toca (sale en el informe para revisión manual):
-- - Períodos cerrados (finance_period_closures): los triggers lo impedirían. El
--   ajuste va en un mes abierto.
-- - Cuotas con más de un pago en línea: payment_metadata guarda solo el último
--   intento, así que no se puede saber qué se cobró en cada uno.
-- - Links sin base_amount en el metadata (anteriores a guardarlo).
--
-- Cómo correrlo: psql contra la base, en una sola sesión. Termina en ROLLBACK.
-- Para aplicar, revisar los SELECT del final y cambiar ROLLBACK por COMMIT.
-- ============================================================================

BEGIN;

-- Pagos en línea vinculados a una cuota, con lo que el link cobró para ella.
CREATE TEMP TABLE fix_online_payments ON COMMIT DROP AS
WITH online AS (
  SELECT p.*, count(*) OVER (PARTITION BY p.expense_id) AS online_payments_for_expense
  FROM public.unit_payments p
  WHERE p.expense_id IS NOT NULL
    AND p.method = 'online'
    AND (p.reference LIKE 'haulmer:%' OR p.reference LIKE 'transbank:%')
)
SELECT
  o.id AS payment_id,
  o.community_id,
  o.unit_id,
  o.expense_id,
  e.month,
  round(e.amount)::bigint AS expense_amount,
  round(o.amount)::bigint AS recorded_amount,
  CASE WHEN (e.payment_metadata ->> 'base_amount') ~ '^[0-9]+(\.[0-9]+)?$'
       THEN round((e.payment_metadata ->> 'base_amount')::numeric)::bigint
            - CASE WHEN (e.payment_metadata ->> 'contribution_amount') ~ '^[0-9]+(\.[0-9]+)?$'
                   THEN round((e.payment_metadata ->> 'contribution_amount')::numeric)::bigint ELSE 0 END
  END AS charged_for_expense,
  o.online_payments_for_expense,
  o.reference, o.paid_at, o.notes, o.recorded_by, o.created_at,
  EXISTS (
    SELECT 1 FROM public.finance_period_closures c
    WHERE c.community_id = o.community_id AND c.month >= left(o.paid_at::text, 7)
  ) AS payment_period_closed
FROM online o
JOIN public.expenses e ON e.id = o.expense_id;

ALTER TABLE fix_online_payments ADD COLUMN action TEXT;
UPDATE fix_online_payments SET action = CASE
  WHEN charged_for_expense IS NULL THEN 'revisar: link sin base_amount'
  WHEN online_payments_for_expense > 1 THEN 'revisar: más de un pago en línea en la cuota'
  WHEN charged_for_expense <= 0 THEN 'revisar: cobro sin porción de cuota'
  WHEN recorded_amount <= charged_for_expense THEN 'ok'
  WHEN payment_period_closed THEN 'revisar: período cerrado'
  ELSE 'corregir'
END;

-- A. Anular y volver a registrar con el monto correcto.
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT * FROM fix_online_payments WHERE action = 'corregir' LOOP
    DELETE FROM public.unit_payments WHERE id = r.payment_id;
    INSERT INTO public.unit_payments (
      community_id, unit_id, amount, paid_at, method, reference, notes, expense_id, recorded_by, created_at
    ) VALUES (
      r.community_id, r.unit_id, r.charged_for_expense, r.paid_at, 'online', r.reference,
      concat_ws(' | ', r.notes, format('Corregido 2026-12: registrado %s, cobrado para la cuota %s', r.recorded_amount, r.charged_for_expense)),
      r.expense_id, r.recorded_by, r.created_at
    );
  END LOOP;
END $$;

-- B y C. Saldo histórico duplicado y estado de la cuota.
CREATE TEMP TABLE fix_expenses ON COMMIT DROP AS
SELECT
  e.id AS expense_id,
  e.community_id,
  e.unit_id,
  e.month,
  e.status AS status_before,
  e.due_date,
  round(e.amount)::bigint AS expense_amount,
  COALESCE(CASE WHEN (e.payment_metadata ->> 'legacy_settled_amount') ~ '^[0-9]+(\.[0-9]+)?$'
                THEN round((e.payment_metadata ->> 'legacy_settled_amount')::numeric)::bigint END, 0) AS legacy_before,
  COALESCE((SELECT sum(round(p.amount))::bigint FROM public.unit_payments p WHERE p.expense_id = e.id), 0) AS linked_paid,
  EXISTS (
    SELECT 1 FROM public.finance_period_closures c
    WHERE c.community_id = e.community_id AND c.month >= e.month
  ) AS expense_period_closed
FROM public.expenses e
WHERE e.id IN (SELECT expense_id FROM fix_online_payments);

ALTER TABLE fix_expenses
  ADD COLUMN legacy_after BIGINT,
  ADD COLUMN status_after TEXT;
UPDATE fix_expenses SET legacy_after = GREATEST(0, LEAST(legacy_before, expense_amount - linked_paid));
UPDATE fix_expenses SET status_after = CASE
  WHEN expense_amount - legacy_after - linked_paid <= 0 THEN status_before
  WHEN status_before <> 'paid' THEN status_before
  WHEN due_date < (now() AT TIME ZONE 'America/Santiago')::date THEN 'overdue'
  ELSE 'pending'
END;

UPDATE public.expenses e
   SET payment_metadata = jsonb_set(
         COALESCE(e.payment_metadata, '{}'::jsonb) || jsonb_build_object(
           'phantom_credit_fix', jsonb_build_object(
             'fixed_at', now(), 'legacy_before', f.legacy_before, 'legacy_after', f.legacy_after,
             'status_before', f.status_before)),
         '{legacy_settled_amount}', to_jsonb(f.legacy_after)),
       status = f.status_after,
       paid_at = CASE WHEN f.status_after = 'paid' THEN e.paid_at ELSE NULL END
  FROM fix_expenses f
 WHERE e.id = f.expense_id
   AND NOT f.expense_period_closed
   AND (f.legacy_after <> f.legacy_before OR f.status_after <> f.status_before);

-- ---------------------------------------------------------------------------
-- Informe
-- ---------------------------------------------------------------------------
\echo 'Pagos en línea revisados (A):'
SELECT action, count(*) AS pagos, sum(recorded_amount - charged_for_expense) FILTER (WHERE action = 'corregir') AS pesos_de_mas
FROM fix_online_payments GROUP BY action ORDER BY action;

\echo 'Detalle de pagos corregidos o por revisar:'
SELECT community_id, unit_id, month, expense_amount, recorded_amount, charged_for_expense, reference, action
FROM fix_online_payments WHERE action <> 'ok' ORDER BY community_id, unit_id, month;

\echo 'Cuotas ajustadas (B y C):'
SELECT community_id, unit_id, month, expense_amount, linked_paid, legacy_before, legacy_after,
       status_before, status_after, expense_period_closed
FROM fix_expenses
WHERE legacy_after <> legacy_before OR status_after <> status_before
ORDER BY community_id, unit_id, month;

-- Revisar todo lo de arriba. Para aplicar, cambiar por COMMIT.
ROLLBACK;
