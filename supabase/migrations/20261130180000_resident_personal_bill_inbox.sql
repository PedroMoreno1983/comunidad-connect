-- Boletas personales por foto y por correo (30-11-2026).
--
-- Cada residente tiene una dirección propia en el mismo dominio donde Resend
-- ya recibe las boletas de la comunidad (token@dominio). Lo que llega ahí no
-- entra a la bandeja de la administración: queda como propuesta en sus
-- cuentas personales, y solo él la ve y la confirma.
--
-- El token no vive en profiles (esa tabla la lee más gente). Vive en una
-- tabla sin política para la administración.

ALTER TABLE public.resident_utility_accounts
    ADD COLUMN IF NOT EXISTS bill_period TEXT;

ALTER TABLE public.resident_utility_accounts
    DROP CONSTRAINT IF EXISTS resident_utility_accounts_bill_period_check;
ALTER TABLE public.resident_utility_accounts
    ADD CONSTRAINT resident_utility_accounts_bill_period_check
    CHECK (bill_period IS NULL OR bill_period ~ '^\d{4}-(0[1-9]|1[0-2])$');

-- Dirección privada de reenvío. Quien conoce el token puede mandar propuestas
-- a esa persona, así que no se lista en ninguna consulta de la comunidad.
CREATE TABLE IF NOT EXISTS public.resident_bill_inboxes (
    user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE CHECK (token ~ '^[a-z0-9]{8,24}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    rotated_at TIMESTAMPTZ
);

ALTER TABLE public.resident_bill_inboxes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "resident_bill_inboxes_owner" ON public.resident_bill_inboxes;
CREATE POLICY "resident_bill_inboxes_owner" ON public.resident_bill_inboxes
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());
DROP POLICY IF EXISTS "resident_bill_inboxes_service_role" ON public.resident_bill_inboxes;
CREATE POLICY "resident_bill_inboxes_service_role" ON public.resident_bill_inboxes
    TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.resident_bill_inboxes FROM anon, authenticated;
GRANT SELECT ON public.resident_bill_inboxes TO authenticated;
GRANT ALL ON public.resident_bill_inboxes TO service_role;

-- Propuesta leída de un correo, pendiente de que el titular la confirme.
-- No guarda el PDF: solo los datos que se muestran para confirmar.
CREATE TABLE IF NOT EXISTS public.resident_bill_proposals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    account_id UUID REFERENCES public.resident_utility_accounts(id) ON DELETE SET NULL,
    email_id TEXT NOT NULL,
    attachment_id TEXT NOT NULL,
    from_address TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    file_name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'discarded')),
    customer_number TEXT CHECK (customer_number IS NULL OR length(customer_number) BETWEEN 1 AND 40),
    company TEXT NOT NULL DEFAULT '' CHECK (length(company) <= 80),
    provider TEXT CHECK (provider IS NULL OR length(provider) BETWEEN 1 AND 40),
    service TEXT CHECK (service IS NULL OR service IN ('electricity', 'water', 'gas', 'internet', 'highway', 'mobile')),
    amount INTEGER CHECK (amount IS NULL OR amount >= 0),
    due_date DATE,
    service_period TEXT CHECK (service_period IS NULL OR service_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
    note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 300),
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    decided_at TIMESTAMPTZ,
    -- El mismo correo puede ir a dos direcciones personales: cada dueño tiene su fila.
    UNIQUE (user_id, email_id, attachment_id)
);

CREATE INDEX IF NOT EXISTS resident_bill_proposals_owner_idx
    ON public.resident_bill_proposals (user_id, received_at DESC)
    WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS resident_bill_proposals_account_idx
    ON public.resident_bill_proposals (account_id)
    WHERE account_id IS NOT NULL;

ALTER TABLE public.resident_bill_proposals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "resident_bill_proposals_owner" ON public.resident_bill_proposals;
CREATE POLICY "resident_bill_proposals_owner" ON public.resident_bill_proposals
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());
DROP POLICY IF EXISTS "resident_bill_proposals_service_role" ON public.resident_bill_proposals;
CREATE POLICY "resident_bill_proposals_service_role" ON public.resident_bill_proposals
    TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.resident_bill_proposals FROM anon, authenticated;
GRANT SELECT ON public.resident_bill_proposals TO authenticated;
GRANT ALL ON public.resident_bill_proposals TO service_role;
