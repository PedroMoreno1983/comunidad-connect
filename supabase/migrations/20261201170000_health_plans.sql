-- Asesor de salud: planes de isapre de los datos abiertos de la Superintendencia de Salud.
-- Los carga cada mes importHealthPlans (src/lib/health/importer.ts). Son datos públicos:
-- cualquier persona con sesión los puede leer; solo el servidor los escribe.

CREATE TABLE IF NOT EXISTS public.health_plans (
    isapre_code INTEGER NOT NULL,
    plan_code TEXT NOT NULL CHECK (length(plan_code) BETWEEN 1 AND 100),
    name TEXT NOT NULL DEFAULT '' CHECK (length(name) <= 100),
    -- Período del archivo de la Superintendencia (AAAAMM).
    period TEXT NOT NULL CHECK (period ~ '^\d{6}$'),
    selling BOOLEAN NOT NULL DEFAULT FALSE,
    care_mode TEXT NOT NULL CHECK (care_mode IN ('libre_eleccion', 'preferente', 'cerrado')),
    -- Regiones donde se vende: 1-16, con 13 = Metropolitana.
    regions SMALLINT[] NOT NULL DEFAULT '{}',
    price_unit TEXT NOT NULL CHECK (price_unit IN ('UF', 'Pesos', '7%', 'Otra')),
    base_price NUMERIC(14, 4) NOT NULL CHECK (base_price >= 0),
    ambulatory_pct NUMERIC(6, 2),
    hospital_pct NUMERIC(6, 2),
    annual_cap_uf NUMERIC(12, 2),
    restricts_birth BOOLEAN NOT NULL DEFAULT FALSE,
    restricted_services TEXT[] NOT NULL DEFAULT '{}',
    -- Mediana de cobertura por tipo de prestación (consultas, laboratorio, imagenes, hospitalizacion, cirugia).
    coverage JSONB CHECK (coverage IS NULL OR jsonb_typeof(coverage) = 'object'),
    last_adjustment TEXT,
    members INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (isapre_code, plan_code)
);
CREATE INDEX IF NOT EXISTS health_plans_selling_idx ON public.health_plans (selling, price_unit) WHERE selling;
CREATE INDEX IF NOT EXISTS health_plans_regions_idx ON public.health_plans USING GIN (regions);

CREATE TABLE IF NOT EXISTS public.health_data_loads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    period TEXT NOT NULL CHECK (period ~ '^\d{6}$'),
    plans INTEGER NOT NULL,
    selling INTEGER NOT NULL,
    with_coverage INTEGER NOT NULL,
    loaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.health_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.health_data_loads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "health_plans_read" ON public.health_plans;
CREATE POLICY "health_plans_read" ON public.health_plans FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "health_plans_service_role" ON public.health_plans;
CREATE POLICY "health_plans_service_role" ON public.health_plans TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "health_data_loads_read" ON public.health_data_loads;
CREATE POLICY "health_data_loads_read" ON public.health_data_loads FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "health_data_loads_service_role" ON public.health_data_loads;
CREATE POLICY "health_data_loads_service_role" ON public.health_data_loads TO service_role USING (true) WITH CHECK (true);

GRANT SELECT ON public.health_plans, public.health_data_loads TO authenticated;
GRANT ALL ON public.health_plans, public.health_data_loads TO service_role;
