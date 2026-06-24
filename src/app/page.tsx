"use client";

import {
  ArrowDownToLine,
  Blend,
  Brush,
  Check,
  Crop,
  Download,
  Droplets,
  Eraser,
  FileImage,
  FileText,
  ImageDown,
  Layers,
  Maximize,
  Move,
  MousePointer2,
  PenLine,
  Plus,
  RotateCcw,
  RotateCw,
  ScanText,
  SlidersHorizontal,
  Sparkles,
  Stamp,
  Type,
  Upload,
  WandSparkles,
} from "lucide-react";
import { PointerEvent, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { createWorker } from "tesseract.js";
import { DndContext, DragEndEvent, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, horizontalListSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

type ToolId =
  | "compress"
  | "resize"
  | "crop"
  | "convert"
  | "upscale"
  | "object"
  | "watermark"
  | "redact"
  | "editor"
  | "social"
  | "imagePdf"
  | "pdfImage"
  | "ocr"
  | "batch";

type WorkspaceImage = {
  dataUrl: string;
  name: string;
  type: string;
  width: number;
  height: number;
};

type Rect = { x: number; y: number; w: number; h: number };
type Region = { id: string; kind: "object" | "redact"; rect: Rect };
type TextLayer = {
  id: string;
  kind: "watermark" | "text";
  x: number;
  y: number;
  text: string;
  size: number;
  opacity: number;
  rotation: number;
};
type ArrowLayer = { id: string; x1: number; y1: number; x2: number; y2: number };
type QueueItem = { id: string; name: string; status: "Ready" | "Processed"; preview?: string; output?: string };

const tools: { id: ToolId; name: string; icon: typeof Upload; detail: string }[] = [
  { id: "compress", name: "Compress image", icon: ImageDown, detail: "Pick quality, export" },
  { id: "resize", name: "Resize image", icon: Maximize, detail: "Set live output size" },
  { id: "crop", name: "Crop / rotate", icon: Crop, detail: "Drag crop box" },
  { id: "convert", name: "Convert format", icon: Blend, detail: "PNG, JPG, WebP" },
  { id: "upscale", name: "Upscale / enhance", icon: Sparkles, detail: "2x clean export" },
  { id: "object", name: "Remove unwanted object", icon: Eraser, detail: "Select object area" },
  { id: "watermark", name: "Add watermark", icon: Stamp, detail: "Click image to place" },
  { id: "redact", name: "Blur / redact", icon: Droplets, detail: "Select privacy area" },
  { id: "editor", name: "Basic editor", icon: SlidersHorizontal, detail: "Text, arrows, tone" },
  { id: "social", name: "Social-media presets", icon: Layers, detail: "Fit common sizes" },
  { id: "imagePdf", name: "Image to PDF", icon: FileText, detail: "One-click PDF" },
  { id: "pdfImage", name: "PDF to JPG / PNG", icon: FileImage, detail: "Render page 1" },
  { id: "ocr", name: "Image to text (OCR)", icon: ScanText, detail: "Local OCR" },
  { id: "batch", name: "Batch processing", icon: Brush, detail: "Multi-image export" },
];

const presets = [
  { label: "Instagram post", width: 1080, height: 1080 },
  { label: "Story / reel", width: 1080, height: 1920 },
  { label: "X / LinkedIn", width: 1600, height: 900 },
  { label: "YouTube thumb", width: 1280, height: 720 },
  { label: "Pinterest", width: 1000, height: 1500 },
];

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const mimeFromFormat = (format: string) =>
  format === "jpg" ? "image/jpeg" : format === "webp" ? "image/webp" : "image/png";
const extFromMime = (mime: string) =>
  mime.includes("jpeg") ? "jpg" : mime.includes("webp") ? "webp" : "png";

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function downloadDataUrl(dataUrl: string, filename: string) {
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = filename;
  link.click();
}

function retainedImage() {
  if (typeof window === "undefined") return null;
  try {
    return JSON.parse(window.sessionStorage.getItem("work-your-image-source") || "null") as WorkspaceImage | null;
  } catch {
    return null;
  }
}

async function canvasFromImage(
  src: string,
  width?: number,
  height?: number,
  draw?: (ctx: CanvasRenderingContext2D, img: HTMLImageElement, canvas: HTMLCanvasElement) => void,
) {
  const img = await loadImage(src);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width ?? img.naturalWidth));
  canvas.height = Math.max(1, Math.round(height ?? img.naturalHeight));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas is unavailable.");
  if (draw) draw(ctx, img, canvas);
  else ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function normalizeRect(rect: Rect): Rect {
  const x = rect.w < 0 ? rect.x + rect.w : rect.x;
  const y = rect.h < 0 ? rect.y + rect.h : rect.y;
  return { x, y, w: Math.abs(rect.w), h: Math.abs(rect.h) };
}

function makePdfFromJpeg(jpegDataUrl: string, width: number, height: number) {
  const binary = atob(jpegDataUrl.split(",")[1]);
  const pageW = Math.min(612, width);
  const pageH = Math.round((pageW / width) * height);
  const objects = [
    "1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj",
    "2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1>> endobj",
    `3 0 obj <</Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources <</XObject <</Im0 4 0 R>>>> /Contents 5 0 R>> endobj`,
    `4 0 obj <</Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${binary.length}>> stream\n${binary}\nendstream endobj`,
    `5 0 obj <</Length 42>> stream\nq ${pageW} 0 0 ${pageH} 0 0 cm /Im0 Do Q\nendstream endobj`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((obj) => {
    offsets.push(pdf.length);
    pdf += `${obj}\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach((offset) => {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  pdf += `trailer <</Size ${objects.length + 1} /Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i += 1) bytes[i] = pdf.charCodeAt(i) & 0xff;
  return URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
}

export default function Home() {
  const router = useRouter();
  const pathname = usePathname();
  const pathTool = pathname === "/" ? "crop" : pathname.slice(1);
  const initialTool = tools.some((tool) => tool.id === pathTool) ? (pathTool as ToolId) : "crop";
  const [activeTool, setActiveTool] = useState<ToolId>(initialTool);
  const [image, setImage] = useState<WorkspaceImage | null>(retainedImage);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [status, setStatus] = useState("Upload an image, then work directly on it.");
  const [isWorking, setIsWorking] = useState(false);
  const [quality, setQuality] = useState(78);
  const [format, setFormat] = useState("webp");
  const [resizeWidth, setResizeWidth] = useState(1200);
  const [resizeHeight, setResizeHeight] = useState(1200);
  const [rotate, setRotate] = useState(0);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [rect, setRect] = useState<Rect | null>(null);
  const [regions, setRegions] = useState<Region[]>([]);
  const [textLayers, setTextLayers] = useState<TextLayer[]>([]);
  const [arrowLayers, setArrowLayers] = useState<ArrowLayer[]>([]);
  const [selectedText, setSelectedText] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<"select" | "text" | "arrow">("select");
  const [ocrText, setOcrText] = useState("");
  const [socialPreset, setSocialPreset] = useState<(typeof presets)[number] | null>(null);
  const [socialZoom, setSocialZoom] = useState(1);
  const [socialOffset, setSocialOffset] = useState({ x: 0, y: 0 });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const activeRegionRef = useRef<string | null>(null);
  const dragTextRef = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const draftArrowRef = useRef<ArrowLayer | null>(null);
  const socialFrameRef = useRef<HTMLDivElement>(null);
  const socialDragRef = useRef<{ x: number; y: number; offsetX: number; offsetY: number } | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const active = useMemo(() => tools.find((tool) => tool.id === activeTool) ?? tools[0], [activeTool]);
  const selectedLayer = textLayers.find((layer) => layer.id === selectedText) ?? null;

  function resetFeatureState() {
    setRect(null);
    setRegions([]);
    setTextLayers([]);
    setArrowLayers([]);
    setSelectedText(null);
    setRotate(0);
    setBrightness(100);
    setContrast(100);
    setEditorMode("select");
    setSocialPreset(null);
    setSocialZoom(1);
    setSocialOffset({ x: 0, y: 0 });
    setOcrText("");
  }

  function setTool(id: ToolId) {
    setActiveTool(id);
    resetFeatureState();
    router.push(`/${id}`);
    if (id === "editor") setEditorMode("select");
    if (id === "crop") setStatus("Drag over the image to choose the crop area.");
    if (id === "object") setStatus("Drag around the object you want patched out.");
    if (id === "redact") setStatus("Drag over the area you want blurred or redacted.");
    if (id === "watermark") setStatus("Click the image to place editable watermark text.");
  }

  function pointFromEvent(event: PointerEvent<HTMLElement>) {
    if (!image || !imageRef.current) return null;
    const box = imageRef.current.getBoundingClientRect();
    return {
      x: clamp(((event.clientX - box.left) / box.width) * image.width, 0, image.width),
      y: clamp(((event.clientY - box.top) / box.height) * image.height, 0, image.height),
    };
  }

  async function setFile(file: File) {
    if (file.type === "application/pdf") {
      setPdfFile(file);
      setTool("pdfImage");
      setStatus(`${file.name} loaded. Render it to PNG or JPG.`);
      return;
    }
    if (!file.type.startsWith("image/")) return;
    const dataUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(file);
    });
    const img = await loadImage(dataUrl);
    const nextImage = {
      dataUrl,
      name: file.name.replace(/\.[^.]+$/, ""),
      type: file.type,
      width: img.naturalWidth,
      height: img.naturalHeight,
    };
    setImage(nextImage);
    try {
      window.sessionStorage.setItem("work-your-image-source", JSON.stringify(nextImage));
    } catch {}
    setResizeWidth(img.naturalWidth);
    setResizeHeight(img.naturalHeight);
    setRect({
      x: img.naturalWidth * 0.18,
      y: img.naturalHeight * 0.18,
      w: img.naturalWidth * 0.64,
      h: img.naturalHeight * 0.64,
    });
    setTextLayers([]);
    setArrowLayers([]);
    setStatus(`${file.name} loaded. Interact directly on the preview.`);
  }

  async function handleFiles(files: FileList | null) {
    if (!files?.length) return;
    setQueue(
      Array.from(files)
        .filter((file) => file.type.startsWith("image/"))
        .map((file) => ({ id: crypto.randomUUID(), name: file.name, status: "Ready", preview: URL.createObjectURL(file) })),
    );
    await setFile(files[0]);
  }

  function onOverlayPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (activeTool === "social" && socialPreset) {
      event.currentTarget.setPointerCapture(event.pointerId);
      socialDragRef.current = { x: event.clientX, y: event.clientY, offsetX: socialOffset.x, offsetY: socialOffset.y };
      return;
    }
    const point = pointFromEvent(event);
    if (!image || !point) return;
    if (activeTool === "crop" || activeTool === "object" || activeTool === "redact") {
      event.currentTarget.setPointerCapture(event.pointerId);
      startRef.current = point;
      if (activeTool === "crop") {
        setRect({ x: point.x, y: point.y, w: 1, h: 1 });
      } else {
        const id = crypto.randomUUID();
        activeRegionRef.current = id;
        setRegions((current) => [...current, { id, kind: activeTool, rect: { x: point.x, y: point.y, w: 1, h: 1 } }]);
      }
      return;
    }
    if (activeTool === "watermark") {
      addTextLayer(point.x, point.y, "watermark");
      return;
    }
    if (activeTool === "editor" && editorMode === "text") {
      addTextLayer(point.x, point.y, "text");
      return;
    }
    if (activeTool === "editor" && editorMode === "arrow") {
      event.currentTarget.setPointerCapture(event.pointerId);
      const arrow = { id: crypto.randomUUID(), x1: point.x, y1: point.y, x2: point.x, y2: point.y };
      draftArrowRef.current = arrow;
      setArrowLayers((layers) => [...layers, arrow]);
    }
  }

  function onOverlayPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (socialDragRef.current && activeTool === "social") {
      const box = event.currentTarget.getBoundingClientRect();
      const drag = socialDragRef.current;
      setSocialOffset({ x: drag.offsetX + (event.clientX - drag.x) / box.width, y: drag.offsetY + (event.clientY - drag.y) / box.height });
      return;
    }
    const point = pointFromEvent(event);
    if (!image || !point) return;
    if (startRef.current && activeTool === "crop") {
      setRect({ x: startRef.current.x, y: startRef.current.y, w: point.x - startRef.current.x, h: point.y - startRef.current.y });
    }
    if (startRef.current && (activeTool === "object" || activeTool === "redact") && activeRegionRef.current) {
      const id = activeRegionRef.current;
      setRegions((current) => current.map((region) => region.id === id ? { ...region, rect: { x: startRef.current!.x, y: startRef.current!.y, w: point.x - startRef.current!.x, h: point.y - startRef.current!.y } } : region));
    }
    if (draftArrowRef.current) {
      const id = draftArrowRef.current.id;
      setArrowLayers((layers) => layers.map((arrow) => (arrow.id === id ? { ...arrow, x2: point.x, y2: point.y } : arrow)));
    }
  }

  function onOverlayPointerUp() {
    if (rect) setRect(normalizeRect(rect));
    if (activeRegionRef.current) {
      const id = activeRegionRef.current;
      setRegions((current) => current.map((region) => region.id === id ? { ...region, rect: normalizeRect(region.rect) } : region));
    }
    startRef.current = null;
    activeRegionRef.current = null;
    socialDragRef.current = null;
    draftArrowRef.current = null;
  }

  function addTextLayer(x: number, y: number, kind: "watermark" | "text") {
    const id = crypto.randomUUID();
    const layer: TextLayer = {
      id,
      kind,
      x,
      y,
      text: kind === "watermark" ? "work your image" : "Double-click to edit",
      size: kind === "watermark" ? 44 : 38,
      opacity: kind === "watermark" ? 65 : 100,
      rotation: kind === "watermark" ? -18 : 0,
    };
    setTextLayers((layers) => [...layers, layer]);
    setSelectedText(id);
    setStatus("Text placed. Edit it in-place or drag the handle.");
  }

  function startTextDrag(event: PointerEvent<HTMLButtonElement>, layer: TextLayer) {
    const point = pointFromEvent(event);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragTextRef.current = { id: layer.id, dx: point.x - layer.x, dy: point.y - layer.y };
    setSelectedText(layer.id);
  }

  function moveText(event: PointerEvent<HTMLButtonElement>) {
    const point = pointFromEvent(event);
    const drag = dragTextRef.current;
    if (!point || !drag) return;
    setTextLayers((layers) =>
      layers.map((layer) =>
        layer.id === drag.id ? { ...layer, x: point.x - drag.dx, y: point.y - drag.dy } : layer,
      ),
    );
  }

  function endTextDrag() {
    dragTextRef.current = null;
  }

  async function commitCanvas(canvas: HTMLCanvasElement, message: string, mime = "image/png", qualityValue = 0.94) {
    const dataUrl = canvas.toDataURL(mime, qualityValue);
    if (!image) return;
    downloadDataUrl(dataUrl, `${image.name}-edited.${extFromMime(mime)}`);
    setStatus(`${message} Download complete - your original is still untouched.`);
  }

  function drawLayers(ctx: CanvasRenderingContext2D, scaleX = 1, scaleY = 1) {
    textLayers.forEach((layer) => {
      ctx.save();
      ctx.globalAlpha = layer.opacity / 100;
      ctx.font = `700 ${layer.size * scaleX}px Arial`;
      ctx.lineWidth = Math.max(3, layer.size * 0.08 * scaleX);
      ctx.strokeStyle = layer.kind === "watermark" ? "rgba(0,0,0,.6)" : "#cfff48";
      ctx.fillStyle = layer.kind === "watermark" ? "#ffffff" : "#111111";
      ctx.translate(layer.x * scaleX, layer.y * scaleY);
      ctx.rotate((layer.rotation * Math.PI) / 180);
      ctx.strokeText(layer.text, 0, 0);
      ctx.fillText(layer.text, 0, 0);
      ctx.restore();
    });
    arrowLayers.forEach((arrow) => {
      const x1 = arrow.x1 * scaleX;
      const y1 = arrow.y1 * scaleY;
      const x2 = arrow.x2 * scaleX;
      const y2 = arrow.y2 * scaleY;
      const angle = Math.atan2(y2 - y1, x2 - x1);
      ctx.save();
      ctx.strokeStyle = "#111111";
      ctx.fillStyle = "#111111";
      ctx.lineWidth = 8 * scaleX;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - 28 * Math.cos(angle - Math.PI / 7), y2 - 28 * Math.sin(angle - Math.PI / 7));
      ctx.lineTo(x2 - 28 * Math.cos(angle + Math.PI / 7), y2 - 28 * Math.sin(angle + Math.PI / 7));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    });
  }

  async function applyTool() {
    if (!image) {
      setStatus("Upload an image first.");
      return;
    }
    setIsWorking(true);
    try {
      if (activeTool === "compress" || activeTool === "convert") {
        const mime = mimeFromFormat(activeTool === "convert" ? format : "jpg");
        const canvas = await canvasFromImage(image.dataUrl, image.width, image.height, (ctx, img, target) => {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, target.width, target.height);
          ctx.drawImage(img, 0, 0);
          drawLayers(ctx);
        });
        await commitCanvas(canvas, `Exported as ${extFromMime(mime).toUpperCase()}.`, mime, quality / 100);
      }
      if (activeTool === "resize") {
        const scaleX = resizeWidth / image.width;
        const scaleY = resizeHeight / image.height;
        const canvas = await canvasFromImage(image.dataUrl, resizeWidth, resizeHeight, (ctx, img, target) => {
          ctx.drawImage(img, 0, 0, target.width, target.height);
          drawLayers(ctx, scaleX, scaleY);
        });
        setTextLayers([]);
        setArrowLayers([]);
        await commitCanvas(canvas, `Resized to ${resizeWidth} x ${resizeHeight}.`);
      }
      if (activeTool === "crop") {
        const crop = normalizeRect(rect ?? { x: 0, y: 0, w: image.width, h: image.height });
        const canvas = await canvasFromImage(image.dataUrl, crop.w, crop.h, (ctx, img) => {
          ctx.save();
          ctx.translate(crop.w / 2, crop.h / 2);
          ctx.rotate((rotate * Math.PI) / 180);
          ctx.drawImage(img, -crop.x - crop.w / 2, -crop.y - crop.h / 2);
          ctx.restore();
        });
        setTextLayers([]);
        setArrowLayers([]);
        await commitCanvas(canvas, `Cropped selected area and rotated ${rotate} degrees.`);
      }
      if (activeTool === "upscale") {
        const canvas = await canvasFromImage(image.dataUrl, image.width * 2, image.height * 2, (ctx, img, target) => {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.filter = "contrast(1.08) saturate(1.08) brightness(1.03)";
          ctx.drawImage(img, 0, 0, target.width, target.height);
          ctx.filter = "none";
          drawLayers(ctx, 2, 2);
        });
        setTextLayers([]);
        setArrowLayers([]);
        await commitCanvas(canvas, "Upscaled 2x and enhanced.");
      }
      if (activeTool === "object" || activeTool === "redact") {
        const targetRegions = regions.filter((region) => region.kind === activeTool).map((region) => normalizeRect(region.rect));
        const areas = targetRegions.length ? targetRegions : [{ x: image.width * 0.35, y: image.height * 0.35, w: image.width * 0.3, h: image.height * 0.2 }];
        const canvas = await canvasFromImage(image.dataUrl, image.width, image.height, (ctx, img, target) => {
          ctx.drawImage(img, 0, 0);
          areas.forEach((targetRect) => {
            if (activeTool === "redact") {
              ctx.filter = "blur(18px)";
              ctx.drawImage(target, targetRect.x, targetRect.y, targetRect.w, targetRect.h, targetRect.x, targetRect.y, targetRect.w, targetRect.h);
              ctx.filter = "none";
              ctx.fillStyle = "rgba(0,0,0,.15)";
              ctx.fillRect(targetRect.x, targetRect.y, targetRect.w, targetRect.h);
            } else {
              const sampleX = clamp(targetRect.x - Math.max(10, targetRect.w * 0.08), 0, image.width - 4);
              const sampleY = clamp(targetRect.y - Math.max(10, targetRect.h * 0.08), 0, image.height - 4);
              const sample = ctx.getImageData(sampleX, sampleY, 4, 4).data;
              ctx.fillStyle = `rgb(${sample[0]}, ${sample[1]}, ${sample[2]})`;
              ctx.fillRect(targetRect.x, targetRect.y, targetRect.w, targetRect.h);
              ctx.filter = "blur(12px)";
              ctx.drawImage(target, targetRect.x - 18, targetRect.y - 18, targetRect.w + 36, targetRect.h + 36, targetRect.x, targetRect.y, targetRect.w, targetRect.h);
              ctx.filter = "none";
            }
          });
        });
        await commitCanvas(canvas, activeTool === "redact" ? `Blurred ${areas.length} selected area${areas.length === 1 ? "" : "s"}.` : `Patched ${areas.length} selected object area${areas.length === 1 ? "" : "s"}.`);
      }
      if (activeTool === "watermark" || activeTool === "editor") {
        const canvas = await canvasFromImage(image.dataUrl, image.width, image.height, (ctx, img) => {
          ctx.filter = activeTool === "editor" ? `brightness(${brightness}%) contrast(${contrast}%)` : "none";
          ctx.drawImage(img, 0, 0);
          ctx.filter = "none";
          drawLayers(ctx);
        });
        await commitCanvas(canvas, activeTool === "editor" ? "Applied editor layers." : "Applied watermark layers.");
        setTextLayers([]);
        setArrowLayers([]);
      }
      if (activeTool === "social" && socialPreset) {
        const canvas = await canvasFromImage(image.dataUrl, socialPreset.width, socialPreset.height, (ctx, img, target) => {
          ctx.fillStyle = "#f6f6f2";
          ctx.fillRect(0, 0, target.width, target.height);
          const scale = Math.max(target.width / img.naturalWidth, target.height / img.naturalHeight) * socialZoom;
          const w = img.naturalWidth * scale;
          const h = img.naturalHeight * scale;
          ctx.drawImage(img, (target.width - w) / 2 + socialOffset.x * target.width, (target.height - h) / 2 + socialOffset.y * target.height, w, h);
        });
        await commitCanvas(canvas, `Exported ${socialPreset.label} frame.`);
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Operation failed.");
    } finally {
      setIsWorking(false);
    }
  }

  async function exportPdf() {
    if (!image) return;
    setIsWorking(true);
    try {
      const canvas = await canvasFromImage(image.dataUrl, image.width, image.height, (ctx, img) => {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, image.width, image.height);
        ctx.drawImage(img, 0, 0);
        drawLayers(ctx);
      });
      const href = makePdfFromJpeg(canvas.toDataURL("image/jpeg", 0.92), canvas.width, canvas.height);
      const link = document.createElement("a");
      link.href = href;
      link.download = `${image.name}.pdf`;
      link.click();
      setStatus("Image exported to PDF.");
    } finally {
      setIsWorking(false);
    }
  }

  async function renderPdf(formatChoice: "png" | "jpg") {
    if (!pdfFile) {
      pdfInputRef.current?.click();
      setStatus("Choose a PDF first.");
      return;
    }
    setIsWorking(true);
    try {
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.mjs", import.meta.url).toString();
      const pdf = await pdfjs.getDocument({ data: new Uint8Array(await pdfFile.arrayBuffer()) }).promise;
      const page = await pdf.getPage(1);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas is unavailable.");
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      const mime = formatChoice === "jpg" ? "image/jpeg" : "image/png";
      const dataUrl = canvas.toDataURL(mime, 0.92);
      setImage({
        dataUrl,
        name: pdfFile.name.replace(/\.pdf$/i, "-page-1"),
        type: mime,
        width: canvas.width,
        height: canvas.height,
      });
      downloadDataUrl(dataUrl, `${pdfFile.name.replace(/\.pdf$/i, "")}-page-1.${formatChoice}`);
      setStatus(`Rendered page 1 of ${pdf.numPages}.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "PDF render failed.");
    } finally {
      setIsWorking(false);
    }
  }

  async function runOcr() {
    if (!image) return;
    setIsWorking(true);
    setStatus("Running local OCR...");
    try {
      const worker = await createWorker("eng", 1, {
        workerPath: "/ocr/worker.min.js",
        corePath: "/ocr",
        langPath: "/tessdata",
        logger: (event) => event.status && setStatus(`OCR ${event.status} ${Math.round((event.progress ?? 0) * 100)}%`),
      });
      const result = await worker.recognize(image.dataUrl);
      await worker.terminate();
      setOcrText(result.data.text.trim() || "No text detected.");
      setStatus("OCR complete.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "OCR failed.");
    } finally {
      setIsWorking(false);
    }
  }

  async function runBatch() {
    const files = Array.from(fileInputRef.current?.files ?? []).filter((file) => file.type.startsWith("image/"));
    if (!files.length) {
      fileInputRef.current?.click();
      setStatus("Select multiple images for batch processing.");
      return;
    }
    setIsWorking(true);
    const processed: QueueItem[] = [];
    for (const file of files) {
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsDataURL(file);
      });
      const canvas = await canvasFromImage(dataUrl, 1200, 1200, (ctx, img, target) => {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, target.width, target.height);
        const scale = Math.min(target.width / img.naturalWidth, target.height / img.naturalHeight);
        const w = img.naturalWidth * scale;
        const h = img.naturalHeight * scale;
        ctx.drawImage(img, (target.width - w) / 2, (target.height - h) / 2, w, h);
      });
      processed.push({ id: crypto.randomUUID(), name: file.name, status: "Processed", preview: URL.createObjectURL(file), output: canvas.toDataURL("image/webp", quality / 100) });
    }
    setQueue(processed);
    setStatus(`Processed ${processed.length} images.`);
    setIsWorking(false);
  }

  const overlayCursor =
    activeTool === "social"
      ? "cursor-grab active:cursor-grabbing"
      : activeTool === "crop" || activeTool === "object" || activeTool === "redact" || editorMode === "arrow"
      ? "cursor-crosshair"
      : activeTool === "watermark" || (activeTool === "editor" && editorMode === "text")
        ? "cursor-text"
        : "cursor-pointer";

  function handleQueueDrag(event: DragEndEvent) {
    const { active: dragged, over } = event;
    if (!over || dragged.id === over.id) return;
    setQueue((items) => {
      const oldIndex = items.findIndex((item) => item.id === dragged.id);
      const newIndex = items.findIndex((item) => item.id === over.id);
      return arrayMove(items, oldIndex, newIndex);
    });
    setStatus("Batch order updated. Dragged thumbnails define the export order.");
  }

  return (
    <main
      className="min-h-screen overflow-hidden bg-[#080a14] text-slate-100 selection:bg-violet-400 selection:text-white"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        void handleFiles(event.dataTransfer.files);
      }}
    >
      <input ref={fileInputRef} className="hidden" type="file" accept="image/*,application/pdf" multiple onChange={(event) => void handleFiles(event.target.files)} />
      <input
        ref={pdfInputRef}
        className="hidden"
        type="file"
        accept="application/pdf"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void setFile(file);
        }}
      />

      <section className="relative mx-auto flex min-h-screen w-full max-w-[1800px] flex-col gap-5 px-4 py-4 sm:px-6 lg:px-8">
        <div className="pointer-events-none absolute -left-52 -top-52 size-[580px] rounded-full bg-violet-600/20 blur-[130px]" />
        <div className="pointer-events-none absolute -right-52 top-1/3 size-[520px] rounded-full bg-cyan-500/10 blur-[130px]" />
        <header className="relative flex flex-wrap items-center justify-between gap-3 rounded-[28px] border border-white/10 bg-[#111524]/80 px-4 py-3 shadow-2xl shadow-black/30 backdrop-blur-xl">
          <button className="flex cursor-pointer items-center gap-3 text-left" onClick={() => setTool("crop")}>
            <span className="grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-violet-400 to-blue-500 text-white shadow-lg shadow-violet-500/30">
              <WandSparkles size={22} />
            </span>
            <span>
              <span className="block text-xl font-semibold tracking-tight sm:text-2xl">work your image</span>
              <span className="text-sm text-slate-400">A hands-on image workspace.</span>
            </span>
          </button>
          <div className="flex flex-wrap items-center gap-1 rounded-2xl border border-white/8 bg-black/20 p-1">
            {(["crop", "watermark", "editor", "batch", "ocr"] as ToolId[]).map((id) => (
              <button key={id} className={`cursor-pointer rounded-xl px-4 py-2 text-sm font-medium transition ${activeTool === id ? "bg-white/12 text-white" : "text-slate-400 hover:bg-white/8 hover:text-white"}`} onClick={() => setTool(id)}>
                {tools.find((tool) => tool.id === id)?.name.split(" ")[0]}
              </button>
            ))}
          </div>
          <button className="flex cursor-pointer items-center gap-2 rounded-2xl bg-gradient-to-r from-violet-500 to-blue-500 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-violet-500/25 transition hover:brightness-110" onClick={() => fileInputRef.current?.click()}>
            <Upload size={18} />
            Upload
          </button>
        </header>

        <div className="grid flex-1 gap-5 xl:grid-cols-[300px_minmax(0,1fr)_330px]">
          <aside className="relative rounded-[30px] border border-white/10 bg-[#111524]/85 p-3 shadow-xl shadow-black/20 backdrop-blur-xl">
            <div className="mb-3 flex items-center justify-between px-2">
              <span className="text-sm font-semibold text-slate-400">Toolbox</span>
              <span className="rounded-full bg-violet-400/15 px-3 py-1 text-xs font-bold text-violet-200">{tools.length} tools</span>
            </div>
            <div className="grid gap-2">
              {tools.map((tool) => {
                const Icon = tool.icon;
                return (
                  <button
                    key={tool.id}
                    className={`flex cursor-pointer items-center gap-3 rounded-2xl border px-3 py-3 text-left transition ${
                      activeTool === tool.id ? "border-violet-400/40 bg-gradient-to-r from-violet-500/25 to-blue-500/15 text-white shadow-lg shadow-violet-950/30" : "border-white/5 bg-white/[.035] text-slate-300 hover:border-white/15 hover:bg-white/[.07]"
                    }`}
                    onClick={() => setTool(tool.id)}
                  >
                    <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${activeTool === tool.id ? "bg-white text-violet-600" : "bg-white/8 text-slate-300"}`}>
                      <Icon size={18} />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{tool.name}</span>
                      <span className={`block truncate text-xs ${activeTool === tool.id ? "text-white/60" : "text-slate-500"}`}>{tool.detail}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>

          <section className="relative flex min-h-[720px] flex-col overflow-hidden rounded-[34px] border border-white/10 bg-[#111524]/85 shadow-2xl shadow-black/30 backdrop-blur-xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/8 px-5 py-4">
              <div>
                <p className="text-sm text-violet-300">Live canvas · non-destructive</p>
                <h1 className="text-2xl font-semibold">{active.name}</h1>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="max-w-[420px] truncate rounded-full border border-white/8 bg-white/5 px-4 py-2 text-sm text-slate-300">{status}</span>
                {image && (
                  <button className="grid size-11 cursor-pointer place-items-center rounded-xl border border-white/10 bg-white/8 text-white hover:bg-white/15" onClick={() => downloadDataUrl(image.dataUrl, `${image.name}.${extFromMime(image.type)}`)}>
                    <Download size={18} />
                  </button>
                )}
              </div>
            </div>

            <div className="relative grid flex-1 place-items-center overflow-hidden bg-[radial-gradient(circle_at_center,#202743_0%,#0c0f1c_68%)] p-5">
              <FloatingControls
                activeTool={activeTool}
                quality={quality}
                setQuality={setQuality}
                format={format}
                setFormat={setFormat}
                resizeWidth={resizeWidth}
                resizeHeight={resizeHeight}
                setResizeWidth={setResizeWidth}
                setResizeHeight={setResizeHeight}
                rotate={rotate}
                setRotate={setRotate}
                brightness={brightness}
                contrast={contrast}
                setBrightness={setBrightness}
                setContrast={setContrast}
                editorMode={editorMode}
                setEditorMode={setEditorMode}
                selectedLayer={selectedLayer}
                updateSelected={(patch) => {
                  if (!selectedText) return;
                  setTextLayers((layers) => layers.map((layer) => (layer.id === selectedText ? { ...layer, ...patch } : layer)));
                }}
                apply={() => void applyTool()}
                socialPreset={socialPreset}
                setSocialPreset={(preset) => {
                  setSocialPreset(preset);
                  setSocialZoom(1);
                  setSocialOffset({ x: 0, y: 0 });
                  setStatus(`${preset.label} canvas ready. Drag the image and use zoom to frame it.`);
                }}
                socialZoom={socialZoom}
                setSocialZoom={setSocialZoom}
                exportPdf={() => void exportPdf()}
                renderPdf={renderPdf}
                runOcr={() => void runOcr()}
                runBatch={() => void runBatch()}
                choosePdf={() => pdfInputRef.current?.click()}
                isWorking={isWorking}
              />

              {image ? (
                <div
                  ref={socialFrameRef}
                  className={`relative max-h-full max-w-full ${activeTool === "social" && socialPreset ? "overflow-hidden rounded-xl border-2 border-violet-400 bg-slate-950 shadow-2xl" : "inline-block"}`}
                  style={
                    activeTool === "social" && socialPreset
                      ? socialPreset.width >= socialPreset.height
                        ? { width: "min(60vw, 760px)", aspectRatio: `${socialPreset.width}/${socialPreset.height}` }
                        : { height: "min(54vh, 600px)", aspectRatio: `${socialPreset.width}/${socialPreset.height}` }
                      : undefined
                  }
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    ref={imageRef}
                    src={image.dataUrl}
                    alt="Image being edited"
                    className={`block max-h-[70vh] max-w-full select-none rounded-lg object-contain shadow-2xl shadow-black/40 ${activeTool === "social" && socialPreset ? "absolute inset-0 size-full max-h-none max-w-none rounded-none object-cover" : ""}`}
                    style={{
                      filter: activeTool === "editor" ? `brightness(${brightness}%) contrast(${contrast}%)` : activeTool === "upscale" ? "contrast(1.08) saturate(1.08) brightness(1.03)" : undefined,
                      transform: activeTool === "social" && socialPreset ? `translate(${socialOffset.x * 100}%, ${socialOffset.y * 100}%) scale(${socialZoom})` : activeTool === "crop" ? `rotate(${rotate}deg)` : undefined,
                    }}
                    draggable={false}
                  />
                  <div
                    className={`absolute inset-0 ${overlayCursor}`}
                    onPointerDown={onOverlayPointerDown}
                    onPointerMove={onOverlayPointerMove}
                    onPointerUp={onOverlayPointerUp}
                  >
                    {activeTool === "social" && socialPreset && <span className="pointer-events-none absolute bottom-3 left-3 rounded-full bg-black/65 px-3 py-1.5 text-xs font-semibold text-white">{socialPreset.label} · drag to reposition</span>}
                    {activeTool === "crop" && rect && <SelectionBox image={image} rect={normalizeRect(rect)} label="Crop area" />}
                    {(activeTool === "object" || activeTool === "redact") && regions.filter((region) => region.kind === activeTool).map((region) => (
                      <SelectionBox key={region.id} image={image} rect={normalizeRect(region.rect)} label={activeTool === "object" ? "Object area" : "Blur area"} />
                    ))}
                    <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
                      <defs>
                        <marker id="arrow" markerHeight="8" markerWidth="8" orient="auto" refX="7" refY="4">
                          <path d="M0,0 L8,4 L0,8 Z" fill="#111" />
                        </marker>
                      </defs>
                      {arrowLayers.map((arrow) => (
                        <line
                          key={arrow.id}
                          x1={`${(arrow.x1 / image.width) * 100}%`}
                          y1={`${(arrow.y1 / image.height) * 100}%`}
                          x2={`${(arrow.x2 / image.width) * 100}%`}
                          y2={`${(arrow.y2 / image.height) * 100}%`}
                          stroke="#111"
                          strokeWidth="5"
                          strokeLinecap="round"
                          markerEnd="url(#arrow)"
                        />
                      ))}
                    </svg>
                    {textLayers.map((layer) => (
                      <div
                        key={layer.id}
                        className="absolute -translate-y-full"
                        style={{
                          left: `${(layer.x / image.width) * 100}%`,
                          top: `${(layer.y / image.height) * 100}%`,
                          opacity: layer.opacity / 100,
                          transform: `translateY(-100%) rotate(${layer.rotation}deg)`,
                          transformOrigin: "left bottom",
                        }}
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelectedText(layer.id);
                        }}
                        onPointerDown={(event) => event.stopPropagation()}
                      >
                        <button
                          className="absolute -left-4 -top-4 grid size-8 cursor-move place-items-center rounded-full bg-black text-white shadow"
                          onPointerDown={(event) => startTextDrag(event, layer)}
                          onPointerMove={moveText}
                          onPointerUp={endTextDrag}
                        >
                          <Move size={14} />
                        </button>
                        <span
                          className={`inline-block min-w-24 cursor-text whitespace-nowrap rounded-xl px-2 py-1 font-bold outline-none ${
                            selectedText === layer.id ? "ring-2 ring-[#cfff48]" : ""
                          } ${layer.kind === "watermark" ? "text-white [text-shadow:0_2px_8px_rgba(0,0,0,.65)]" : "bg-[#cfff48] text-black"}`}
                          style={{ fontSize: `${layer.size}px` }}
                          contentEditable
                          suppressContentEditableWarning
                          onPointerDown={(event) => event.stopPropagation()}
                          onBlur={(event) => {
                            const text = event.currentTarget.textContent || "";
                            setTextLayers((layers) => layers.map((item) => (item.id === layer.id ? { ...item, text } : item)));
                          }}
                        >
                          {layer.text}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <button className="flex max-w-md cursor-pointer flex-col items-center gap-4 rounded-[28px] border border-dashed border-violet-300/35 bg-white/[.04] px-10 py-14 text-center hover:border-violet-300/70" onClick={() => fileInputRef.current?.click()}>
                  <span className="grid size-16 place-items-center rounded-2xl bg-gradient-to-br from-violet-500 to-blue-500 text-white">
                    <Plus size={28} />
                  </span>
                  <span className="text-2xl font-semibold">Upload or drop an image</span>
                  <span className="text-sm text-slate-400">Drop an image, then select, drag, place text, draw arrows, crop, blur, and export directly on the canvas.</span>
                </button>
              )}
            </div>
          </section>

          <aside className="flex flex-col gap-5">
            <section className="rounded-[30px] border border-white/10 bg-[#111524]/85 p-5 shadow-xl shadow-black/20 backdrop-blur-xl">
              <h2 className="mb-4 text-xl font-semibold">{image?.name ?? pdfFile?.name ?? "No file loaded"}</h2>
              <div className="grid grid-cols-2 gap-3">
                <Metric label="Width" value={image ? String(image.width) : "--"} />
                <Metric label="Height" value={image ? String(image.height) : "--"} />
                <Metric label="Layers" value={String(textLayers.length + arrowLayers.length)} />
                <Metric label="Queue" value={String(queue.length)} />
              </div>
            </section>

            <section className="rounded-[30px] border border-violet-400/20 bg-gradient-to-br from-violet-600/35 to-blue-600/15 p-5 text-white shadow-xl shadow-violet-950/20">
              <div className="mb-5 grid size-12 place-items-center rounded-2xl bg-white/10 text-violet-100">
                <MousePointer2 size={22} />
              </div>
              <h2 className="text-2xl font-semibold">Direct manipulation</h2>
              <p className="mt-2 text-sm leading-6 text-white/60">
                Crop, rotate, blur, object removal, watermark, text, and arrows happen directly on the image. Every adjustment remains a live preview until you confirm the download.
              </p>
            </section>

            <section className="rounded-[30px] border border-white/10 bg-[#111524]/85 p-5 shadow-xl shadow-black/20 backdrop-blur-xl">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-lg font-semibold">Batch queue</h2>
                <span className="rounded-full bg-white/10 px-3 py-1 text-xs text-slate-300">{queue.length}</span>
              </div>
              <p className="mb-3 text-xs text-slate-500">Drag thumbnails to set export order.</p>
              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleQueueDrag}>
              <SortableContext items={queue.map((item) => item.id)} strategy={horizontalListSortingStrategy}>
              <div className="grid max-h-52 grid-cols-3 gap-2 overflow-auto">
                {queue.length ? (
                  queue.map((item, index) => (
                    <SortableThumbnail key={item.id} item={item} index={index} />
                  ))
                ) : (
                  <p className="col-span-3 rounded-2xl bg-white/5 p-4 text-sm text-slate-500">Batch files appear here.</p>
                )}
              </div>
              </SortableContext>
              </DndContext>
            </section>

            <section className="rounded-[30px] border border-white/10 bg-[#111524]/85 p-5 shadow-xl shadow-black/20 backdrop-blur-xl">
              <h2 className="mb-3 text-lg font-semibold">OCR text</h2>
              <textarea className="h-36 w-full resize-none rounded-2xl bg-white/5 p-3 text-sm text-slate-200 outline-none ring-1 ring-white/10 placeholder:text-slate-600 focus:ring-violet-400/50" value={ocrText} onChange={(event) => setOcrText(event.target.value)} placeholder="Extracted text appears here." />
            </section>
          </aside>
        </div>
      </section>
    </main>
  );
}

