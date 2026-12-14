-- ============================================================
-- Órdenes del marketplace vecinal
--
-- Hasta ahora un pago con tarjeta del marketplace solo cambiaba el estado del
-- artículo (marketplace_items.payment_status): la plata entraba a la cuenta de
-- la empresa sin orden, sin comprador, sin lo que se le debe al vendedor, sin
-- comisión y sin registro de reembolso. Y como la idempotencia estaba en el
-- artículo, dos compradores podían abrir el link y pagar el mismo artículo.
--
-- Desde aquí cada intento de compra es una orden:
-- - Solo puede haber una orden activa (pendiente o pagada) por artículo: un
--   índice único lo garantiza aunque lleguen dos compradores a la vez.
-- - La orden pendiente reserva el artículo por un rato (expires_at). Vencida, el
--   artículo se libera para otro comprador.
-- - El resultado de la pasarela se aplica en una sola transacción con la orden y
--   el artículo bloqueados. Si un pago llega para una orden que ya no puede
--   cumplirse (artículo vendido a otro, oculto, monto distinto), la orden queda
--   'refund_required': la plata queda anotada y a la vista de la administración.
-- - Pagada la orden, queda pendiente la liquidación al vendedor (payout_status)
--   con su monto y la comisión de la plataforma.
--
-- Nadie escribe directo: todo pasa por las funciones de abajo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.marketplace_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id UUID NOT NULL REFERENCES public.communities(id) ON DELETE RESTRICT,
  item_id UUID NOT NULL REFERENCES public.marketplace_items(id) ON DELETE RESTRICT,
  buyer_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  seller_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  commission_amount INTEGER NOT NULL DEFAULT 0 CHECK (commission_amount >= 0),
  seller_payout_amount INTEGER NOT NULL CHECK (seller_payout_amount >= 0),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'paid', 'failed', 'expired', 'refund_required', 'refunded')),
  provider TEXT,
  provider_token TEXT,
  gateway_reference TEXT,
  paid_amount INTEGER,
  paid_at TIMESTAMPTZ,
  failure_reason TEXT,
  payout_status TEXT NOT NULL DEFAULT 'not_due'
    CHECK (payout_status IN ('not_due', 'pending', 'paid')),
  payout_reference TEXT,
  payout_paid_at TIMESTAMPTZ,
  payout_recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  refund_reference TEXT,
  refunded_at TIMESTAMPTZ,
  refund_recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 minutes'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT marketplace_orders_split_check CHECK (commission_amount + seller_payout_amount = amount)
);

-- Una sola orden activa por artículo: es la idempotencia de la compra.
CREATE UNIQUE INDEX IF NOT EXISTS marketplace_orders_one_active_per_item
  ON public.marketplace_orders (item_id)
  WHERE status IN ('pending', 'paid');

-- Un mismo cobro de la pasarela no puede pagar dos órdenes.
CREATE UNIQUE INDEX IF NOT EXISTS marketplace_orders_gateway_reference_key
  ON public.marketplace_orders (gateway_reference)
  WHERE gateway_reference IS NOT NULL;

CREATE INDEX IF NOT EXISTS marketplace_orders_community_status_idx
  ON public.marketplace_orders (community_id, status);
CREATE INDEX IF NOT EXISTS marketplace_orders_buyer_idx ON public.marketplace_orders (buyer_id);
CREATE INDEX IF NOT EXISTS marketplace_orders_seller_idx ON public.marketplace_orders (seller_id);

