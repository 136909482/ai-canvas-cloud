-- Additive, separate from image models and image tasks. No chat content is stored.
CREATE TABLE IF NOT EXISTS public.official_chat_models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_revision_id uuid NOT NULL REFERENCES public.official_provider_revisions(id),
  public_name text NOT NULL CHECK (char_length(btrim(public_name)) BETWEEN 1 AND 120),
  upstream_model_id text NOT NULL CHECK (char_length(btrim(upstream_model_id)) BETWEEN 1 AND 256),
  supports_vision boolean NOT NULL DEFAULT false,
  context_characters integer NOT NULL DEFAULT 32000 CHECK (context_characters BETWEEN 1000 AND 128000),
  max_output_tokens integer NOT NULL DEFAULT 4096 CHECK (max_output_tokens BETWEEN 256 AND 16384),
  price integer NOT NULL CHECK (price BETWEEN 1 AND 1000000),
  status text NOT NULL DEFAULT 'disabled' CHECK (status IN ('active','disabled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.official_chat_requests (
  id uuid PRIMARY KEY,
  user_id text NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  model_id uuid NOT NULL REFERENCES public.official_chat_models(id),
  provider_revision_id uuid NOT NULL REFERENCES public.official_provider_revisions(id),
  model_public_name text NOT NULL,
  upstream_model_id text NOT NULL,
  supports_vision boolean NOT NULL,
  context_characters integer NOT NULL,
  max_output_tokens integer NOT NULL,
  price integer NOT NULL CHECK (price BETWEEN 1 AND 1000000),
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready','running','succeeded','failed','canceled')),
  billing_status text NOT NULL DEFAULT 'reserved' CHECK (billing_status IN ('reserved','captured','released')),
  has_output boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '5 minutes'),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT official_chat_settlement_check CHECK (
    (status IN ('ready','running') AND billing_status='reserved' AND completed_at IS NULL)
    OR (status IN ('succeeded','failed','canceled') AND billing_status IN ('captured','released') AND completed_at IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS official_chat_expiry_idx ON public.official_chat_requests(expires_at) WHERE billing_status='reserved';
CREATE INDEX IF NOT EXISTS official_chat_owner_idx ON public.official_chat_requests(user_id,created_at DESC);
COMMENT ON TABLE public.official_chat_requests IS 'Official chat billing metadata only. No messages, generated text, Provider credentials, or image URLs.';
