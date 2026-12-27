import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import {
  Brush,
  Check,
  Circle,
  Download,
  LoaderCircle,
  Minus,
  MousePointer2,
  Plus,
  RectangleHorizontal,
  RotateCcw,
  Save,
  Slash,
  Trash2,
  Type,
  Undo2,
  X,
} from "lucide-react";
import { TooltipIconButton } from "@/components/TooltipIconButton";
import { writeWorkspaceImageAsset } from "@/features/imageAssets/runtime";
import { getImportedImageNodeSize } from "@/features/imageImport/imageImportSizing";
import { buildProjectAssetPath } from "@/features/projectManager/projectAssetPaths";
import { platformBridge } from "@/platform";
import { useCanvasStore } from "@/store/useCanvasStore";
import { useFeedbackStore } from "@/store/useFeedbackStore";
import { useHistoryStore } from "@/store/useHistoryStore";
import { useImageEditorStore } from "@/store/useImageEditorStore";
import { useProjectStore } from "@/store/useProjectStore";
import { useSettingsStore } from "@/store/useSettingsStore";
import { themeClasses } from "@/styles/themeClasses";
import { useDialogFocus } from "@/hooks/useDialogFocus";
import {
  EDITOR_COLOR_SWATCHES,
  MAX_BRUSH_SIZE,
  MAX_TEXT_SIZE,
  MIN_BRUSH_SIZE,
  MIN_TEXT_BOX_HEIGHT,
  MIN_TEXT_BOX_WIDTH,
  MIN_TEXT_SIZE,
  TEXT_BOX_PADDING_X,
  TEXT_BOX_PADDING_Y,
  canvasToDataUrl,
  dataUrlToBlob,
  downloadDataUrl,
  drawTextAnnotation,
  getDownloadFileName,
  getImageNodeSize,
  getTextAnnotationMetrics,
  loadImage,
  type CanvasPoint,
  type DrawMode,
  type TextAnnotation,
  type TextDraft,
  type ToolMode,
} from "@/components/imageEditor/runtime";
import {
  clearDrawingCanvas,
  createDrawingHistory,
  getDrawingPreviewSize,
  getVisibleDrawings,
  paintDrawing,
  recordDrawing,
  undoDrawing,
  type Drawing,
} from "@/components/imageEditor/drawing";
import { loadImageEditorSource } from "@/components/imageEditor/imageSource";
import {
  readImageEditorPreferences,
  writeImageEditorPreferences,
  type ImageEditorPreferences,
} from "@/components/imageEditor/preferences";
const TOOLBAR_ICON_BUTTON_CLASS = `${themeClasses.iconButton} h-7 w-7 disabled:cursor-not-allowed disabled:border-transparent disabled:bg-transparent disabled:text-[var(--text-muted)]`;
const TOOLBAR_ICON_BUTTON_ACTIVE_CLASS =
  "h-7 w-7 border-violet-400/30 bg-violet-400/10 text-violet-500 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] hover:border-violet-400/30 hover:bg-violet-400/10 hover:text-violet-500";
const EDITOR_ACTION_BUTTON_CLASS =
  "flex h-9 items-center gap-2 rounded-lg border border-[var(--accent-violet-muted)] bg-[var(--accent-violet-soft)] px-3 text-xs font-semibold text-[var(--accent-violet-strong)] transition hover:border-[var(--accent-violet-strong)] hover:bg-[var(--accent-violet-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-violet-soft)] disabled:cursor-not-allowed disabled:border-[var(--border-subtle)] disabled:bg-[var(--control-bg)] disabled:text-[var(--text-muted)] disabled:opacity-70";

