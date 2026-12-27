-- Retired revisions are kept for tasks already bound to their credentials.
ALTER TABLE public.official_provider_revisions
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active'
  CONSTRAINT official_provider_status_check
  CHECK (status IN ('active', 'disabled', 'retired'));
