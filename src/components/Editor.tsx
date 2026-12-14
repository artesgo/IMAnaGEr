import { save } from "@tauri-apps/plugin-dialog";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { extension, imageSrc, joinName, parentPath, saveEditedImage, type Entry } from "../fs";
import { Icon } from "./Icon";

type Props = {
  entry: Entry;
  onClose: () => void;
  onSaved: (path: string) => void;
};

type Box = { x: number; y: number; w: number; h: number };
type Size = { w: number; h: number };

const FOLDER_KEY = "imanager.edit-folder";

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

// Ignore empty or junk input while the user is still typing.
const parseSize = (raw: string) => {
  const value = Math.round(Number(raw));
  return Number.isFinite(value) && value > 0 ? value : null;
};

// The source format is kept by default; these are the ones the Rust side can encode.
function formatNote(name: string) {
  const ext = extension(name);
  if (ext === "gif") return "Cropping a GIF saves one frame; the animation is not kept.";
  if (ext === "webp") return "WebP output is lossless, so the new file may be larger than the original.";
  return null;
}

export function Editor({ entry, onClose, onSaved }: Props) {
  const [dims, setDims] = useState<Size | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  // Crop fields start empty: an empty side means the full image on that side.
  const [cropDraft, setCropDraft] = useState({ w: "", h: "" });
  // How much of the crop is written out: 1 = crop size, less = scaled down with it.
  const [ratio, setRatio] = useState(1);
  const [stage, setStage] = useState({ w: 0, h: 0 });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    id: number;
    x: number;
    y: number;
    originX: number;
    originY: number;
    scale: number;
  } | null>(null);

  // The stage decides how big the preview is drawn, so the overlay maps exactly onto it.
  useEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const observer = new ResizeObserver(([record]) => {
      setStage({ w: record.contentRect.width, h: record.contentRect.height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const ready = dims !== null && box !== null;
  const out = box
    ? {
        w: clamp(Math.round(box.w * ratio), 1, box.w),
        h: clamp(Math.round(box.h * ratio), 1, box.h),
      }
    : null;
  const scale =
    dims && stage.w > 0 && stage.h > 0
      ? Math.min(stage.w / dims.w, stage.h / dims.h)
      : 0;
  const display = dims && scale > 0 ? { w: dims.w * scale, h: dims.h * scale } : null;

  // Each crop side is independent; an empty field keeps the full image on that side.
  const cropSide = (side: "w" | "h", raw: string) => {
    if (!dims) return;
    const limit = side === "w" ? dims.w : dims.h;
    if (raw.trim() === "") {
      setCropDraft((current) => ({ ...current, [side]: "" }));
      setBox((current) => {
        if (!current) return current;
        const w = side === "w" ? limit : current.w;
        const h = side === "h" ? limit : current.h;
        return {
          w,
          h,
          x: clamp(current.x, 0, dims.w - w),
          y: clamp(current.y, 0, dims.h - h),
        };
      });
      return;
    }
    const value = parseSize(raw);
    if (value === null) {
      setCropDraft((current) => ({ ...current, [side]: raw }));
      return;
    }
    const clamped = clamp(value, 1, limit);
    setCropDraft((current) => ({ ...current, [side]: String(clamped) }));
    setBox((current) => {
      if (!current) return current;
      const w = side === "w" ? clamped : current.w;
      const h = side === "h" ? clamped : current.h;
      return {
        w,
        h,
        x: clamp(current.x, 0, dims.w - w),
        y: clamp(current.y, 0, dims.h - h),
      };
    });
  };

  // The output keeps the crop's aspect ratio; typing one side scales the other.
  const outputSide = (side: "w" | "h", raw: string) => {
    if (!box) return;
    const value = parseSize(raw);
    if (value === null) return;
    setRatio(clamp(value, 1, side === "w" ? box.w : box.h) / (side === "w" ? box.w : box.h));
  };

  const beginDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!box || !scale) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus();
    dragRef.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      originX: box.x,
      originY: box.y,
      scale,
    };
  };

  const moveBox = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId || !box || !dims) return;
    setBox({
      ...box,
      x: clamp(drag.originX + (event.clientX - drag.x) / drag.scale, 0, dims.w - box.w),
      y: clamp(drag.originY + (event.clientY - drag.y) / drag.scale, 0, dims.h - box.h),
    });
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.id === event.pointerId) dragRef.current = null;
  };

  const nudge = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!box || !dims) return;
    const step = event.shiftKey ? 10 : 1;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    setBox({
      ...box,
      x: clamp(box.x + move[0] * step, 0, dims.w - box.w),
      y: clamp(box.y + move[1] * step, 0, dims.h - box.h),
    });
  };

  const saveFile = async () => {
    if (!ready || !box || !out || saving) return;
    const ext = extension(entry.name);
    const stem = ext ? entry.name.slice(0, -(ext.length + 1)) : entry.name;
    const folder = localStorage.getItem(FOLDER_KEY) ?? parentPath(entry.path);
    const dest = await save({
      title: "Save edited image",
      defaultPath: joinName(folder, `${stem}-edited.${ext || "png"}`),
    });
    if (typeof dest !== "string") return;
    setSaving(true);
    setError(null);
    try {
      // Dragging yields fractional source pixels; Rust takes whole ones.
      const crop = {
        x: Math.round(box.x),
        y: Math.round(box.y),
        width: Math.round(box.w),
        height: Math.round(box.h),
      };
      const written = await saveEditedImage(entry.path, dest, {
        crop,
        width: out.w,
        height: out.h,
      });
      localStorage.setItem(FOLDER_KEY, parentPath(written));
      onSaved(written);
    } catch (reason) {
      setError(String(reason));
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal editor-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Edit ${entry.name}`}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="modal-head editor-head">
          <h2>Edit image</h2>
          <span className="editor-title" title={entry.path}>
            {entry.name}
          </span>
          <button className="icon-btn" onClick={onClose} aria-label="Close editor">
            <Icon name="x" width={16} height={16} />
          </button>
        </header>

        <div className="editor-body">
          <div className="editor-stage" ref={stageRef}>
            {!dims && !error && <span className="spinner" />}
            <div
              className="editor-image"
              style={
                display
                  ? { width: display.w, height: display.h }
                  : { visibility: "hidden" }
              }
            >
              <img
                src={imageSrc(entry.path)}
                alt={entry.name}
                draggable={false}
                onLoad={(event) => {
                  if (dims) return;
                  const img = event.currentTarget;
                  if (!img.naturalWidth || !img.naturalHeight) {
                    setError("Can't read this image");
                    return;
                  }
                  const natural = { w: img.naturalWidth, h: img.naturalHeight };
                  setDims(natural);
                  setBox({ x: 0, y: 0, w: natural.w, h: natural.h });
                }}
                onError={() =>
                  setError("Can't preview this image; the file may be damaged or unsupported")
                }
              />
              {box && dims && display && (
                <div
                  className="crop-box"
                  role="group"
                  tabIndex={0}
                  aria-label={`Crop area ${box.w} by ${box.h} at ${box.x}, ${box.y}`}
                  style={{
                    left: `${(box.x / dims.w) * 100}%`,
                    top: `${(box.y / dims.h) * 100}%`,
                    width: `${(box.w / dims.w) * 100}%`,
                    height: `${(box.h / dims.h) * 100}%`,
                  }}
                  onPointerDown={beginDrag}
                  onPointerMove={moveBox}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  onKeyDown={nudge}
                />
              )}
            </div>
          </div>

          <aside className="editor-side">
            <span className="editor-side-head">Crop area (px)</span>
            <div className="editor-fields">
              <label className="editor-field">
                <span>Width</span>
                <input
                  type="number"
                  min={1}
                  max={dims?.w}
                  value={cropDraft.w}
                  placeholder="Full"
                  aria-label="Crop width"
                  disabled={!dims}
                  onChange={(event) => cropSide("w", event.target.value)}
                />
              </label>
              <label className="editor-field">
                <span>Height</span>
                <input
                  type="number"
                  min={1}
                  max={dims?.h}
                  value={cropDraft.h}
                  placeholder="Full"
                  aria-label="Crop height"
                  disabled={!dims}
                  onChange={(event) => cropSide("h", event.target.value)}
                />
              </label>
            </div>
            <p className="editor-note">
              Empty keeps the full side. Drag the box to choose the area; arrow keys nudge
              it, Shift moves 10 px.
            </p>

            <span className="editor-side-head">Output size (px)</span>
            <div className="editor-fields">
              <label className="editor-field">
                <span>Width</span>
                <input
                  type="number"
                  min={1}
                  max={box?.w}
                  value={out?.w ?? ""}
                  aria-label="Output width"
                  disabled={!box}
                  onChange={(event) => outputSide("w", event.target.value)}
                />
              </label>
              <label className="editor-field">
                <span>Height</span>
                <input
                  type="number"
                  min={1}
                  max={box?.h}
                  value={out?.h ?? ""}
                  aria-label="Output height"
                  disabled={!box}
                  onChange={(event) => outputSide("h", event.target.value)}
                />
              </label>
            </div>
            <p className="editor-note">
              Kept at the crop&apos;s aspect ratio. Enlarging isn&apos;t supported.
            </p>

            <p className="editor-readout">
              {dims ? `${dims.w} × ${dims.h}` : "…"} →{" "}
              {out ? `${out.w} × ${out.h}` : "…"}
            </p>
            {formatNote(entry.name) && (
              <p className="editor-note">{formatNote(entry.name)}</p>
            )}
            {error && <p className="editor-error">{error}</p>}

            <div className="editor-actions">
              <button
                className="btn primary"
                onClick={saveFile}
                disabled={!ready || saving}
              >
                {saving ? "Saving…" : "Save…"}
              </button>
              <button className="btn" onClick={onClose}>
                Cancel
              </button>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