export function ImageFullscreenEditor() {
  const session = useImageEditorStore((state) => state.session);
  const close = useImageEditorStore((state) => state.close);
  const updateNodeData = useCanvasStore((state) => state.updateNodeData);
  const createImageEditorOutputNode = useCanvasStore(
    (state) => state.createImageEditorOutputNode,
  );
  const runTracked = useHistoryStore((state) => state.runTracked);
  const workspaceConfigured = useSettingsStore(
    (state) => state.runtime.workspaceConfigured,
  );
  const vaultUserId = useSettingsStore((state) => state.runtime.vaultUserId);
  const activeProjectId = useProjectStore((state) => state.activeProjectId);
  const notify = useFeedbackStore((state) => state.notify);
  const annotationCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const shapePreviewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const annotationContextRef = useRef<CanvasRenderingContext2D | null>(null);
  const maskContextRef = useRef<CanvasRenderingContext2D | null>(null);
  const shapePreviewContextRef = useRef<CanvasRenderingContext2D | null>(null);
  const editorViewportRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pendingZoomAnchorRef = useRef<{
    pointerX: number;
    pointerY: number;
    anchorX: number;
    anchorY: number;
  } | null>(null);
  const brushCursorElementRef = useRef<HTMLDivElement | null>(null);
  const textDraftInputRef = useRef<HTMLTextAreaElement | null>(null);
  const brushCursorFrameRef = useRef<number | null>(null);
  const brushCursorRef = useRef({ x: 0, y: 0, visible: false });
  const drawingFrameRef = useRef<number | null>(null);
  const activeDrawingRef = useRef<{
    mode: DrawMode;
    pointerId: number;
    drawing: Drawing;
    lastPoint: CanvasPoint;
    paintedSegments: number;
  } | null>(null);
  const textDragRef = useRef<{
    id: string;
    pointerId: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const drawModeRef = useRef<DrawMode>("annotation");
  const isPanningRef = useRef(false);
  const drawingHistoryRef = useRef({
    annotation: createDrawingHistory(),
    mask: createDrawingHistory(),
  });
  const [undoCounts, setUndoCounts] = useState<Record<DrawMode, number>>({
    annotation: 0,
    mask: 0,
  });
  const [initialPreferences] = useState(() =>
    readImageEditorPreferences(vaultUserId),
  );
  const preferencesRef = useRef<ImageEditorPreferences>(initialPreferences);
  const [drawMode, setDrawMode] = useState<DrawMode>("annotation");
  const [toolMode, setToolMode] = useState<ToolMode>(
    initialPreferences.annotation.toolMode,
  );
  const [brushSize, setBrushSize] = useState(
    initialPreferences.annotation.brushSize,
  );
  const [textSize, setTextSize] = useState(initialPreferences.textSize);
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null);
  const [textAnnotations, setTextAnnotations] = useState<TextAnnotation[]>([]);
  const [selectedTextId, setSelectedTextId] = useState<string | null>(null);
  const [brushColor, setBrushColor] = useState<string>(
    initialPreferences.annotation.color,
  );
  const [zoom, setZoom] = useState(1);
  const [isPanning, setIsPanning] = useState(false);
  const [colorPaletteOpen, setColorPaletteOpen] = useState(false);
  const [savingOutput, setSavingOutput] = useState<{
    action: "apply" | "save-as";
    mode: DrawMode;
  } | null>(null);
  const isSavingOutput = savingOutput !== null;
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadError, setLoadError] = useState<{
    imageUrl: string;
    message: string;
  } | null>(null);
  const [loadedImage, setLoadedImage] = useState<{
    sessionKey: string;
    image: HTMLImageElement;
    width: number;
    height: number;
  } | null>(null);
  const sessionKey = session
    ? `${session.nodeType}\u0000${session.nodeId}\u0000${session.imageUrl}\u0000${session.imageAsset?.relativePath ?? ""}`
    : "";
  const activeImage =
    session && loadedImage?.sessionKey === sessionKey ? loadedImage : null;
  const imageSize = activeImage
    ? { width: activeImage.width, height: activeImage.height }
    : { width: 0, height: 0 };
  const errorMsg =
    session && loadError?.imageUrl === session.imageUrl
      ? loadError.message
      : "";
  const dialogRef = useDialogFocus<HTMLDivElement>(Boolean(session), close);

  const releaseEditorBuffers = useCallback(() => {
    activeDrawingRef.current = null;
    drawingHistoryRef.current = {
      annotation: createDrawingHistory(),
      mask: createDrawingHistory(),
    };
    textDragRef.current = null;
    isPanningRef.current = false;
    annotationContextRef.current = null;
    maskContextRef.current = null;
    shapePreviewContextRef.current = null;

    for (const canvas of [
      annotationCanvasRef.current,
      maskCanvasRef.current,
      shapePreviewCanvasRef.current,
    ]) {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  }, []);

  const persistPreferences = (preferences: ImageEditorPreferences) => {
    preferencesRef.current = preferences;
    writeImageEditorPreferences(vaultUserId, preferences);
  };

  const selectDrawMode = (nextDrawMode: DrawMode) => {
    const preferences = preferencesRef.current;
    drawModeRef.current = nextDrawMode;
    setDrawMode(nextDrawMode);
    setToolMode(
      nextDrawMode === "annotation" ? preferences.annotation.toolMode : "brush",
    );
    setBrushSize(preferences[nextDrawMode].brushSize);
    setBrushColor(preferences[nextDrawMode].color);
    setTextDraft(null);
    setSelectedTextId(null);
  };

  const selectToolMode = (nextToolMode: ToolMode) => {
    setToolMode(nextToolMode);
    persistPreferences({
      ...preferencesRef.current,
      annotation: {
        ...preferencesRef.current.annotation,
        toolMode: nextToolMode,
      },
    });
  };

  const updateBrushColor = (color: string) => {
    setBrushColor(color);
    const mode = drawModeRef.current;
    persistPreferences({
      ...preferencesRef.current,
      [mode]: {
        ...preferencesRef.current[mode],
        color,
      },
    });
  };

  const updateBrushSize = (size: number) => {
    setBrushSize(size);
    const mode = drawModeRef.current;
    persistPreferences({
      ...preferencesRef.current,
      [mode]: {
        ...preferencesRef.current[mode],
        brushSize: size,
      },
    });
  };

  const updateTextSize = (size: number) => {
    setTextSize(size);
    persistPreferences({
      ...preferencesRef.current,
      textSize: size,
    });
  };

  useEffect(() => {
    drawModeRef.current = drawMode;
  }, [drawMode]);

  useEffect(() => {
    if (!textDraft) {
      return;
    }

    const input = textDraftInputRef.current;
    if (!input || document.activeElement === input) {
      return;
    }

    input.focus();
    const cursorPosition = input.value.length;
    input.setSelectionRange(cursorPosition, cursorPosition);
  }, [textDraft]);

  const updateUndoCountsFromHistory = useCallback(() => {
    setUndoCounts({
      annotation: drawingHistoryRef.current.annotation.undoCount,
      mask: drawingHistoryRef.current.mask.undoCount,
    });
  }, []);

  const undoDrawingForMode = useCallback(
    (mode: DrawMode) => {
      const context =
        mode === "mask" ? maskContextRef.current : annotationContextRef.current;
      const history = drawingHistoryRef.current[mode];
      if (!context || activeDrawingRef.current || !undoDrawing(history)) {
        return;
      }

      clearDrawingCanvas(context);
      for (const drawing of getVisibleDrawings(history)) {
        paintDrawing(context, drawing);
      }
      updateUndoCountsFromHistory();
    },
    [updateUndoCountsFromHistory],
  );

  const applyBrushCursor = useCallback(() => {
    const cursorElement = brushCursorElementRef.current;
    if (!cursorElement) {
      return;
    }

    const cursor = brushCursorRef.current;
    cursorElement.style.display = cursor.visible ? "block" : "none";
    cursorElement.style.transform = `translate3d(${cursor.x}px, ${cursor.y}px, 0) translate(-50%, -50%)`;
  }, []);

  const scheduleBrushCursor = useCallback(
    (x: number, y: number, visible: boolean) => {
      brushCursorRef.current = { x, y, visible };

      if (brushCursorFrameRef.current !== null) {
        return;
      }

      brushCursorFrameRef.current = requestAnimationFrame(() => {
        brushCursorFrameRef.current = null;
        applyBrushCursor();
      });
    },
    [applyBrushCursor],
  );

  useEffect(
    () => () => {
      if (brushCursorFrameRef.current !== null) {
        cancelAnimationFrame(brushCursorFrameRef.current);
        brushCursorFrameRef.current = null;
      }
      if (drawingFrameRef.current !== null) {
        cancelAnimationFrame(drawingFrameRef.current);
        drawingFrameRef.current = null;
      }
      releaseEditorBuffers();
    },
    [releaseEditorBuffers],
  );

  useEffect(() => {
    if (!session) {
      return;
    }

    let cancelled = false;
    setLoadError(null);

    loadImageEditorSource({
      imageUrl: session.imageUrl,
      relativePath: session.imageAsset?.relativePath,
      resolveAssetUrl: (relativePath) =>
        platformBridge.resolveWorkspaceAssetUrl(relativePath),
      clearAssetUrlCache: () => platformBridge.clearWorkspaceAssetUrlCache(),
      load: loadImage,
    })
      .then(({ value: image }) => {
        if (cancelled) {
          return;
        }

        const width = image.naturalWidth || image.width || 1;
        const height = image.naturalHeight || image.height || 1;
        drawingHistoryRef.current = {
          annotation: createDrawingHistory(),
          mask: createDrawingHistory(),
        };
        setUndoCounts({ annotation: 0, mask: 0 });
        setTextAnnotations([]);
        setSelectedTextId(null);
        setTextDraft(null);
        setLoadedImage({
          sessionKey,
          image,
          width,
          height,
        });
        setLoadError(null);
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }

        setLoadError({
          imageUrl: session.imageUrl,
          message: error instanceof Error ? error.message : "图片加载失败",
        });
      });

    return () => {
      cancelled = true;
    };
  }, [loadAttempt, session, sessionKey]);

  useLayoutEffect(() => {
    if (!activeImage || imageSize.width <= 0 || imageSize.height <= 0) {
      return;
    }

    const preview = getDrawingPreviewSize(imageSize.width, imageSize.height);
    const initializePreview = (canvas: HTMLCanvasElement | null) => {
      if (!canvas) return null;
      canvas.width = preview.width;
      canvas.height = preview.height;
      const context = canvas.getContext("2d");
      // Keep input coordinates and brush sizes in original image pixels.
      context?.scale(
        preview.width / imageSize.width,
        preview.height / imageSize.height,
      );
      return context;
    };
    annotationContextRef.current = initializePreview(
      annotationCanvasRef.current,
    );
    maskContextRef.current = initializePreview(maskCanvasRef.current);
    shapePreviewContextRef.current = initializePreview(
      shapePreviewCanvasRef.current,
    );
  }, [activeImage, imageSize.height, imageSize.width]);

  useEffect(() => {
    if (!session) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "z" &&
        !event.shiftKey
      ) {
        event.preventDefault();
        undoDrawingForMode(drawModeRef.current);
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [close, session, undoDrawingForMode]);

  useEffect(() => {
    const viewport = editorViewportRef.current;
    if (!session || !viewport) {
      return;
    }

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();

      const stage = stageRef.current;
      const direction = event.deltaY < 0 ? 1 : -1;
      const nextZoom = Math.min(
        4,
        Math.max(0.25, Number((zoom + direction * 0.1).toFixed(2))),
      );
      if (!stage || nextZoom === zoom) {
        return;
      }

      const stageRect = stage.getBoundingClientRect();
      pendingZoomAnchorRef.current = {
        pointerX: event.clientX,
        pointerY: event.clientY,
        anchorX:
          stageRect.width > 0
            ? Math.min(
                1,
                Math.max(0, (event.clientX - stageRect.left) / stageRect.width),
              )
            : 0.5,
        anchorY:
          stageRect.height > 0
            ? Math.min(
                1,
                Math.max(0, (event.clientY - stageRect.top) / stageRect.height),
              )
            : 0.5,
      };
      setZoom(nextZoom);
    };

    viewport.addEventListener("wheel", handleWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", handleWheel);
  }, [session, zoom]);

  useLayoutEffect(() => {
    const anchor = pendingZoomAnchorRef.current;
    const viewport = editorViewportRef.current;
    const stage = stageRef.current;
    if (!anchor || !viewport || !stage) {
      return;
    }

    pendingZoomAnchorRef.current = null;
    const stageRect = stage.getBoundingClientRect();
    viewport.scrollLeft +=
      stageRect.left + stageRect.width * anchor.anchorX - anchor.pointerX;
    viewport.scrollTop +=
      stageRect.top + stageRect.height * anchor.anchorY - anchor.pointerY;
    scheduleBrushCursor(
      stageRect.width * anchor.anchorX,
      stageRect.height * anchor.anchorY,
      brushCursorRef.current.visible,
    );
  }, [scheduleBrushCursor, zoom]);

  if (!session) {
    return null;
  }

  const getPointerCanvasPosition = (event: PointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    if (!canvas) {
      return null;
    }

    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    return {
      cursor: { x, y },
      point: {
        x: x * (imageSize.width / rect.width),
        y: y * (imageSize.height / rect.height),
      },
    };
  };

  const updateBrushCursor = (event: PointerEvent<HTMLCanvasElement>) => {
    const position = getPointerCanvasPosition(event);
    if (!position) {
      return null;
    }

    const shouldShowBrushCursor =
      drawMode === "mask" ||
      (drawMode === "annotation" &&
        toolMode !== "select" &&
        toolMode !== "text");
    scheduleBrushCursor(
      position.cursor.x,
      position.cursor.y,
      shouldShowBrushCursor,
    );
    return position;
  };

  const hideBrushCursor = () => {
    const cursor = brushCursorRef.current;
    scheduleBrushCursor(cursor.x, cursor.y, false);
  };

  const getDrawContext = (mode: DrawMode) =>
    mode === "mask" ? maskContextRef.current : annotationContextRef.current;

  const flushDrawingPreview = () => {
    drawingFrameRef.current = null;
    const active = activeDrawingRef.current;
    if (!active) return;

    const { drawing, mode } = active;
    if (drawing.tool === "brush") {
      const context = getDrawContext(mode);
      if (context && active.paintedSegments < drawing.segments.length) {
        paintDrawing(context, drawing, active.paintedSegments);
        active.paintedSegments = drawing.segments.length;
      }
    } else {
      const context = shapePreviewContextRef.current;
      if (context) {
        clearDrawingCanvas(context);
        paintDrawing(context, drawing);
      }
    }
  };

  const scheduleDrawingPreview = () => {
    if (drawingFrameRef.current === null) {
      drawingFrameRef.current = requestAnimationFrame(flushDrawingPreview);
    }
  };

  const commitTextDraft = () => {
    if (!textDraft) {
      return;
    }

    if (!textDraft.value.trim()) {
      setTextDraft(null);
      return;
    }

    const annotation: TextAnnotation = {
      id: textDraft.id,
      x: textDraft.x,
      y: textDraft.y,
      value: textDraft.value,
      fontSize: textDraft.fontSize,
      color: textDraft.color,
      rotation: textDraft.rotation,
    };
    setTextAnnotations((annotations) => {
      const existingIndex = annotations.findIndex(
        (item) => item.id === annotation.id,
      );
      if (existingIndex < 0) {
        return [...annotations, annotation];
      }

      return annotations.map((item) =>
        item.id === annotation.id ? annotation : item,
      );
    });
    setSelectedTextId(annotation.id);
    setToolMode("select");
    setTextDraft(null);
  };

  const extendDrawing = (point: CanvasPoint) => {
    const active = activeDrawingRef.current;
    if (!active) return;
    const { drawing, lastPoint } = active;
    if (point.x === lastPoint.x && point.y === lastPoint.y) return;
    if (drawing.tool === "brush") {
      drawing.segments.push({ from: lastPoint, to: point });
    } else {
      drawing.to = point;
    }
    active.lastPoint = point;
  };

  const handlePointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (event.button === 1) {
      hideBrushCursor();
      return;
    }
    if (event.button !== 0 || activeDrawingRef.current) return;

    const position =
      toolMode === "text"
        ? getPointerCanvasPosition(event)
        : updateBrushCursor(event);
    if (toolMode === "text") {
      hideBrushCursor();
    }
    if (!position) {
      return;
    }

    const { point } = position;
    if (drawMode === "annotation" && toolMode === "text") {
      event.preventDefault();
      if (textDraft) {
        commitTextDraft();
        return;
      }

      event.currentTarget.setPointerCapture(event.pointerId);
      setTextDraft({
        ...point,
        id: `text-annotation-${crypto.randomUUID()}`,
        value: "",
        fontSize: textSize,
        color: brushColor,
        rotation: 0,
      });
      return;
    }

    if (drawMode === "annotation" && toolMode === "select") {
      setSelectedTextId(null);
      return;
    }

    const style = { size: brushSize, color: brushColor };
    const drawing: Drawing =
      drawMode === "annotation" &&
      (toolMode === "line" || toolMode === "rect" || toolMode === "ellipse")
        ? { ...style, tool: toolMode, from: point, to: point }
        : { ...style, tool: "brush", segments: [{ from: point, to: point }] };
    event.currentTarget.setPointerCapture(event.pointerId);
    activeDrawingRef.current = {
      mode: drawMode,
      pointerId: event.pointerId,
      drawing,
      lastPoint: point,
      paintedSegments: 0,
    };
    scheduleDrawingPreview();
  };

  const handlePointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (isPanningRef.current || event.buttons === 4) {
      hideBrushCursor();
      return;
    }

    if (toolMode === "text") {
      hideBrushCursor();
      return;
    }
    const position = updateBrushCursor(event);
    if (!position || activeDrawingRef.current?.pointerId !== event.pointerId)
      return;
    extendDrawing(position.point);
    scheduleDrawingPreview();
  };

  const handlePointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    if (event.button === 1 || isPanningRef.current) {
      hideBrushCursor();
      return;
    }

    const position = toolMode === "text" ? null : updateBrushCursor(event);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    const active = activeDrawingRef.current;
    if (active?.pointerId !== event.pointerId) return;
    if (position && event.type === "pointerup") {
      extendDrawing(position.point);
    }
    if (drawingFrameRef.current !== null) {
      cancelAnimationFrame(drawingFrameRef.current);
      drawingFrameRef.current = null;
    }
    if (active.drawing.tool === "brush") {
      flushDrawingPreview();
    } else {
      const preview = shapePreviewContextRef.current;
      if (preview) clearDrawingCanvas(preview);
      const context = getDrawContext(active.mode);
      if (context) paintDrawing(context, active.drawing);
    }
    activeDrawingRef.current = null;
    recordDrawing(drawingHistoryRef.current[active.mode], active.drawing);
    updateUndoCountsFromHistory();
  };

  const handleViewportPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 1) {
      return;
    }

    const viewport = editorViewportRef.current;
    if (!viewport) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    hideBrushCursor();
    viewport.setPointerCapture(event.pointerId);
    viewport.dataset.panStartX = String(event.clientX);
    viewport.dataset.panStartY = String(event.clientY);
    viewport.dataset.panScrollLeft = String(viewport.scrollLeft);
    viewport.dataset.panScrollTop = String(viewport.scrollTop);
    isPanningRef.current = true;
    setIsPanning(true);
  };

  const handleViewportPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const viewport = editorViewportRef.current;
    if (!viewport || !isPanningRef.current || event.buttons !== 4) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    const startX = Number(viewport.dataset.panStartX || event.clientX);
    const startY = Number(viewport.dataset.panStartY || event.clientY);
    const startScrollLeft = Number(
      viewport.dataset.panScrollLeft || viewport.scrollLeft,
    );
    const startScrollTop = Number(
      viewport.dataset.panScrollTop || viewport.scrollTop,
    );
    viewport.scrollLeft = startScrollLeft - (event.clientX - startX);
    viewport.scrollTop = startScrollTop - (event.clientY - startY);
  };

  const handleViewportPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const viewport = editorViewportRef.current;
    if (!viewport || !isPanningRef.current) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    viewport.releasePointerCapture(event.pointerId);
    delete viewport.dataset.panStartX;
    delete viewport.dataset.panStartY;
    delete viewport.dataset.panScrollLeft;
    delete viewport.dataset.panScrollTop;
    isPanningRef.current = false;
    setIsPanning(false);
  };

  const clearDrawing = () => {
    const context = getDrawContext(drawMode);
    if (!context || activeDrawingRef.current) {
      return;
    }

    recordDrawing(drawingHistoryRef.current[drawMode], { tool: "clear" });
    updateUndoCountsFromHistory();
    setTextDraft(null);
    if (drawMode === "annotation") {
      setTextAnnotations([]);
      setSelectedTextId(null);
    }
    clearDrawingCanvas(context);
  };

  const editTextAnnotation = (annotation: TextAnnotation) => {
    setTextDraft({
      id: annotation.id,
      x: annotation.x,
      y: annotation.y,
      value: annotation.value,
      fontSize: annotation.fontSize,
      color: annotation.color,
      rotation: annotation.rotation,
    });
    setTextAnnotations((annotations) =>
      annotations.filter((item) => item.id !== annotation.id),
    );
    setSelectedTextId(annotation.id);
    setToolMode("text");
  };

  const handleTextAnnotationPointerDown = (
    event: PointerEvent<HTMLDivElement>,
    annotation: TextAnnotation,
  ) => {
    if (toolMode !== "select") {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    setSelectedTextId(annotation.id);
    const stage = stageRef.current;
    if (!stage) {
      return;
    }

    const stageRect = stage.getBoundingClientRect();
    const pointerX = (event.clientX - stageRect.left) / displayScale;
    const pointerY = (event.clientY - stageRect.top) / displayScale;
    textDragRef.current = {
      id: annotation.id,
      pointerId: event.pointerId,
      offsetX: pointerX - annotation.x,
      offsetY: pointerY - annotation.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleTextAnnotationPointerMove = (
    event: PointerEvent<HTMLDivElement>,
  ) => {
    const drag = textDragRef.current;
    const stage = stageRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !stage) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    const stageRect = stage.getBoundingClientRect();
    const pointerX = (event.clientX - stageRect.left) / displayScale;
    const pointerY = (event.clientY - stageRect.top) / displayScale;
    setTextAnnotations((annotations) =>
      annotations.map((annotation) =>
        annotation.id === drag.id
          ? {
              ...annotation,
              x: Math.max(
                0,
                Math.min(
                  imageSize.width - getTextAnnotationMetrics(annotation).width,
                  pointerX - drag.offsetX,
                ),
              ),
              y: Math.max(
                0,
                Math.min(
                  imageSize.height - MIN_TEXT_BOX_HEIGHT,
                  pointerY - drag.offsetY,
                ),
              ),
            }
          : annotation,
      ),
    );
  };

  const handleTextAnnotationPointerUp = (
    event: PointerEvent<HTMLDivElement>,
  ) => {
    const drag = textDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    textDragRef.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const drawTextAnnotations = (context: CanvasRenderingContext2D) => {
    textAnnotations.forEach((annotation) =>
      drawTextAnnotation(context, annotation),
    );
  };

  const createExportCanvas = () => {
    if (!activeImage) return null;

    const canvas = document.createElement("canvas");
    canvas.width = imageSize.width;
    canvas.height = imageSize.height;
    const context = canvas.getContext("2d");
    return context ? { canvas, context } : null;
  };

  const createMaskCanvas = (drawings: Drawing[]) => {
    const output = createExportCanvas();
    if (!output) return null;
    for (const drawing of drawings) {
      paintDrawing(output.context, drawing);
    }
    return output.canvas;
  };

  const createCompositedImage = () => {
    const output = createExportCanvas();
    if (!activeImage || !output) return null;

    const { canvas, context } = output;
    context.drawImage(activeImage.image, 0, 0);
    for (const drawing of getVisibleDrawings(
      drawingHistoryRef.current.annotation,
    )) {
      paintDrawing(context, drawing);
    }
    drawTextAnnotations(context);
    const maskDrawings = getVisibleDrawings(drawingHistoryRef.current.mask);
    if (maskDrawings.length > 0) {
      const mask = createMaskCanvas(maskDrawings);
      if (!mask) return null;
      context.globalAlpha = 0.22;
      context.drawImage(mask, 0, 0);
      mask.width = 0;
      mask.height = 0;
    }
    return canvasToDataUrl(canvas);
  };

  const createMaskImage = () => {
    const mask = createMaskCanvas(
      getVisibleDrawings(drawingHistoryRef.current.mask),
    );
    return mask ? canvasToDataUrl(mask) : null;
  };

  const persistEditorOutputImage = async (
    imageUrl: string,
    fileName: string,
    isMask = false,
  ) => {
    if (!workspaceConfigured) {
      return {
        imageUrl,
        imageAsset: null,
      };
    }

    const blob = await dataUrlToBlob(imageUrl);
    const imageAsset = await writeWorkspaceImageAsset({
      pathSegments: buildProjectAssetPath(activeProjectId, "edits"),
      fileName,
      blob,
      purpose: isMask ? "mask" : "image",
      originalWidth: imageSize.width,
      originalHeight: imageSize.height,
    });

    return {
      imageUrl: await platformBridge.resolveWorkspaceAssetUrl(
        imageAsset.relativePath,
      ),
      imageAsset,
    };
  };

  const applyToCurrentNode = async () => {
    if (isSavingOutput) {
      return;
    }

    const imageUrl = createCompositedImage();
    if (!imageUrl) {
      return;
    }

    const size =
      session.nodeType === "imageNode"
        ? getImportedImageNodeSize(imageSize.width, imageSize.height)
        : getImageNodeSize(imageSize.width, imageSize.height);
    setSavingOutput({ action: "apply", mode: "annotation" });

    try {
      const persistedImage = await persistEditorOutputImage(
        imageUrl,
        getDownloadFileName(),
      );
      const isGeneratedImage = session.nodeType === "generateNode";
      if (isGeneratedImage) {
        const sourceNode = useCanvasStore
          .getState()
          .nodes.find((node) => node.id === session.nodeId);
        if (
          useProjectStore.getState().activeProjectId !== activeProjectId ||
          sourceNode?.type !== "generateNode" ||
          sourceNode.data.imageUrl !== session.imageUrl ||
          sourceNode.data.status === "queued" ||
          sourceNode.data.status === "generating"
        ) {
          throw new Error("当前节点的图片已变更，可将编辑后的图片另存为新节点");
        }
      }
      runTracked(() => {
        updateNodeData(session.nodeId, {
          imageUrl: persistedImage.imageUrl,
          imageAsset: persistedImage.imageAsset,
          name: session.title,
          label: session.title,
          imageWidth: imageSize.width,
          imageHeight: imageSize.height,
          ...(isGeneratedImage ? {} : size),
        });
      });
      setSavingOutput(null);
      close();
    } catch (error) {
      setSavingOutput(null);
      notify({
        tone: "error",
        title: "图片保存失败",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const saveAsNewNode = async () => {
    if (isSavingOutput) {
      return;
    }

    const saveMode = drawModeRef.current;
    const isMaskOutput = saveMode === "mask";
    const imageUrl = isMaskOutput ? createMaskImage() : createCompositedImage();
    if (!imageUrl) {
      return;
    }

    setSavingOutput({ action: "save-as", mode: saveMode });

    try {
      const fileName = getDownloadFileName(isMaskOutput ? "-mask" : "-edit");
      const persistedImage = await persistEditorOutputImage(
        imageUrl,
        fileName,
        isMaskOutput,
      );

      const createdNodeId = runTracked(() =>
        createImageEditorOutputNode(session.nodeId, {
          label: isMaskOutput ? "蒙版图" : "编辑图",
          imageUrl: persistedImage.imageUrl,
          imageAsset: persistedImage.imageAsset,
          prompt: isMaskOutput ? "蒙版图" : "",
          model: isMaskOutput ? "manual-mask" : "manual-edit",
          ratio: "Auto",
          status: "done",
          errorMsg: "",
          imageWidth: imageSize.width,
          imageHeight: imageSize.height,
          sourceImageNodeId: isMaskOutput
            ? null
            : session.nodeType === "imageNode"
              ? session.nodeId
              : (session.sourceImageNodeId ?? null),
          originOperation: isMaskOutput ? "generate" : "image-edit",
          taskId: null,
        }),
      );
      if (!createdNodeId) {
        throw new Error("无法创建新的图片节点，请确认源节点仍然存在");
      }
      setSavingOutput(null);
      close();
    } catch (error) {
      setSavingOutput(null);
      notify({
        tone: "error",
        title: "图片保存失败",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const downloadImage = () => {
    const downloadMode = drawModeRef.current;
    const imageUrl =
      downloadMode === "mask" ? createMaskImage() : createCompositedImage();
    if (imageUrl) {
      downloadDataUrl(
        imageUrl,
        getDownloadFileName(
          downloadMode === "mask" ? "-mask" : "",
          session.preferredDownloadName,
        ),
      );
    }
  };

  const viewportWidth = Math.max(320, window.innerWidth - 96);
  const viewportHeight = Math.max(240, window.innerHeight - 84);
  const fitScale =
    imageSize.width > 0 && imageSize.height > 0
      ? Math.min(
          viewportWidth / imageSize.width,
          viewportHeight / imageSize.height,
          1,
        )
      : 1;
  const displayScale = fitScale * zoom;
  const stageWidth = imageSize.width * displayScale;
  const stageHeight = imageSize.height * displayScale;
  const brushCursorSize = Math.max(
    18,
    Math.min(44, brushSize * displayScale + 12),
  );
  const brushCursorDotSize = Math.max(
    6,
    Math.min(16, brushSize * displayScale * 0.5),
  );
  const selectedTextAnnotation = selectedTextId
    ? (textAnnotations.find((annotation) => annotation.id === selectedTextId) ??
      null)
    : null;
  const activeSize =
    toolMode === "text"
      ? textSize
      : selectedTextAnnotation
        ? selectedTextAnnotation.fontSize
        : brushSize;
  const activeSizeMin =
    toolMode === "text" || selectedTextAnnotation
      ? MIN_TEXT_SIZE
      : MIN_BRUSH_SIZE;
  const activeSizeMax =
    toolMode === "text" || selectedTextAnnotation
      ? MAX_TEXT_SIZE
      : MAX_BRUSH_SIZE;
  const textDraftLeft = textDraft ? textDraft.x * displayScale : 0;
  const textDraftTop = textDraft ? textDraft.y * displayScale : 0;
  const textDraftMetrics = textDraft
    ? getTextAnnotationMetrics({
        value: textDraft.value || " ",
        fontSize: textDraft.fontSize,
      })
    : { width: MIN_TEXT_BOX_WIDTH, height: MIN_TEXT_BOX_HEIGHT, lines: [] };
  const textDraftWidth = textDraftMetrics.width * displayScale;
  const textDraftHeight = textDraft
    ? textDraftMetrics.height * displayScale
    : MIN_TEXT_BOX_HEIGHT * displayScale;
  const annotationCanvasCursorClassName =
    toolMode === "text"
      ? "cursor-text"
      : toolMode === "select"
        ? "cursor-default"
        : "cursor-none";
  const canUndo = undoCounts[drawMode] > 0;
  const savingOutputMessage =
    savingOutput?.action === "apply"
      ? "正在保存图片并更新当前节点..."
      : savingOutput?.mode === "mask"
        ? "正在保存蒙版并创建新节点..."
        : savingOutput
          ? "正在保存图片并创建新节点..."
          : "";

  const getTextAnnotationStyle = (annotation: TextAnnotation) => {
    const { height, width } = getTextAnnotationMetrics(annotation);
    return {
      left: annotation.x * displayScale,
      top: annotation.y * displayScale,
      width: width * displayScale,
      minHeight: height * displayScale,
      padding: `${TEXT_BOX_PADDING_Y * displayScale}px ${TEXT_BOX_PADDING_X * displayScale}px`,
      fontSize: Math.max(1, annotation.fontSize * displayScale),
      color: annotation.color,
      transform: `rotate(${annotation.rotation}deg)`,
      transformOrigin: "0 0",
    };
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="图片全屏编辑器"
      tabIndex={-1}
      className="fixed inset-0 z-[10000] bg-[var(--canvas-bg)] text-[var(--text-primary)]"
    >
      <div
        className={`absolute left-1/2 top-2 z-20 flex -translate-x-1/2 items-center gap-1 p-[5px] ${themeClasses.strongPanel}`}
      >
        <div className={`${themeClasses.nodeSegmentGroup} h-7 w-[112px]`}>
          <button
            type="button"
            onClick={() => selectDrawMode("annotation")}
            className={`${themeClasses.nodeSegmentButton} whitespace-nowrap ${drawMode === "annotation" ? themeClasses.nodeSegmentButtonActive : ""}`}
            aria-pressed={drawMode === "annotation"}
            title="标注"
          >
            <span>标注</span>
          </button>
          <button
            type="button"
            onClick={() => selectDrawMode("mask")}
            className={`${themeClasses.nodeSegmentButton} whitespace-nowrap ${drawMode === "mask" ? themeClasses.nodeSegmentButtonActive : ""}`}
            aria-pressed={drawMode === "mask"}
            title="蒙版"
          >
            <span>蒙版</span>
          </button>
        </div>
        {drawMode === "annotation" ? (
          <>
            <div className="mx-1 h-5 w-px bg-[var(--border-subtle)]" />
            <TooltipIconButton
              label="选择"
              onClick={() => {
                commitTextDraft();
                selectToolMode("select");
              }}
              className={
                toolMode === "select"
                  ? TOOLBAR_ICON_BUTTON_ACTIVE_CLASS
                  : TOOLBAR_ICON_BUTTON_CLASS
              }
              icon={<MousePointer2 className="h-3.5 w-3.5" />}
            />
            <TooltipIconButton
              label="画笔"
              onClick={() => {
                commitTextDraft();
                selectToolMode("brush");
              }}
              className={
                toolMode === "brush"
                  ? TOOLBAR_ICON_BUTTON_ACTIVE_CLASS
                  : TOOLBAR_ICON_BUTTON_CLASS
              }
              icon={<Brush className="h-3.5 w-3.5" />}
            />
            <TooltipIconButton
              label="直线"
              onClick={() => {
                commitTextDraft();
                selectToolMode("line");
              }}
              className={
                toolMode === "line"
                  ? TOOLBAR_ICON_BUTTON_ACTIVE_CLASS
                  : TOOLBAR_ICON_BUTTON_CLASS
              }
              icon={<Slash className="h-3.5 w-3.5" />}
            />
            <TooltipIconButton
              label="矩形"
              onClick={() => {
                commitTextDraft();
                selectToolMode("rect");
              }}
              className={
                toolMode === "rect"
                  ? TOOLBAR_ICON_BUTTON_ACTIVE_CLASS
                  : TOOLBAR_ICON_BUTTON_CLASS
              }
              icon={<RectangleHorizontal className="h-3.5 w-3.5" />}
            />
            <TooltipIconButton
              label="圆形"
              onClick={() => {
                commitTextDraft();
                selectToolMode("ellipse");
              }}
              className={
                toolMode === "ellipse"
                  ? TOOLBAR_ICON_BUTTON_ACTIVE_CLASS
                  : TOOLBAR_ICON_BUTTON_CLASS
              }
              icon={<Circle className="h-3.5 w-3.5" />}
            />
            <TooltipIconButton
              label="文字"
              onClick={() => selectToolMode("text")}
              className={
                toolMode === "text"
                  ? TOOLBAR_ICON_BUTTON_ACTIVE_CLASS
                  : TOOLBAR_ICON_BUTTON_CLASS
              }
              icon={<Type className="h-3.5 w-3.5" />}
            />
          </>
        ) : null}
        {drawMode === "annotation" && selectedTextId ? (
          <>
            <div className="mx-1 h-5 w-px bg-[var(--border-subtle)]" />
            <TooltipIconButton
              label="重新编辑文字"
              onClick={() => {
                const annotation = textAnnotations.find(
                  (item) => item.id === selectedTextId,
                );
                if (annotation) {
                  editTextAnnotation(annotation);
                }
              }}
              className={TOOLBAR_ICON_BUTTON_CLASS}
              icon={<Type className="h-3.5 w-3.5" />}
            />
            <TooltipIconButton
              label="删除文字"
              onClick={() => {
                setTextAnnotations((annotations) =>
                  annotations.filter((item) => item.id !== selectedTextId),
                );
                setSelectedTextId(null);
              }}
              className={TOOLBAR_ICON_BUTTON_CLASS}
              icon={<Trash2 className="h-3.5 w-3.5" />}
            />
          </>
        ) : null}
        <div className="mx-1 h-5 w-px bg-[var(--border-subtle)]" />
        <TooltipIconButton
          label="缩小"
          onClick={() => setZoom((value) => Math.max(0.25, value - 0.1))}
          className={TOOLBAR_ICON_BUTTON_CLASS}
          icon={<Minus className="h-3.5 w-3.5" />}
        />
        <span className="flex h-7 w-11 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--control-bg)] text-[11px] font-medium tabular-nums text-[var(--text-secondary)]">
          {Math.round(displayScale * 100)}%
        </span>
        <TooltipIconButton
          label="放大"
          onClick={() => setZoom((value) => Math.min(4, value + 0.1))}
          className={TOOLBAR_ICON_BUTTON_CLASS}
          icon={<Plus className="h-3.5 w-3.5" />}
        />
        <div className="mx-1 h-5 w-px bg-[var(--border-subtle)]" />
        <div className="relative">
          <button
            type="button"
            onClick={() => setColorPaletteOpen((open) => !open)}
            className={`${TOOLBAR_ICON_BUTTON_CLASS} h-7 w-7`}
            aria-label="选择颜色"
            aria-expanded={colorPaletteOpen}
          >
            <span
              className="h-3.5 w-3.5 rounded-full border border-white/70 shadow-[0_0_0_1px_rgba(0,0,0,0.45),0_2px_6px_rgba(0,0,0,0.32)]"
              style={{ backgroundColor: brushColor }}
            />
          </button>
          {colorPaletteOpen ? (
            <div
              className={`absolute left-1/2 top-full z-30 mt-2 grid w-[8.5rem] -translate-x-1/2 grid-cols-4 justify-items-center gap-2 p-2 ${themeClasses.strongPanel}`}
            >
              {EDITOR_COLOR_SWATCHES.map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => {
                    updateBrushColor(color);
                    if (selectedTextId) {
                      setTextAnnotations((annotations) =>
                        annotations.map((annotation) =>
                          annotation.id === selectedTextId
                            ? { ...annotation, color }
                            : annotation,
                        ),
                      );
                    }
                    setColorPaletteOpen(false);
                  }}
                  className={`h-5 w-5 rounded-full border transition ${brushColor === color ? "border-white shadow-[0_0_0_2px_var(--accent-violet)]" : "border-white/40 hover:border-white/80"}`}
                  style={{ backgroundColor: color }}
                  aria-label={`选择颜色 ${color}`}
                  aria-pressed={brushColor === color}
                />
              ))}
            </div>
          ) : null}
        </div>
        <label className="flex h-7 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--control-bg)] px-2 text-[11px] text-[var(--text-muted)]">
          <span className="w-8 text-right tabular-nums">{activeSize}px</span>
          <input
            type="range"
            min={activeSizeMin}
            max={activeSizeMax}
            value={activeSize}
            onChange={(event) => {
              const nextSize = Number(event.currentTarget.value);
              if (toolMode === "text") {
                updateTextSize(nextSize);
              } else if (toolMode === "select" && selectedTextId) {
                setTextAnnotations((annotations) =>
                  annotations.map((annotation) =>
                    annotation.id === selectedTextId
                      ? { ...annotation, fontSize: nextSize }
                      : annotation,
                  ),
                );
              } else {
                updateBrushSize(nextSize);
              }
            }}
            className="w-28"
            style={{ accentColor: brushColor }}
            aria-label={toolMode === "text" ? "字体大小" : "画笔大小"}
          />
        </label>
        <TooltipIconButton
          label="撤销"
          onClick={() => undoDrawingForMode(drawMode)}
          disabled={!canUndo}
          className={TOOLBAR_ICON_BUTTON_CLASS}
          icon={<Undo2 className="h-3.5 w-3.5" />}
        />
        <TooltipIconButton
          label="清空当前图层"
          onClick={clearDrawing}
          className={TOOLBAR_ICON_BUTTON_CLASS}
          icon={<Trash2 className="h-3.5 w-3.5" />}
        />
        <TooltipIconButton
          label="重置缩放"
          onClick={() => setZoom(1)}
          className={TOOLBAR_ICON_BUTTON_CLASS}
          icon={<RotateCcw className="h-3.5 w-3.5" />}
        />
        <TooltipIconButton
          label={drawMode === "mask" ? "下载蒙版" : "下载图片"}
          onClick={downloadImage}
          className={TOOLBAR_ICON_BUTTON_CLASS}
          icon={<Download className="h-3.5 w-3.5" />}
        />
        <TooltipIconButton
          label="关闭"
          onClick={close}
          className={TOOLBAR_ICON_BUTTON_CLASS}
          icon={<X className="h-3.5 w-3.5" />}
        />
      </div>

      <div
        className={`absolute bottom-4 left-1/2 z-20 flex max-w-[calc(100vw-32px)] -translate-x-1/2 flex-col items-center gap-1.5 p-1.5 ${themeClasses.strongPanel}`}
      >
        {savingOutput ? (
          <div
            role="status"
            aria-live="polite"
            className="flex min-h-7 w-full items-center justify-center gap-2 px-2 text-xs font-medium text-[var(--text-secondary)]"
          >
            <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin text-violet-400" />
            <span>{savingOutputMessage}</span>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center justify-center gap-2">
          {drawMode === "annotation" ? (
            <button
              type="button"
              onClick={applyToCurrentNode}
              disabled={isSavingOutput}
              aria-busy={savingOutput?.action === "apply"}
              className={EDITOR_ACTION_BUTTON_CLASS}
            >
              {savingOutput?.action === "apply" ? (
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              {savingOutput?.action === "apply"
                ? "正在应用..."
                : "应用到当前节点"}
            </button>
          ) : null}
          <button
            type="button"
            onClick={saveAsNewNode}
            disabled={isSavingOutput}
            aria-busy={savingOutput?.action === "save-as"}
            className={EDITOR_ACTION_BUTTON_CLASS}
          >
            {savingOutput?.action === "save-as" ? (
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            {savingOutput?.action === "save-as"
              ? "正在处理..."
              : drawMode === "mask"
                ? "另存为蒙版节点"
                : "另存为新节点"}
          </button>
        </div>
      </div>

      <div
        ref={editorViewportRef}
        className={`image-editor-scrollbar h-full w-full overflow-auto ${isPanning ? "cursor-grabbing" : ""}`}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={handleViewportPointerUp}
      >
        <div
          className="grid place-items-center p-12"
          style={{
            minWidth: "100%",
            minHeight: "100%",
            width: imageSize.width > 0 ? stageWidth + 96 : "100%",
            height: imageSize.height > 0 ? stageHeight + 96 : "100%",
          }}
        >
          {errorMsg ? (
            <div
              role="alert"
              className="absolute left-1/2 top-16 z-20 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-red-400/20 bg-red-500/10 px-4 py-3 text-sm text-red-500 shadow-[var(--shadow-panel)] backdrop-blur-xl"
            >
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={() => {
                  platformBridge.clearWorkspaceAssetUrlCache();
                  setLoadAttempt((attempt) => attempt + 1);
                }}
                className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-red-400/25 px-2 text-xs font-semibold transition hover:bg-red-500/10"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                重试
              </button>
            </div>
          ) : null}
          {!activeImage && !errorMsg ? (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-3 text-sm text-[var(--text-secondary)]"
            >
              <LoaderCircle className="h-5 w-5 animate-spin text-violet-400" />
              <span>正在加载图片...</span>
            </div>
          ) : null}
          {imageSize.width > 0 && imageSize.height > 0 ? (
            <div
              ref={stageRef}
              className="relative shrink-0 shadow-[0_24px_80px_rgba(0,0,0,0.42)]"
              style={{
                width: stageWidth,
                height: stageHeight,
              }}
            >
              <img
                src={activeImage?.image.src}
                crossOrigin={
                  activeImage?.image.crossOrigin === "anonymous"
                    ? "anonymous"
                    : undefined
                }
                alt=""
                draggable={false}
                className="pointer-events-none absolute inset-0 h-full w-full"
              />
              <canvas
                ref={annotationCanvasRef}
                className={`absolute inset-0 h-full w-full touch-none ${annotationCanvasCursorClassName} ${drawMode === "annotation" ? "pointer-events-auto" : "pointer-events-none"}`}
                onPointerEnter={updateBrushCursor}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onPointerLeave={hideBrushCursor}
              />
              <canvas
                ref={shapePreviewCanvasRef}
                className="pointer-events-none absolute inset-0 h-full w-full"
              />
              <canvas
                ref={maskCanvasRef}
                className={`absolute inset-0 h-full w-full touch-none cursor-none opacity-[0.22] ${drawMode === "mask" ? "pointer-events-auto" : "pointer-events-none"}`}
                onPointerEnter={updateBrushCursor}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onPointerLeave={hideBrushCursor}
              />
              {drawMode === "annotation"
                ? textAnnotations.map((annotation) => {
                    const selected = selectedTextId === annotation.id;
                    return (
                      <div
                        key={annotation.id}
                        role="button"
                        tabIndex={0}
                        title="双击重新编辑"
                        className={`nodrag nopan absolute z-10 box-border select-none whitespace-pre rounded-sm border bg-transparent font-semibold leading-tight outline-none ${selected ? "border-white/90 ring-1 ring-violet-400/70" : "border-transparent"} ${toolMode === "select" ? "cursor-move hover:border-white/70" : "pointer-events-none"}`}
                        style={getTextAnnotationStyle(annotation)}
                        onPointerDown={(event) =>
                          handleTextAnnotationPointerDown(event, annotation)
                        }
                        onPointerMove={handleTextAnnotationPointerMove}
                        onPointerUp={handleTextAnnotationPointerUp}
                        onPointerCancel={handleTextAnnotationPointerUp}
                        onDoubleClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          editTextAnnotation(annotation);
                        }}
                      >
                        {annotation.value}
                      </div>
                    );
                  })
                : null}
              {textDraft && drawMode === "annotation" ? (
                <div
                  className="nodrag nopan absolute z-20"
                  style={{
                    left: textDraftLeft,
                    top: textDraftTop,
                    width: textDraftWidth,
                    height: Math.max(
                      textDraftHeight,
                      textSize * displayScale * 2.1,
                    ),
                  }}
                >
                  <textarea
                    ref={textDraftInputRef}
                    wrap="off"
                    value={textDraft.value}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      setTextDraft((draft) =>
                        draft ? { ...draft, value } : draft,
                      );
                    }}
                    onBlur={commitTextDraft}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.preventDefault();
                        setTextDraft(null);
                        return;
                      }

                      if (
                        (event.ctrlKey || event.metaKey) &&
                        event.key === "Enter"
                      ) {
                        event.preventDefault();
                        commitTextDraft();
                      }
                    }}
                    className="h-full w-full resize-none overflow-hidden whitespace-pre rounded-sm border border-white/80 bg-transparent font-semibold leading-tight outline-none focus:border-white focus:ring-1 focus:ring-white/55"
                    style={{
                      boxSizing: "border-box",
                      padding: `${TEXT_BOX_PADDING_Y * displayScale}px ${TEXT_BOX_PADDING_X * displayScale}px`,
                      fontSize: Math.max(1, textSize * displayScale),
                      color: brushColor,
                    }}
                  />
                </div>
              ) : null}
              <div
                ref={brushCursorElementRef}
                className="pointer-events-none absolute left-0 top-0 z-10 hidden will-change-transform"
                style={{
                  width: brushCursorSize,
                  height: brushCursorSize,
                  transform: "translate3d(0, 0, 0) translate(-50%, -50%)",
                }}
              >
                <span className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-white/95 shadow-[0_0_0_1px_rgba(0,0,0,0.45)]" />
                <span className="absolute left-0 top-1/2 h-px w-full -translate-y-1/2 bg-white/95 shadow-[0_0_0_1px_rgba(0,0,0,0.45)]" />
                <span
                  className="absolute left-1/2 top-1/2 rounded-full border border-white/95 bg-transparent shadow-[0_0_0_1px_rgba(0,0,0,0.45),0_1px_6px_rgba(0,0,0,0.28)]"
                  style={{
                    width: brushCursorDotSize,
                    height: brushCursorDotSize,
                    transform: "translate(-50%, -50%)",
                  }}
                />
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
