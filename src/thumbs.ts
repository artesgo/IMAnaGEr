import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

// One request per file: the same image can appear in the grid, the label results
// and the details panel, and the promise makes those share a single thumbnail.
// shortcut: this map is never pruned, so browsing a huge library keeps one string
// per file for the life of the window; prune it if memory ever shows up.
const requests = new Map<string, Promise<string>>();

// Four at a time, so a fast scroll never starts a hundred decodes at once.
let active = 0;
const waiting: (() => void)[] = [];

async function limited<T>(task: () => Promise<T>) {
  if (active >= 4) await new Promise<void>((resolve) => waiting.push(resolve));
  active += 1;
  try {
    return await task();
  } finally {
    active -= 1;
    waiting.shift()?.();
  }
}

function thumbSrc(path: string) {  let request = requests.get(path);
  if (!request) {
    // A format the backend can't decode (SVG, AVIF, a damaged file) falls back to
    // the original, which the webview can still show.
    request = limited(() => invoke<string>("thumbnail", { path }))
      .then(convertFileSrc)
      .catch(() => convertFileSrc(path));
    requests.set(path, request);
  }
  return request;
}

// After a delete or move, the old path must not answer with a thumbnail it once had.
export const forgetThumbs = (paths: string[]) => {
  for (const path of paths) requests.delete(path);
};

// Thumbnail work waits for the wheel to settle, so scrolling stays smooth.
// Module-level on purpose: no card needs a prop just to know about scrolling.
let lastScroll = 0;
if (typeof window !== "undefined") {
  const touch = () => {
    lastScroll = Date.now();
  };
  window.addEventListener("wheel", touch, { passive: true });
  window.addEventListener("scroll", touch, { passive: true, capture: true });
}

const settled = () => Date.now() - lastScroll > 180;

// Returns the thumbnail URL once it exists; null until then.
export function useThumb(path: string, enabled: boolean) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer = 0;
    const load = () => {
      if (cancelled) return;
      if (!settled()) {
        timer = window.setTimeout(load, 160);
        return;
      }
      thumbSrc(path).then((next) => {
        if (!cancelled) setSrc(next);
      });
    };
    timer = window.setTimeout(load, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [path, enabled]);

  return src;
}
