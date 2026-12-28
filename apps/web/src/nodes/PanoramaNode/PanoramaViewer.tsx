import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { SYSTEM, Viewer } from "@photo-sphere-viewer/core";
import { AutorotatePlugin } from "@photo-sphere-viewer/autorotate-plugin";
import { X } from "lucide-react";
import "@photo-sphere-viewer/core/index.css";
import { platformBridge } from "@/platform";
import styles from "./PanoramaNode.module.css";

export interface PanoramaViewerHandle {
  enterFullscreen: () => void;
}

export type PanoramaViewerStatus =
  "loading" | "ready" | "image-error" | "viewer-error";

type PanoramaViewerProps = {
  imageUrl: string;
  assetPath?: string;
  autoRotate: boolean;
  onStatusChange: (status: PanoramaViewerStatus) => void;
};

export const PanoramaViewer = forwardRef<
  PanoramaViewerHandle,
  PanoramaViewerProps
>(function PanoramaViewer(
  { imageUrl, assetPath, autoRotate, onStatusChange },
  ref,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const [ready, setReady] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useImperativeHandle(
    ref,
    () => ({
      enterFullscreen: () => {
        const container = containerRef.current;
        const dialog = dialogRef.current;
        if (!container || !dialog || !viewerRef.current) return;
        const expandInPage = () => {
          if (!dialog.isConnected || dialog.matches(":modal")) return;
          dialog.close();
          dialog.showModal();
          setExpanded(true);
        };
        if (document.fullscreenEnabled && container.requestFullscreen) {
          void container.requestFullscreen().catch(expandInPage);
        } else {
          expandInPage();
        }
      },
    }),
    [],
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let viewer: Viewer | undefined;
    let objectUrl: string | undefined;
    let cancelled = false;
    const load = async () => {
      let src = imageUrl;
      if (assetPath) {
        try {
          const blob = await platformBridge.loadWorkspaceAssetBlob(assetPath);
          if (cancelled) return;
          objectUrl = URL.createObjectURL(blob);
          src = objectUrl;
        } catch {
          if (!cancelled) onStatusChange("image-error");
          return;
        }
      }

      try {
        SYSTEM.load();
        viewer = new Viewer({
          container,
          navbar: false,
          loadingTxt: "",
          defaultZoomLvl: 0,
          plugins: [
            [
              AutorotatePlugin,
              {
                autorotateSpeed: "0.5rpm",
                autostartDelay: null,
                autostartOnIdle: false,
              },
            ],
          ],
        });
        viewerRef.current = viewer;
      } catch {
        onStatusChange("viewer-error");
        return;
      }

      try {
        // Await explicitly so an invalid image cannot become an unhandled rejection.
        const loaded = await viewer.setPanorama(src);
        if (cancelled || !loaded) return;
        setReady(true);
        onStatusChange("ready");
      } catch {
        if (!cancelled) onStatusChange("image-error");
      }
    };

    // Skip the viewer construction during Strict Mode's first effect pass.
    const timer = window.setTimeout(() => void load(), 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      viewerRef.current = null;
      try {
        viewer?.destroy();
      } finally {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      }
    };
  }, [assetPath, imageUrl, onStatusChange]);

  useEffect(() => {
    if (!ready) return;
    const plugin =
      viewerRef.current?.getPlugin<AutorotatePlugin>(AutorotatePlugin);
    if (!plugin) return;
    plugin.setOptions({ autostartOnIdle: autoRotate, autostartDelay: 2000 });
    if (autoRotate) plugin.start();
    else plugin.stop();
  }, [autoRotate, ready]);

  return (
    <dialog
      ref={dialogRef}
      open
      role={expanded ? "dialog" : "presentation"}
      aria-label={expanded ? "全景图片预览" : undefined}
      aria-modal={expanded || undefined}
      className={`nodrag nopan nowheel ${styles.viewerDialog}`}
      onClose={(event) => {
        // Restore the inline surface after the top-layer dialog closes.
        if (!event.currentTarget.open) {
          event.currentTarget.setAttribute("open", "");
          setExpanded(false);
        }
      }}
      onKeyDown={(event) => {
        if (event.currentTarget.matches(":modal")) event.stopPropagation();
      }}
    >
      <div ref={containerRef} className={styles.viewer} />
      <button
        type="button"
        className={styles.exitPreview}
        aria-label="关闭全景预览"
        onClick={() => dialogRef.current?.close()}
      >
        <X className="size-5" aria-hidden="true" />
      </button>
    </dialog>
  );
});
