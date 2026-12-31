import { useEffect, useRef, useState } from "react";
import {
  FileText,
  Image as Picture,
  SquareDashed,
  Video,
  Workflow,
} from "lucide-react";
import type { ProjectPreviewNode } from "@ai-canvas-cloud/contracts";
import type { createCloudAssetUrlCache } from "@/platform/cloud/cloudAssetUrlCache";
import { layoutProjectPreview } from "./projectPreview";
import s from "./HomePage.module.css";

type PreviewUrls = ReturnType<typeof createCloudAssetUrlCache>;

function PreviewImage({ id, urls }: { id: string; urls: PreviewUrls }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState("");
  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        const url = await urls.resolve(id);
        if (mounted) setSrc(url);
      } catch {
        // The node remains visible when its asset is unavailable.
      }
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        void load();
      },
      { rootMargin: "100px" },
    );
    if (ref.current) observer.observe(ref.current);
    return () => {
      mounted = false;
      observer.disconnect();
    };
  }, [id, urls]);
  return (
    <span ref={ref} className={s.previewImage}>
      {src ? (
        <img
          src={src}
          alt=""
          decoding="async"
          draggable={false}
          onError={() => setSrc("")}
        />
      ) : (
        <Picture />
      )}
    </span>
  );
}

function NodeSymbol({ type }: { type: string }) {
  if (/video/i.test(type)) return <Video />;
  if (/text|llm/i.test(type)) return <FileText />;
  if (/image|generate|panorama/i.test(type)) return <Picture />;
  return <Workflow />;
}

export function ProjectMiniature({
  nodes,
  urls,
}: {
  nodes: ProjectPreviewNode[];
  urls: PreviewUrls;
}) {
  const preview = layoutProjectPreview(nodes);
  return (
    <span className={s.miniature} aria-hidden="true">
      {preview.length ? (
        preview.map(({ node, style }) => (
          <span key={node.id} className={s.previewNode} style={style}>
            {node.assetId ? (
              <PreviewImage key={node.assetId} id={node.assetId} urls={urls} />
            ) : (
              <NodeSymbol type={node.nodeType} />
            )}
          </span>
        ))
      ) : (
        <SquareDashed className={s.emptyCanvas} />
      )}
    </span>
  );
}
