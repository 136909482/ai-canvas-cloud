-- Resolve the protocol when submitting a task. Existing task snapshots keep Images.
ALTER TABLE public.official_models
  ADD COLUMN IF NOT EXISTS image_api_protocol text NOT NULL DEFAULT 'auto'
  CONSTRAINT official_model_image_api_protocol_check
  CHECK (image_api_protocol IN ('auto', 'openai-images', 'openai-chat-completions', 'gemini-generate-content'));
