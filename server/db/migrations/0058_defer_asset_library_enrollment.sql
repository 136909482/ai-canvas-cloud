ALTER TABLE public.asset_uploads
  ADD COLUMN IF NOT EXISTS defer_library_enrollment boolean NOT NULL DEFAULT false;
