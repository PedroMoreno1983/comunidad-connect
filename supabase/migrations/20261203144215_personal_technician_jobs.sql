BEGIN;

-- Separate from community service_requests: no building or staff may read these.
CREATE TABLE public.personal_technician_enrollments (
    provider_id UUID PRIMARY KEY REFERENCES public.service_providers(id) ON DELETE CASCADE,
    opted_in_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.personal_technician_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    requester_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    provider_id UUID NOT NULL REFERENCES public.service_providers(id) ON DELETE CASCADE,
    commune TEXT NOT NULL CHECK (char_length(commune) BETWEEN 2 AND 70),
    description TEXT NOT NULL CHECK (char_length(description) BETWEEN 12 AND 1200),
    requester_phone TEXT NOT NULL CHECK (requester_phone ~ '^\+[1-9][0-9]{7,14}$'),
    preferred_date DATE NOT NULL,
    preferred_time TIME NOT NULL,
    status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'quoted', 'hired', 'declined', 'cancelled')),
    quote_amount_clp INTEGER CHECK (quote_amount_clp BETWEEN 1 AND 10000000),
    quote_details TEXT CHECK (char_length(quote_details) BETWEEN 5 AND 1000),
    quote_date DATE,
    quote_time TIME,
    hired_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT personal_jobs_quote_valid CHECK (
        status NOT IN ('quoted', 'hired') OR
        (quote_amount_clp IS NOT NULL AND quote_details IS NOT NULL AND quote_date IS NOT NULL AND quote_time IS NOT NULL)
    ),
    CONSTRAINT personal_jobs_hire_valid CHECK ((status = 'hired') = (hired_at IS NOT NULL))
);
CREATE INDEX personal_jobs_requester_history_idx ON public.personal_technician_jobs (requester_id, created_at DESC);
CREATE INDEX personal_jobs_provider_history_idx ON public.personal_technician_jobs (provider_id, created_at DESC);
CREATE UNIQUE INDEX personal_jobs_open_pair_idx ON public.personal_technician_jobs (requester_id, provider_id)
    WHERE status IN ('requested', 'quoted');

ALTER TABLE public.personal_technician_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.personal_technician_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.personal_technician_enrollments, public.personal_technician_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.personal_technician_enrollments TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.personal_technician_jobs TO service_role;

COMMIT;
