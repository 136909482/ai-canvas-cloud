export const CANVAS_NODE_CLIPBOARD_TYPE = "application/x-ai-canvas-node";
export const CANVAS_NODE_CLIPBOARD_TEXT = "AI Canvas 节点";

// Clipboard formats vary by application: some expose files, others only items.
export function getClipboardImageFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files = Array.from(data.files).filter((file) =>
    file.type.startsWith("image/"),
  );
  if (files.length > 0) return files;
  return Array.from(data.items)
    .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null);
}
