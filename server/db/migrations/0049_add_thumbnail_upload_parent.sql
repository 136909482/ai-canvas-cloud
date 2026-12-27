-- Persist intent before direct upload; only completed thumbnails become derivatives.
ALTER TABLE public.asset_uploads
  ADD COLUMN IF NOT EXISTS thumbnail_parent_asset_id uuid;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.asset_uploads'::regclass AND conname = 'asset_uploads_thumbnail_parent_fk') THEN
    ALTER TABLE public.asset_uploads ADD CONSTRAINT asset_uploads_thumbnail_parent_fk
      FOREIGN KEY (workspace_id, thumbnail_parent_asset_id)
      REFERENCES public.assets(workspace_id, id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS asset_uploads_thumbnail_parent
  ON public.asset_uploads(workspace_id, thumbnail_parent_asset_id)
  WHERE thumbnail_parent_asset_id IS NOT NULL;
