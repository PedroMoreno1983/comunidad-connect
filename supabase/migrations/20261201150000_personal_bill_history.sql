-- Cuentas personales: historial de pagos marcados y control del aviso por correo.
-- paid_history: últimos pagos marcados con «Ya pagué» (máximo 12, lo recorta la app).
-- last_email_reminder: "<vencimiento>:<días>" del último aviso por correo, para no repetirlo
-- a quien no tiene comunidad (sin comunidad no hay aviso en la app).
ALTER TABLE public.resident_utility_accounts
    ADD COLUMN IF NOT EXISTS paid_history JSONB NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(paid_history) = 'array'),
    ADD COLUMN IF NOT EXISTS last_email_reminder TEXT
        CHECK (last_email_reminder IS NULL OR length(last_email_reminder) <= 40);