function FloatingControls(props: {
  activeTool: ToolId;
  quality: number;
  setQuality: (value: number) => void;
  format: string;
  setFormat: (value: string) => void;
  resizeWidth: number;
  resizeHeight: number;
  setResizeWidth: (value: number) => void;
  setResizeHeight: (value: number) => void;
  rotate: number;
  setRotate: (value: number) => void;
  brightness: number;
  contrast: number;
  setBrightness: (value: number) => void;
  setContrast: (value: number) => void;
  editorMode: "select" | "text" | "arrow";
  setEditorMode: (mode: "select" | "text" | "arrow") => void;
  selectedLayer: TextLayer | null;
  updateSelected: (patch: Partial<TextLayer>) => void;
  apply: () => void;
  socialPreset: (typeof presets)[number] | null;
  setSocialPreset: (preset: (typeof presets)[number]) => void;
  socialZoom: number;
  setSocialZoom: (value: number) => void;
  exportPdf: () => void;
  renderPdf: (format: "png" | "jpg") => void;
  runOcr: () => void;
  runBatch: () => void;
  choosePdf: () => void;
  isWorking: boolean;
}) {
  return (
    <div className="absolute left-5 top-5 z-20 flex max-w-[calc(100%-40px)] flex-wrap items-center gap-2 rounded-[24px] border border-white/10 bg-[#101525]/90 p-2 text-slate-100 shadow-2xl shadow-black/40 backdrop-blur-xl">
      {(props.activeTool === "compress" || props.activeTool === "batch") && <RangePill label="Quality" value={props.quality} setValue={props.setQuality} min={20} max={100} />}
      {props.activeTool === "convert" && (
        <div className="flex gap-1 rounded-full bg-white p-1">
          {["png", "jpg", "webp"].map((format) => (
            <button key={format} className={`cursor-pointer rounded-full px-4 py-2 text-sm font-bold ${props.format === format ? "bg-violet-500 text-white" : "text-slate-400 hover:bg-white/10"}`} onClick={() => props.setFormat(format)}>
              {format.toUpperCase()}
            </button>
          ))}
        </div>
      )}
      {props.activeTool === "resize" && (
        <>
          <NumberPill label="W" value={props.resizeWidth} setValue={props.setResizeWidth} />
          <NumberPill label="H" value={props.resizeHeight} setValue={props.setResizeHeight} />
        </>
      )}
      {props.activeTool === "crop" && (
        <>
          <IconButton icon={RotateCcw} label="-90" onClick={() => props.setRotate(props.rotate - 90)} />
          <span className="rounded-full bg-white/10 px-3 py-2 text-sm font-bold">{props.rotate} deg</span>
          <IconButton icon={RotateCw} label="+90" onClick={() => props.setRotate(props.rotate + 90)} />
        </>
      )}
      {props.activeTool === "editor" && (
        <>
          <ModeButton active={props.editorMode === "select"} icon={MousePointer2} label="Select" onClick={() => props.setEditorMode("select")} />
          <ModeButton active={props.editorMode === "text"} icon={Type} label="Text" onClick={() => props.setEditorMode("text")} />
          <ModeButton active={props.editorMode === "arrow"} icon={PenLine} label="Arrow" onClick={() => props.setEditorMode("arrow")} />
          <RangePill label="Bright" value={props.brightness} setValue={props.setBrightness} min={50} max={150} />
          <RangePill label="Contrast" value={props.contrast} setValue={props.setContrast} min={50} max={160} />
        </>
      )}
      {props.activeTool === "watermark" && <span className="rounded-full bg-white/10 px-4 py-2 text-sm font-semibold">Click canvas to place watermark</span>}
      {props.selectedLayer && (
        <>
          <RangePill label="Opacity" value={props.selectedLayer.opacity} setValue={(value) => props.updateSelected({ opacity: value })} min={10} max={100} />
          <RangePill label="Size" value={props.selectedLayer.size} setValue={(value) => props.updateSelected({ size: value })} min={16} max={120} />
          <RangePill label="Rotate" value={props.selectedLayer.rotation} setValue={(value) => props.updateSelected({ rotation: value })} min={-180} max={180} />
        </>
      )}
      {props.activeTool === "social" && (
        <div className="flex flex-wrap gap-1">
          {presets.map((preset) => (
            <button key={preset.label} className={`cursor-pointer rounded-full border px-3 py-2 text-xs font-bold transition ${props.socialPreset?.label === preset.label ? "border-violet-300 bg-violet-500 text-white" : "border-white/15 bg-slate-800 text-slate-100 hover:border-violet-300 hover:bg-slate-700"}`} onClick={() => props.setSocialPreset(preset)}>
              {preset.width}x{preset.height}
            </button>
          ))}
          {props.socialPreset && <RangePill label="Zoom" value={Math.round(props.socialZoom * 100)} setValue={(value) => props.setSocialZoom(value / 100)} min={50} max={250} />}
        </div>
      )}
      {props.activeTool === "imagePdf" ? (
        <PrimaryControl icon={FileText} label="Export PDF" loading={props.isWorking} onClick={props.exportPdf} />
      ) : props.activeTool === "pdfImage" ? (
        <>
          <PrimaryControl icon={FileImage} label="Choose PDF" loading={false} onClick={props.choosePdf} />
          <PrimaryControl icon={ImageDown} label="PNG" loading={props.isWorking} onClick={() => props.renderPdf("png")} />
          <PrimaryControl icon={ImageDown} label="JPG" loading={props.isWorking} onClick={() => props.renderPdf("jpg")} />
        </>
      ) : props.activeTool === "ocr" ? (
        <PrimaryControl icon={ScanText} label="Run OCR" loading={props.isWorking} onClick={props.runOcr} />
      ) : props.activeTool === "batch" ? (
        <PrimaryControl icon={Layers} label="Process batch" loading={props.isWorking} onClick={props.runBatch} />
      ) : props.activeTool === "social" ? (
        <PrimaryControl icon={Check} label="Confirm & download" loading={props.isWorking} onClick={props.apply} />
      ) : (
        <PrimaryControl icon={Check} label="Confirm & download" loading={props.isWorking} onClick={props.apply} />
      )}
    </div>
  );
}

