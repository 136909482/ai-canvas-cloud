-- Archived models retain their IDs and history, and cannot be made active by older applications.
ALTER TABLE public.official_models
  ADD COLUMN IF NOT EXISTS archived_at timestamptz
  CONSTRAINT official_model_archive_status_check
  CHECK (archived_at IS NULL OR status = 'disabled');
