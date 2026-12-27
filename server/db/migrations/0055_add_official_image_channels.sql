-- Existing model columns are channel 1. Retain them for single-channel clients.
ALTER TABLE public.official_models
  ADD COLUMN IF NOT EXISTS primary_enabled boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS public.official_model_fallbacks (
  model_id uuid NOT NULL REFERENCES public.official_models(id) ON DELETE CASCADE,
  priority integer NOT NULL CHECK (priority BETWEEN 2 AND 12),
  provider_revision_id uuid NOT NULL REFERENCES public.official_provider_revisions(id),
  upstream_model_id text NOT NULL CHECK (char_length(upstream_model_id) BETWEEN 1 AND 256),
  image_api_protocol text NOT NULL CHECK (image_api_protocol IN ('auto','openai-images','openai-chat-completions','gemini-generate-content')),
  parameter_template text NOT NULL CHECK (parameter_template IN ('auto','generic','gpt-image','nano-banana')),
  enabled boolean NOT NULL,
  PRIMARY KEY (model_id, priority),
  UNIQUE (model_id,provider_revision_id,upstream_model_id)
);
CREATE INDEX IF NOT EXISTS official_fallback_provider_idx ON public.official_model_fallbacks(provider_revision_id, model_id);

CREATE TABLE IF NOT EXISTS public.official_image_attempts (
  task_id uuid NOT NULL REFERENCES public.official_generation_tasks(id) ON DELETE CASCADE,
  priority integer NOT NULL CHECK (priority BETWEEN 1 AND 12),
  model_id uuid NOT NULL REFERENCES public.official_models(id),
  provider_revision_id uuid NOT NULL REFERENCES public.official_provider_revisions(id),
  channel_fingerprint text NOT NULL CHECK (char_length(channel_fingerprint) BETWEEN 1 AND 256),
  image_api_protocol text NOT NULL CHECK (image_api_protocol IN ('openai-images','openai-chat-completions','gemini-generate-content')),
  status text NOT NULL CHECK (status IN ('running','succeeded','failed','skipped')),
  http_status integer CHECK (http_status BETWEEN 100 AND 599),
  reason text CHECK (reason IN ('authentication','rate_limited','quota','upstream','network','timeout','invalid_response','configuration','safety','invalid_request','cooldown','worker_interrupted','deadline','download')),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  PRIMARY KEY (task_id, priority),
  CHECK ((status='running') = (completed_at IS NULL)),
  CHECK ((status IN ('failed','skipped')) = (reason IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS official_attempt_recent_idx ON public.official_image_attempts
  (model_id,provider_revision_id,channel_fingerprint,completed_at DESC)
  WHERE status IN ('succeeded','failed');
CREATE INDEX IF NOT EXISTS official_tasks_admin_idx ON public.official_generation_tasks (created_at DESC,id DESC);