function SelectionBox(props: { image: WorkspaceImage; rect: Rect; label: string }) {
  const isBlur = props.label === "Blur area";
  const isObject = props.label === "Object area";
  return (
    <div
      className={`pointer-events-none absolute border-2 border-violet-300 shadow-[0_0_0_9999px_rgba(0,0,0,.35)] ${isObject ? "bg-slate-300/40" : "bg-violet-400/20"}`}
      style={{
        left: `${(props.rect.x / props.image.width) * 100}%`,
        top: `${(props.rect.y / props.image.height) * 100}%`,
        width: `${(props.rect.w / props.image.width) * 100}%`,
        height: `${(props.rect.h / props.image.height) * 100}%`,
        backdropFilter: isBlur ? "blur(14px)" : undefined,
      }}
    >
      <span className="absolute -top-9 left-0 rounded-full bg-violet-500 px-3 py-1 text-xs font-bold text-white">
        {props.label} · {Math.round(props.rect.w)} x {Math.round(props.rect.h)}
      </span>
    </div>
  );
}

function RangePill(props: { label: string; value: number; setValue: (value: number) => void; min: number; max: number }) {
  return (
    <label className="flex items-center gap-2 rounded-full bg-white/10 px-3 py-2 text-xs font-bold text-slate-200">
      {props.label}
      <input className="w-20 cursor-pointer accent-violet-400" type="range" min={props.min} max={props.max} value={props.value} onChange={(event) => props.setValue(Number(event.target.value))} />
      <span>{props.value}</span>
    </label>
  );
}

