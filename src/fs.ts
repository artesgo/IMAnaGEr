import { convertFileSrc, invoke } from "@tauri-apps/api/core";

export type Entry = {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modified: number | null;
  created: number | null;
};

// Only formats the webview can actually decode, so no card ever previews blank.
const IMAGE_EXTENSIONS = new Set([
  "apng", "avif", "bmp", "gif", "ico", "jfif", "jpe", "jpeg", "jpg", "png", "svg", "svgz", "webp",
]);

export const extension = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

export const isImage = (entry: Entry) =>
  !entry.isDir && IMAGE_EXTENSIONS.has(extension(entry.name));

// Formats the Rust side can decode and re-encode, so the editor can save them.
const EDITABLE_EXTENSIONS = new Set([
  "bmp", "gif", "ico", "jfif", "jpe", "jpeg", "jpg", "png", "tif", "tiff", "webp",
]);

export const isEditable = (entry: Entry) =>
  !entry.isDir && EDITABLE_EXTENSIONS.has(extension(entry.name));

export const imageSrc = (path: string) => convertFileSrc(path);

export const listDir = (path: string) => invoke<Entry[]>("list_dir", { path });

// Only paths that still exist as files come back, so stale labels never render broken cards.
export const statPaths = (paths: string[]) => invoke<Entry[]>("stat_paths", { paths });

export const listDrives = () => invoke<string[]>("list_drives");

export const searchEntries = (root: string, query: string, excluded: string[]) =>
  invoke<Entry[]>("search", { root, query, excluded });

export const createFolder = (parent: string, name: string) =>
  invoke<string>("create_folder", { parent, name });

export const deleteEntry = (path: string) => invoke<void>("delete_entry", { path });

export const moveEntry = (from: string, toDir: string, rename?: string) =>
  invoke<string>("move_entry", { from, toDir, rename });

export const renameEntry = (path: string, name: string) =>
  invoke<string>("rename_entry", { path, name });

export type CropRect = { x: number; y: number; width: number; height: number };

// Returns the path actually written: an unsupported typed extension falls back to the source's.
export const saveEditedImage = (
  source: string,
  dest: string,
  edit: { crop?: CropRect; width?: number; height?: number },
) => invoke<string>("save_edited_image", { source, dest, ...edit });

export const separator = (path: string) => (path.includes("\\") ? "\\" : "/");

export const joinName = (dir: string, name: string) =>
  `${dir.replace(/[\\/]+$/, "")}${separator(dir)}${name}`;

// "photo.jpg" -> "photo-copy.jpg", then "photo-copy-2.jpg", "photo-copy-3.jpg".
export const copyNames = (name: string, count = 20) => {
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  return Array.from(
    { length: count },
    (_, index) => `${base}-copy${index ? `-${index + 1}` : ""}${ext}`,
  );
};

export const normalizePath = (path: string) => path.replace(/[\\/]+$/, "").toLowerCase();

export const isInside = (path: string, folder: string) => {
  const root = normalizePath(folder);
  const target = normalizePath(path);
  return target === root || target.startsWith(`${root}\\`) || target.startsWith(`${root}/`);
};

export function breadcrumbs(path: string): { name: string; path: string }[] {
  // shortcut: handles drive-letter and POSIX paths; UNC shares split into pieces.
  const sep = separator(path);
  const absolute = path.startsWith("/") || /^[A-Za-z]:/.test(path);
  const out: { name: string; path: string }[] = [];
  let current = "";
  for (const part of path.split(/[\\/]+/).filter(Boolean)) {
    if (!current) {
      current = absolute && !/^[A-Za-z]:$/.test(part) ? sep + part : part;
      // Drive roots keep the separator, otherwise the path becomes drive-relative ("G:").
      if (/^[A-Za-z]:$/.test(part)) current += sep;
    } else {
      current = current.endsWith(sep) ? current + part : current + sep + part;
    }
    out.push({ name: part, path: current });
  }
  return out;
}

export function parentPath(path: string) {
  const parts = breadcrumbs(path);
  return parts.length > 1 ? parts[parts.length - 2].path : path;
}

export const baseName = (path: string) => {
  const parts = breadcrumbs(path);
  return parts.length ? parts[parts.length - 1].name : path;
};

export const formatBytes = (bytes: number) => {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exp;
  return `${value >= 10 || exp === 0 ? Math.round(value) : value.toFixed(1)} ${units[exp]}`;
};

export const formatDate = (ms: number | null) =>
  ms
    ? new Date(ms).toLocaleString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";
