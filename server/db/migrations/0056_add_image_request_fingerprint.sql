-- Existing terminal requests have discarded their envelopes. Preserve their
-- original idempotency semantics, without fabricating historical fingerprints.
ALTER TABLE public.official_generation_tasks
  ADD COLUMN IF NOT EXISTS request_fingerprint text
  CHECK (request_fingerprint IS NULL OR request_fingerprint ~ '^[0-9a-f]{64}$');
CREATE INDEX IF NOT EXISTS official_running_attempt_idx
  ON public.official_image_attempts(task_id, priority) WHERE status='running';
CREATE INDEX IF NOT EXISTS official_attempt_provider_task_idx
  ON public.official_image_attempts(provider_revision_id, task_id);
CREATE INDEX IF NOT EXISTS official_attempt_failed_task_idx
  ON public.official_image_attempts(task_id) WHERE status='failed';
CREATE INDEX IF NOT EXISTS official_tasks_status_created_idx
  ON public.official_generation_tasks(status,created_at DESC,id DESC);