function NumberPill(props: { label: string; value: number; setValue: (value: number) => void }) {
  return (
    <label className="flex items-center gap-2 rounded-full bg-white/10 px-3 py-2 text-xs font-bold text-slate-200">
      {props.label}
      <input className="w-20 rounded-full bg-white/10 px-2 py-1 outline-none" type="number" value={props.value} onChange={(event) => props.setValue(Number(event.target.value))} />
    </label>
  );
}

function IconButton(props: { icon: typeof Upload; label: string; onClick: () => void }) {
  const Icon = props.icon;
  return (
    <button className="flex cursor-pointer items-center gap-1 rounded-full bg-white/10 px-3 py-2 text-sm font-bold hover:bg-violet-500" onClick={props.onClick}>
      <Icon size={16} />
      {props.label}
    </button>
  );
}

function ModeButton(props: { active: boolean; icon: typeof Upload; label: string; onClick: () => void }) {
  const Icon = props.icon;
  return (
    <button className={`flex cursor-pointer items-center gap-1 rounded-full px-3 py-2 text-sm font-bold ${props.active ? "bg-violet-500 text-white" : "bg-white/10 hover:bg-white/20"}`} onClick={props.onClick}>
      <Icon size={16} />
      {props.label}
    </button>
  );
}

function PrimaryControl(props: { icon: typeof Upload; label: string; loading: boolean; onClick: () => void }) {
  const Icon = props.icon;
  return (
    <button className="flex cursor-pointer items-center gap-2 rounded-full bg-gradient-to-r from-violet-500 to-blue-500 px-4 py-2 text-sm font-bold text-white shadow-lg shadow-violet-950/40 disabled:cursor-wait disabled:opacity-40" disabled={props.loading} onClick={props.onClick}>
      <Icon size={16} />
      {props.loading ? "Working..." : props.label}
    </button>
  );
}

