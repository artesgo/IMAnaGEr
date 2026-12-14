import { useEffect, useRef, useState } from "react";
import { formatBytes, imageSrc, type Entry } from "../fs";
import { Icon } from "./Icon";

type Props = {
  images: Entry[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
};

type View = { scale: number; x: number; y: number };

const MAX_SCALE = 8;

export function Lightbox({ images, index, onIndex, onClose }: Props) {
  const image = images[index];
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [view, setView] = useState<View>({ scale: 1, x: 0, y: 0 });
  // Scale at which the whole image fits the stage; null until the current image has loaded.
  const [fitState, setFitState] = useState<{ path: string; scale: number } | null>(null);
  const fit = fitState && fitState.path === image?.path ? fitState.scale : null;
  const fitRef = useRef(1);
  const [dragging, setDragging] = useState(false);
  // Mirrors `view` so pointer/wheel handlers always see fresh values.
  const viewRef = useRef(view);
  // Zoom eases from the rendered scale toward this target, one step per animation frame.
  const targetRef = useRef(1);
  const cursorRef = useRef<{ x: number; y: number } | null>(null);
  const rafRef = useRef(0);
  const drag = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number } | null>(
    null,
  );

  const apply = (next: View) => {
    viewRef.current = next;
    setView(next);
  };

  // Scale 1 is the image's native pixels; never shrink below fit unless the image is smaller than the stage.
  const measure = (recenter: boolean) => {
    const stage = stageRef.current;
    const img = imgRef.current;
    if (!stage || !img || !img.naturalWidth || !image) return;
    const style = getComputedStyle(stage);
    const width =
      stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const height = stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    const next = Math.min(1, width / img.naturalWidth, height / img.naturalHeight);
    fitRef.current = next;
    setFitState({ path: image.path, scale: next });
    if (recenter || viewRef.current.scale <= next) apply({ scale: next, x: 0, y: 0 });
    targetRef.current = viewRef.current.scale;
  };

  useEffect(() => {
    drag.current = null;
    setDragging(false);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    // Keep the target glued to whatever is rendered, in case load already recentred.
    targetRef.current = viewRef.current.scale;
    cursorRef.current = null;
    setStatus("loading");
  }, [image?.path]);

  // Move focus into the viewer, and hand it back to the grid card when it closes.
  useEffect(() => {
    const previous = document.activeElement;
    closeRef.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  useEffect(() => {
    const handleResize = () => measure(false);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
    // `measure` reads `image`, so re-register per image.
  }, [image?.path]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    let lastFrame = 0;

    // Ease toward the target scale, keeping the point under the cursor pinned.
    const tick = () => {
      rafRef.current = 0;
      const img = imgRef.current;
      if (!img) return;
      const current = viewRef.current;
      const target = targetRef.current;
      const now = performance.now();
      const dt = Math.min(64, now - (lastFrame || now));
      lastFrame = now;
      // Time-based so 120 Hz displays and dropped frames feel the same.
      const eased = current.scale + (target - current.scale) * (1 - Math.exp(-dt / 55));
      const scale = Math.abs(target - eased) < 0.001 ? target : eased;
      const cursor = cursorRef.current;

      if (cursor && scale !== current.scale) {
        const rect = img.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2 - current.x;
        const centerY = rect.top + rect.height / 2 - current.y;
        const dx = cursor.x - centerX;
        const dy = cursor.y - centerY;
        const ratio = scale / current.scale;
        apply({ scale, x: dx - (dx - current.x) * ratio, y: dy - (dy - current.y) * ratio });
      } else {
        apply({ ...current, scale });
      }

      if (Math.abs(target - scale) < 0.001) {
        if (target <= fitRef.current + 0.001) apply({ scale: fitRef.current, x: 0, y: 0 });
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    // Native listener because React's onWheel is passive, so preventDefault wouldn't scroll-block.
    const handleWheel = (event: WheelEvent) => {
      const img = imgRef.current;
      // `fitRef` only matches the current image once it has reported its load.
      if (!img || !img.complete || !img.naturalWidth || drag.current) return;
      event.preventDefault();
      // Mice send ~100 px per notch, trackpads many small deltas; lines are ~16 px.
      const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      const next = Math.min(
        MAX_SCALE,
        Math.max(fitRef.current, targetRef.current * Math.exp(-Math.max(-120, Math.min(120, delta)) * 0.002)),
      );
      // Already at the zoom limit and idle: nothing to animate.
      if (next === targetRef.current && !rafRef.current) return;
      cursorRef.current = { x: event.clientX, y: event.clientY };
      targetRef.current = next;
      if (!rafRef.current) {
        lastFrame = 0;
        rafRef.current = requestAnimationFrame(tick);
      }
    };

    stage.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      stage.removeEventListener("wheel", handleWheel);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    };
  }, [image?.path]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "ArrowLeft" && index > 0) onIndex(index - 1);
      if (event.key === "ArrowRight" && index < images.length - 1) onIndex(index + 1);
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [index, images.length, onIndex, onClose]);

  if (!image) return null;

  const zoomed = fit !== null && view.scale > fit + 0.001;

  return (
    <div
      className="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="Image viewer"
      onClick={onClose}
      onKeyDown={(event) => {
        // Keep Tab inside the viewer; only its own buttons are reachable.
        if (event.key !== "Tab") return;
        const buttons = event.currentTarget.querySelectorAll<HTMLElement>("button");
        if (!buttons.length) return;
        const first = buttons[0];
        const last = buttons[buttons.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }}
    >
      <div className="lightbox-bar" onClick={(event) => event.stopPropagation()}>
        <div className="lightbox-title">
          <span>{image.name}</span>
          <span className="lightbox-meta">
            {index + 1} / {images.length} · {formatBytes(image.size)}
            {zoomed && ` · ${Math.round(view.scale * 100)}%`}
          </span>
        </div>
        <button
          ref={closeRef}
          className="icon-btn"
          onClick={onClose}
          title="Close (Esc)"
          aria-label="Close viewer"
        >
          <Icon name="x" />
        </button>
      </div>
      <div className="lightbox-stage" ref={stageRef}>
        {status === "loading" && <span className="spinner lightbox-spinner" />}
        {status === "error" && (
          <div className="lightbox-error">
            <Icon name="image" width={40} height={40} />
            <p>Can't preview this image. The file may be damaged or unsupported.</p>
            <p className="lightbox-error-hint">Press Esc to close.</p>
          </div>
        )}
        {index > 0 && (
          <button
            className="lightbox-nav prev"
            onClick={(event) => {
              event.stopPropagation();
              onIndex(index - 1);
            }}
            title="Previous image (←)"
            aria-label="Previous image"
          >
            <Icon name="chevronLeft" width={24} height={24} />
          </button>
        )}
        <img
          key={image.path}
          ref={imgRef}
          src={imageSrc(image.path)}
          alt={image.name}
          draggable={false}
          style={{
            // Until loaded, let CSS fit the image so it never flashes at full size.
            display: status === "error" ? "none" : undefined,
            maxWidth: fit === null ? "100%" : "none",
            maxHeight: fit === null ? "100%" : "none",
            transform:
              fit === null ? undefined : `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
            cursor: zoomed ? (dragging ? "grabbing" : "grab") : "zoom-in",
          }}
          onLoad={() => {
            setStatus("ready");
            measure(true);
          }}
          onError={() => setStatus("error")}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={() => {
            targetRef.current = fitRef.current;
            apply({ scale: fitRef.current, x: 0, y: 0 });
          }}
          onPointerDown={(event) => {
            if (!zoomed) return;
            // Finish any glide, then pan from where it stopped.
            if (rafRef.current) cancelAnimationFrame(rafRef.current);
            rafRef.current = 0;
            targetRef.current = viewRef.current.scale;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = {
              pointerId: event.pointerId,
              startX: event.clientX,
              startY: event.clientY,
              originX: viewRef.current.x,
              originY: viewRef.current.y,
            };
            setDragging(true);
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (!start || start.pointerId !== event.pointerId) return;
            apply({
              scale: viewRef.current.scale,
              x: start.originX + event.clientX - start.startX,
              y: start.originY + event.clientY - start.startY,
            });
          }}
          onPointerUp={() => {
            drag.current = null;
            setDragging(false);
          }}
          onPointerCancel={() => {
            drag.current = null;
            setDragging(false);
          }}
        />
        {index < images.length - 1 && (
          <button
            className="lightbox-nav next"
            onClick={(event) => {
              event.stopPropagation();
              onIndex(index + 1);
            }}
            title="Next image (→)"
            aria-label="Next image"
          >
            <Icon name="chevronRight" width={24} height={24} />
          </button>
        )}
      </div>
    </div>
  );
}
