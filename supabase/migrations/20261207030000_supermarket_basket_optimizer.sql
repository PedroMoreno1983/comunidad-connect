-- Optimizador de canasta de CoCo (optimize_shopping_list).
--   1. supermarket_store_policies suma el despacho de cada tienda: el costo y
--      desde qué subtotal es gratis. NULL = no se conoce; el optimizador usa
--      un estimado y lo dice. No se cargan valores: dependen de la comuna y la
--      franja, y se llenan a mano cuando se midan.
--   2. supermarket_basket_optimizations guarda cada optimización con su ahorro
--      contra la mejor tienda única: es la evidencia medible del optimizador.
--      La escribe el servidor (service role); cada persona lee solo las suyas.
-- Idempotente.

BEGIN;

ALTER TABLE public.supermarket_store_policies
  ADD COLUMN IF NOT EXISTS delivery_fee INTEGER,
  ADD COLUMN IF NOT EXISTS free_delivery_from INTEGER;

ALTER TABLE public.supermarket_store_policies
  DROP CONSTRAINT IF EXISTS supermarket_store_policies_delivery_check;
ALTER TABLE public.supermarket_store_policies
  ADD CONSTRAINT supermarket_store_policies_delivery_check
  CHECK ((delivery_fee IS NULL OR delivery_fee >= 0) AND (free_delivery_from IS NULL OR free_delivery_from > 0));

COMMENT ON COLUMN public.supermarket_store_policies.delivery_fee IS
  'Costo de despacho en pesos. NULL = desconocido (el optimizador usa un estimado).';
COMMENT ON COLUMN public.supermarket_store_policies.free_delivery_from IS
  'Subtotal desde el que el despacho es gratis. NULL = no hay o no se conoce.';

CREATE TABLE IF NOT EXISTS public.supermarket_basket_optimizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  community_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  requested_count INTEGER NOT NULL CHECK (requested_count >= 0),
  covered_count INTEGER NOT NULL CHECK (covered_count >= 0),
  store_count INTEGER NOT NULL CHECK (store_count >= 0),
  max_stores INTEGER NOT NULL CHECK (max_stores BETWEEN 1 AND 10),
  total INTEGER NOT NULL CHECK (total >= 0),
  items_total INTEGER NOT NULL CHECK (items_total >= 0),
  delivery_total INTEGER NOT NULL CHECK (delivery_total >= 0),
  delivery_estimated BOOLEAN NOT NULL DEFAULT false,
  stores TEXT[] NOT NULL DEFAULT '{}',
  best_single_store TEXT,
  best_single_total INTEGER CHECK (best_single_total IS NULL OR best_single_total >= 0),
  -- NULL cuando ninguna tienda sola cubre lo mismo: el ahorro no es comparable.
  savings INTEGER CHECK (savings IS NULL OR savings >= 0),
  proven_optimal BOOLEAN NOT NULL,
  constraints JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(constraints) = 'object')
);

COMMENT ON TABLE public.supermarket_basket_optimizations IS
  'Cada compra optimizada por CoCo y su ahorro contra la mejor tienda única.';

CREATE INDEX IF NOT EXISTS supermarket_basket_optimizations_user_idx
  ON public.supermarket_basket_optimizations (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS supermarket_basket_optimizations_created_idx
  ON public.supermarket_basket_optimizations (created_at DESC);

ALTER TABLE public.supermarket_basket_optimizations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "supermarket_basket_optimizations_own_read" ON public.supermarket_basket_optimizations;
CREATE POLICY "supermarket_basket_optimizations_own_read"
  ON public.supermarket_basket_optimizations
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

REVOKE ALL ON public.supermarket_basket_optimizations FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.supermarket_basket_optimizations FROM authenticated;

COMMIT;
