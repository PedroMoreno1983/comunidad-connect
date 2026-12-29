-- Cómo terminó cada consulta a CoCo (29-12-2026).
--
-- Una fila por respuesta: en qué quedó (lista cerrada), el tema y si a la
-- persona le sirvió. Nunca el texto. Sin políticas para usuarios: solo el
-- servidor lee, y la vista global agrega y esconde grupos de menos de 3
-- personas (src/lib/coco/turnOutcomes.ts). La administración no la ve.

CREATE TABLE IF NOT EXISTS public.coco_turn_outcomes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    community_id UUID REFERENCES public.communities(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    channel TEXT NOT NULL CHECK (channel IN ('web', 'whatsapp')),
    conversation TEXT NOT NULL,
    topic TEXT,
    outcome TEXT NOT NULL CHECK (outcome IN ('completed', 'escalated', 'answered', 'waiting', 'declined', 'failed')),
    helpful BOOLEAN,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS coco_turn_outcomes_created_idx ON public.coco_turn_outcomes (created_at DESC);

ALTER TABLE public.coco_turn_outcomes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.coco_turn_outcomes FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.coco_turn_outcomes TO service_role;

COMMENT ON TABLE public.coco_turn_outcomes IS
    'En qué quedó cada consulta a CoCo y si sirvió. Sin texto. conversation es un hash del hilo, solo para agrupar.';
