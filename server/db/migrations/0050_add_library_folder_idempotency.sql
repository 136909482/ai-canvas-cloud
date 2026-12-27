-- Preserve create identities after rename/delete so delayed retries cannot recreate folders.
ALTER TABLE public.asset_library_folders
  ADD COLUMN IF NOT EXISTS creation_key uuid,
  ADD COLUMN IF NOT EXISTS creation_name text,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS asset_library_folder_creation_unique
  ON public.asset_library_folders (workspace_id, creation_key);
CREATE UNIQUE INDEX IF NOT EXISTS asset_library_folder_active_name_unique
  ON public.asset_library_folders (workspace_id, lower(name)) WHERE deleted_at IS NULL;
DROP INDEX IF EXISTS public.asset_library_folder_name_unique;

-- Uploads retain their original destination intent even when the folder is removed.
ALTER TABLE public.asset_uploads ADD COLUMN IF NOT EXISTS library_folder_id uuid;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.asset_uploads'::regclass AND conname='asset_uploads_library_folder_fk') THEN
    ALTER TABLE public.asset_uploads ADD CONSTRAINT asset_uploads_library_folder_fk
      FOREIGN KEY (workspace_id,library_folder_id) REFERENCES public.asset_library_folders(workspace_id,id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS asset_uploads_library_folder
  ON public.asset_uploads(workspace_id,library_folder_id) WHERE library_folder_id IS NOT NULL;
