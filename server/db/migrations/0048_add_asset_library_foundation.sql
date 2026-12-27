-- Expand only: do not enroll historical assets or reactivate released quota.
ALTER TABLE public.assets
  ADD COLUMN IF NOT EXISTS library_purpose text NOT NULL DEFAULT 'legacy';

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.assets'::regclass AND conname = 'assets_library_purpose_check') THEN
    ALTER TABLE public.assets ADD CONSTRAINT assets_library_purpose_check
      CHECK (library_purpose IN ('legacy', 'image', 'mask', 'thumbnail', 'preview', 'video'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.asset_library_folders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80 AND name = btrim(name)),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS asset_library_folder_name_unique
  ON public.asset_library_folders (workspace_id, lower(name));

CREATE TABLE IF NOT EXISTS public.asset_library_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 255 AND name = btrim(name)),
  folder_id uuid,
  favorite boolean NOT NULL DEFAULT false,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'trash', 'expired')),
  collected_at timestamptz NOT NULL DEFAULT now(),
  trashed_at timestamptz,
  trash_expires_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, asset_id),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, asset_id) REFERENCES public.assets(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, folder_id) REFERENCES public.asset_library_folders(workspace_id, id),
  CHECK (
    (state = 'active' AND trashed_at IS NULL AND trash_expires_at IS NULL)
    OR (state IN ('trash', 'expired') AND trashed_at IS NOT NULL
      AND trash_expires_at IS NOT NULL AND trash_expires_at = trashed_at + interval '720 hours')
  )
);
CREATE INDEX IF NOT EXISTS asset_library_items_page
  ON public.asset_library_items (workspace_id, state, collected_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS asset_library_items_folder_page
  ON public.asset_library_items (workspace_id, folder_id, collected_at DESC, id DESC)
  WHERE state = 'active';
CREATE INDEX IF NOT EXISTS asset_library_items_favorite_page
  ON public.asset_library_items (workspace_id, collected_at DESC, id DESC)
  WHERE state = 'active' AND favorite;
CREATE INDEX IF NOT EXISTS asset_library_items_expiration
  ON public.asset_library_items (trash_expires_at, id) WHERE state = 'trash';

-- A child is a thumbnail of one original; an original has at most one thumbnail.
-- Endpoints and purpose validation are performed by the asset library domain.
CREATE TABLE IF NOT EXISTS public.asset_derivatives (
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  parent_asset_id uuid NOT NULL,
  child_asset_id uuid NOT NULL,
  relation text NOT NULL DEFAULT 'thumbnail' CHECK (relation = 'thumbnail'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, child_asset_id),
  UNIQUE (workspace_id, parent_asset_id, relation),
  FOREIGN KEY (workspace_id, parent_asset_id) REFERENCES public.assets(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, child_asset_id) REFERENCES public.assets(workspace_id, id) ON DELETE CASCADE,
  CHECK (parent_asset_id <> child_asset_id)
);

COMMENT ON COLUMN public.assets.library_purpose IS
  'Persisted upload purpose. Legacy is intentionally not auto-enrolled; asset_kind alone cannot identify masks.';
COMMENT ON TABLE public.asset_library_items IS
  'Personal image retention and organization; expired rows remain as enrollment tombstones.';