function Metric(props: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-white/5 bg-white/[.045] p-3">
      <p className="text-xs text-slate-500">{props.label}</p>
      <p className="truncate text-lg font-semibold">{props.value}</p>
    </div>
  );
}

function SortableThumbnail(props: { item: QueueItem; index: number }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: props.item.id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...attributes}
      {...listeners}
      className={`group relative cursor-grab overflow-hidden rounded-xl border border-white/10 bg-white/5 active:cursor-grabbing ${isDragging ? "z-20 scale-105 opacity-60 shadow-xl shadow-black" : ""}`}
      title={`${props.index + 1}. ${props.item.name}`}
    >
      {props.item.preview ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={props.item.preview} alt="" className="aspect-square w-full object-cover" draggable={false} />
      ) : (
        <div className="aspect-square bg-white/5" />
      )}
      <span className="absolute left-1 top-1 grid size-5 place-items-center rounded-md bg-black/65 text-[10px] font-bold text-white">{props.index + 1}</span>
      {props.item.output ? (
        <button
          className="absolute bottom-1 right-1 grid size-7 cursor-pointer place-items-center rounded-lg bg-violet-500 text-white opacity-0 shadow-lg transition group-hover:opacity-100"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            downloadDataUrl(props.item.output!, props.item.name.replace(/\.[^.]+$/, ".webp"));
          }}
          aria-label={`Download ${props.item.name}`}
        >
          <ArrowDownToLine size={14} />
        </button>
      ) : null}
    </div>
  );
}
