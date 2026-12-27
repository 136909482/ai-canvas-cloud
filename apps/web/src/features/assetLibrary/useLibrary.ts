import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AssetLibraryFolder,
  AssetLibraryItem,
  AssetLibraryListQuery,
} from "@ai-canvas-cloud/contracts";
import { libraryApi } from "./api";
import { appendLibraryPage } from "./model";

// Local to the mounted, session-keyed browser: no account-shared list cache.
export function useLibrary(query: AssetLibraryListQuery) {
  const [items, setItems] = useState<AssetLibraryItem[]>([]);
  const [folders, setFolders] = useState<AssetLibraryFolder[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const paging = useRef(false);
  const queryKey = JSON.stringify(query);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    paging.current = false;
    setLoading(true);
    setError("");
    setItems([]);
    setCursor(null);
    const timer = window.setTimeout(() => {
      void Promise.all([
        libraryApi.list(
          JSON.parse(queryKey) as AssetLibraryListQuery,
          request.signal,
        ),
        libraryApi.folders(request.signal),
      ])
        .then(([page, folderList]) => {
          if (request.signal.aborted) return;
          setItems(page.items);
          setCursor(page.nextCursor);
          setFolders(folderList.folders);
        })
        .catch((reason: unknown) => {
          if (!request.signal.aborted)
            setError(reason instanceof Error ? reason.message : "资产加载失败");
        })
        .finally(() => {
          if (!request.signal.aborted) setLoading(false);
        });
    }, 180);
    return () => {
      window.clearTimeout(timer);
      request.abort();
    };
  }, [queryKey, revision]);

  const loadMore = async () => {
    const request = controller.current;
    if (
      !cursor ||
      !request ||
      request.signal.aborted ||
      paging.current ||
      loading
    )
      return;
    paging.current = true;
    setLoading(true);
    setError("");
    try {
      const page = await libraryApi.list({ ...query, cursor }, request.signal);
      if (request.signal.aborted) return;
      setItems((current) => appendLibraryPage(current, page.items));
      setCursor(page.nextCursor);
    } catch (reason) {
      if (!request.signal.aborted)
        setError(reason instanceof Error ? reason.message : "加载更多失败");
    } finally {
      if (!request.signal.aborted) {
        paging.current = false;
        setLoading(false);
      }
    }
  };
  return { items, folders, cursor, loading, error, refresh, loadMore };
}
