-- Comprobantes personales: una copia privada por registro, no conciliación.
CREATE TABLE IF NOT EXISTS public.resident_utility_receipts (
    account_id uuid NOT NULL REFERENCES public.resident_utility_accounts(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    period text NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    recorded_at text NOT NULL CHECK (length(recorded_at) BETWEEN 20 AND 24),
    mime_type text NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
    content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 1572864),
    PRIMARY KEY (account_id, period)
);
CREATE INDEX IF NOT EXISTS resident_utility_receipts_owner_idx ON public.resident_utility_receipts(user_id);

ALTER TABLE public.resident_utility_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.resident_utility_receipts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, DELETE ON TABLE public.resident_utility_receipts TO service_role;

-- Locked with the payment record, so deletion or eviction cannot race this insert.
CREATE OR REPLACE FUNCTION public.add_resident_utility_receipt(
    p_user_id uuid, p_account_id uuid, p_period text, p_recorded_at text, p_mime_type text, p_content bytea
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM 1 FROM public.resident_utility_accounts AS account
    WHERE account.id = p_account_id AND account.user_id = p_user_id
        AND EXISTS (
            SELECT 1 FROM pg_catalog.jsonb_array_elements(account.paid_history) AS record
            WHERE record->>'period' = p_period AND record->>'paidAt' = p_recorded_at
        )
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0002';
    END IF;

    -- Serializa el cupo al adjuntar en cuentas diferentes del mismo titular.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('resident_utility_receipts:' || p_user_id::text, 0));
    IF (SELECT count(*) FROM public.resident_utility_receipts WHERE user_id = p_user_id) >= 24 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO public.resident_utility_receipts (account_id, user_id, period, recorded_at, mime_type, content)
    VALUES (p_account_id, p_user_id, p_period, p_recorded_at, p_mime_type, p_content);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.add_resident_utility_receipt(uuid, uuid, text, text, text, bytea) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.add_resident_utility_receipt(uuid, uuid, text, text, text, bytea) TO service_role;

CREATE OR REPLACE FUNCTION public.prune_resident_utility_receipts() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    DELETE FROM public.resident_utility_receipts AS receipt
    WHERE receipt.account_id = NEW.id
        AND NOT EXISTS (
            SELECT 1 FROM pg_catalog.jsonb_array_elements(NEW.paid_history) AS record
            WHERE record->>'period' = receipt.period AND record->>'paidAt' = receipt.recorded_at
        );
    RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.prune_resident_utility_receipts() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS prune_resident_utility_receipts ON public.resident_utility_accounts;
CREATE TRIGGER prune_resident_utility_receipts
AFTER UPDATE OF paid_history ON public.resident_utility_accounts
FOR EACH ROW WHEN (OLD.paid_history IS DISTINCT FROM NEW.paid_history)
EXECUTE FUNCTION public.prune_resident_utility_receipts();
