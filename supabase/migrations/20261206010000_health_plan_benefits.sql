-- Asesor de salud: cuánto devuelve cada plan por prestaciones frecuentes
-- (consulta, exámenes, parto, cirugía), con el porcentaje y el tope de
-- libre elección del archivo «Cobertura Planes». Los topes en veces arancel
-- se convierten con «Arancel Isapre». Lo llena importHealthPlans.

ALTER TABLE public.health_plans
    ADD COLUMN IF NOT EXISTS benefits JSONB CHECK (benefits IS NULL OR jsonb_typeof(benefits) = 'object');
