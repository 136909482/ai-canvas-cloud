-- Keep model IDs for existing tasks and requests. Deletion releases the live provider binding.
ALTER TABLE public.official_models
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz
  CONSTRAINT official_model_deleted_status_check
  CHECK (deleted_at IS NULL OR status = 'disabled');

ALTER TABLE public.official_chat_models
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz
  CONSTRAINT official_chat_model_deleted_status_check
  CHECK (deleted_at IS NULL OR status = 'disabled');