-- ------------------------------------------------------------
-- Abrir una orden (desde create-haulmer-link, con service role).
-- Bloquea el artículo, vence las órdenes pendientes caducadas y falla si otro
-- comprador ya tiene una orden activa.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.marketplace_order_open(
  p_item_id UUID,
  p_buyer_id UUID,
  p_amount INTEGER,
  p_commission_amount INTEGER,
  p_ttl_minutes INTEGER DEFAULT 30
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item public.marketplace_items%ROWTYPE;
  v_buyer_community UUID;
  v_order_id UUID;
BEGIN
  SELECT * INTO v_item FROM public.marketplace_items WHERE id = p_item_id FOR UPDATE;
  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'item_not_available' USING ERRCODE = 'P0001';
  END IF;

  SELECT community_id INTO v_buyer_community FROM public.profiles WHERE id = p_buyer_id;
  IF v_buyer_community IS NULL OR v_buyer_community <> v_item.community_id OR v_item.status <> 'available' THEN
    RAISE EXCEPTION 'item_not_available' USING ERRCODE = 'P0001';
  END IF;
  IF v_item.seller_id = p_buyer_id THEN
    RAISE EXCEPTION 'self_purchase' USING ERRCODE = 'P0001';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR abs(p_amount - round(v_item.price)::INTEGER) > 1 THEN
    RAISE EXCEPTION 'amount_changed' USING ERRCODE = 'P0001';
  END IF;
  IF p_commission_amount IS NULL OR p_commission_amount < 0 OR p_commission_amount > p_amount THEN
    RAISE EXCEPTION 'invalid_commission' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.marketplace_orders
     SET status = 'expired', failure_reason = 'reserva vencida sin pago', updated_at = NOW()
   WHERE item_id = p_item_id AND status = 'pending' AND expires_at <= NOW();

  -- El mismo comprador que reintenta reutiliza su orden pendiente.
  SELECT id INTO v_order_id FROM public.marketplace_orders
   WHERE item_id = p_item_id AND status = 'pending' AND buyer_id = p_buyer_id AND amount = p_amount;
  IF v_order_id IS NOT NULL THEN
    UPDATE public.marketplace_orders
       SET expires_at = NOW() + make_interval(mins => GREATEST(p_ttl_minutes, 5)), updated_at = NOW()
     WHERE id = v_order_id;
    RETURN v_order_id;
  END IF;

  IF EXISTS (SELECT 1 FROM public.marketplace_orders WHERE item_id = p_item_id AND status IN ('pending', 'paid')) THEN
    RAISE EXCEPTION 'item_reserved' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.marketplace_orders (
    community_id, item_id, buyer_id, seller_id, amount, commission_amount, seller_payout_amount, expires_at
  ) VALUES (
    v_item.community_id, v_item.id, p_buyer_id, v_item.seller_id, p_amount, p_commission_amount,
    p_amount - p_commission_amount, NOW() + make_interval(mins => GREATEST(p_ttl_minutes, 5))
  ) RETURNING id INTO v_order_id;

  UPDATE public.marketplace_items SET payment_status = 'pending' WHERE id = p_item_id;
  RETURN v_order_id;
END;
$$;

-- Guarda el token del checkout ya creado en la pasarela.
CREATE OR REPLACE FUNCTION public.marketplace_order_register_checkout(
  p_order_id UUID,
  p_provider TEXT,
  p_token TEXT
)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.marketplace_orders
     SET provider = left(p_provider, 40), provider_token = left(p_token, 300), updated_at = NOW()
   WHERE id = p_order_id AND status = 'pending';
$$;

-- ------------------------------------------------------------
-- Aplicar el resultado de la pasarela (webhook de Haulmer o commit de
-- Transbank). Idempotente: reintentos con la orden ya cerrada no cambian nada.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.marketplace_order_apply_provider_result(
  p_order_id UUID,
  p_result TEXT,
  p_paid_amount INTEGER,
  p_gateway_reference TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.marketplace_orders%ROWTYPE;
  v_item public.marketplace_items%ROWTYPE;
  v_reference TEXT := NULLIF(left(trim(COALESCE(p_gateway_reference, '')), 200), '');
BEGIN
  SELECT * INTO v_order FROM public.marketplace_orders WHERE id = p_order_id FOR UPDATE;
  IF v_order.id IS NULL THEN
    RETURN 'unknown_reference';
  END IF;
  IF v_order.status IN ('paid', 'refund_required', 'refunded') THEN
    RETURN 'idempotent';
  END IF;

  IF p_result = 'completed' THEN
    SELECT * INTO v_item FROM public.marketplace_items WHERE id = v_order.item_id FOR UPDATE;

    IF p_paid_amount IS NULL OR abs(p_paid_amount - v_order.amount) > 1 THEN
      UPDATE public.marketplace_orders
         SET status = 'refund_required', paid_amount = p_paid_amount, paid_at = NOW(),
             gateway_reference = COALESCE(v_reference, gateway_reference),
             failure_reason = 'la pasarela informó un monto distinto al de la orden', updated_at = NOW()
       WHERE id = p_order_id;
      UPDATE public.marketplace_items
         SET payment_status = 'none'
       WHERE id = v_order.item_id AND payment_status = 'pending'
         AND NOT EXISTS (
           SELECT 1 FROM public.marketplace_orders
            WHERE item_id = v_order.item_id AND status IN ('pending', 'paid')
         );
      RETURN 'amount_mismatch';
    END IF;

    -- Se cobró, pero la orden ya no puede cumplirse: otro comprador pagó, el
    -- vendedor retiró el artículo o la reserva venció y alguien más la tomó.
    IF v_item.id IS NULL
       OR v_item.status NOT IN ('available', 'reserved')
       OR EXISTS (
         SELECT 1 FROM public.marketplace_orders
          WHERE item_id = v_order.item_id AND id <> v_order.id AND status IN ('pending', 'paid')
       ) THEN
      UPDATE public.marketplace_orders
         SET status = 'refund_required', paid_amount = p_paid_amount, paid_at = NOW(),
             gateway_reference = COALESCE(v_reference, gateway_reference),
             failure_reason = 'pago recibido para un artículo que ya no estaba disponible', updated_at = NOW()
       WHERE id = p_order_id;
      RETURN 'paid_after_unavailable';
    END IF;

    UPDATE public.marketplace_orders
       SET status = 'paid', paid_amount = p_paid_amount, paid_at = NOW(),
           gateway_reference = COALESCE(v_reference, gateway_reference),
           payout_status = 'pending', failure_reason = NULL, updated_at = NOW()
     WHERE id = p_order_id;
    UPDATE public.marketplace_items
       SET status = 'sold', payment_status = 'completed'
     WHERE id = v_order.item_id;
    RETURN 'processed';
  ELSIF p_result IN ('failed', 'rejected', 'cancelled') AND v_order.status = 'pending' THEN
    UPDATE public.marketplace_orders
       SET status = 'failed', failure_reason = left('pasarela: ' || p_result, 200), updated_at = NOW()
     WHERE id = p_order_id;
    UPDATE public.marketplace_items
       SET payment_status = 'none'
     WHERE id = v_order.item_id AND payment_status = 'pending'
       AND NOT EXISTS (
         SELECT 1 FROM public.marketplace_orders
          WHERE item_id = v_order.item_id AND status IN ('pending', 'paid')
       );
    RETURN 'failed';
  END IF;

  RETURN 'recorded';
END;
$$;

-- ------------------------------------------------------------
-- Pagos que llegan con la referencia antigua (MARKET_<id del artículo>), de
-- links creados antes de esta migración. No hay orden: se crea una para que el
-- cobro quede anotado y luego se aplica como cualquier otro.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.marketplace_order_record_legacy_payment(
  p_item_id UUID,
  p_result TEXT,
  p_paid_amount INTEGER,
  p_gateway_reference TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item public.marketplace_items%ROWTYPE;
  v_reference TEXT := NULLIF(left(trim(COALESCE(p_gateway_reference, '')), 200), '');
  v_order_id UUID;
BEGIN
  IF p_result <> 'completed' THEN
    RETURN 'recorded';
  END IF;
  IF v_reference IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.marketplace_orders WHERE gateway_reference = v_reference
  ) THEN
    RETURN 'idempotent';
  END IF;

  SELECT * INTO v_item FROM public.marketplace_items WHERE id = p_item_id FOR UPDATE;
  IF v_item.id IS NULL THEN
    RETURN 'unknown_reference';
  END IF;

  -- Sin comprador conocido: la orden queda anotada para revisión. Si otro ya
  -- tiene una orden activa, nace vencida y apply la deja en refund_required.
  INSERT INTO public.marketplace_orders (
    community_id, item_id, buyer_id, seller_id, amount, commission_amount, seller_payout_amount,
    status, expires_at, failure_reason
  ) VALUES (
    v_item.community_id, v_item.id, NULL, v_item.seller_id, GREATEST(round(v_item.price)::INTEGER, 1), 0,
    GREATEST(round(v_item.price)::INTEGER, 1),
    CASE WHEN EXISTS (
      SELECT 1 FROM public.marketplace_orders WHERE item_id = p_item_id AND status IN ('pending', 'paid')
    ) THEN 'expired' ELSE 'pending' END,
    NOW(), 'pago con referencia antigua (sin orden): revisar comprador'
  ) RETURNING id INTO v_order_id;

  RETURN public.marketplace_order_apply_provider_result(v_order_id, p_result, p_paid_amount, v_reference);
END;
$$;

-- ------------------------------------------------------------
-- Cierre manual por la administración: liquidación al vendedor y reembolso.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_mark_marketplace_payout_paid(
  p_order_id UUID,
  p_reference TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.marketplace_orders%ROWTYPE;
BEGIN
  IF public.get_my_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_order FROM public.marketplace_orders WHERE id = p_order_id FOR UPDATE;
  IF v_order.id IS NULL OR v_order.community_id IS DISTINCT FROM public.get_my_community_id() THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_order.status <> 'paid' OR v_order.payout_status <> 'pending' THEN
    RAISE EXCEPTION 'payout_not_due' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.marketplace_orders
     SET payout_status = 'paid', payout_paid_at = NOW(), payout_reference = left(trim(COALESCE(p_reference, '')), 200),
         payout_recorded_by = (SELECT auth.uid()), updated_at = NOW()
   WHERE id = p_order_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_mark_marketplace_order_refunded(
  p_order_id UUID,
  p_reference TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.marketplace_orders%ROWTYPE;
BEGIN
  IF public.get_my_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_order FROM public.marketplace_orders WHERE id = p_order_id FOR UPDATE;
  IF v_order.id IS NULL OR v_order.community_id IS DISTINCT FROM public.get_my_community_id() THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002';
  END IF;
  -- Una orden pagada solo se reembolsa si aún no se liquidó al vendedor.
  IF NOT (v_order.status = 'refund_required' OR (v_order.status = 'paid' AND v_order.payout_status = 'pending')) THEN
    RAISE EXCEPTION 'refund_not_allowed' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.marketplace_orders
     SET status = 'refunded', payout_status = 'not_due', refunded_at = NOW(),
         refund_reference = left(trim(COALESCE(p_reference, '')), 200),
         refund_recorded_by = (SELECT auth.uid()), updated_at = NOW()
   WHERE id = p_order_id;
  IF v_order.status = 'paid' THEN
    UPDATE public.marketplace_items SET status = 'available', payment_status = 'none' WHERE id = v_order.item_id;
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- RLS: ven la orden el comprador, el vendedor y la administración de la
-- comunidad. Nadie escribe directo.
-- ------------------------------------------------------------
ALTER TABLE public.marketplace_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS marketplace_orders_read ON public.marketplace_orders;
CREATE POLICY marketplace_orders_read
ON public.marketplace_orders
FOR SELECT TO authenticated
USING (
  buyer_id = (SELECT auth.uid())
  OR seller_id = (SELECT auth.uid())
  OR (
    public.get_my_role() = 'admin'
    AND community_id = public.get_my_community_id()
  )
);

REVOKE ALL ON public.marketplace_orders FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.marketplace_orders FROM authenticated;
GRANT SELECT ON public.marketplace_orders TO authenticated;

REVOKE ALL ON FUNCTION public.marketplace_order_open(UUID, UUID, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.marketplace_order_register_checkout(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.marketplace_order_apply_provider_result(UUID, TEXT, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.marketplace_order_record_legacy_payment(UUID, TEXT, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_order_open(UUID, UUID, INTEGER, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.marketplace_order_register_checkout(UUID, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.marketplace_order_apply_provider_result(UUID, TEXT, INTEGER, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.marketplace_order_record_legacy_payment(UUID, TEXT, INTEGER, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.admin_mark_marketplace_payout_paid(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_mark_marketplace_order_refunded(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mark_marketplace_payout_paid(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_mark_marketplace_order_refunded(UUID, TEXT) TO authenticated;
