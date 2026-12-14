import { homeDir, pictureDir } from "@tauri-apps/api/path";
import { confirm, open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import "./App.css";
import { Details } from "./components/Details";
import { Editor } from "./components/Editor";
import { Icon, Logo } from "./components/Icon";
import { Labels } from "./components/Labels";
import { Lightbox } from "./components/Lightbox";
import { Tree } from "./components/Tree";
import {
  baseName,
  breadcrumbs,
  copyNames,
  createFolder,
  deleteEntry,
  extension,
  formatBytes,
  isEditable,
  isImage,
  isInside,
  joinName,
  listDir,
  listDrives,
  moveEntry,
  normalizePath,
  parentPath,
  renameEntry,
  searchEntries,
  statPaths,
  type Entry,
} from "./fs";
import {
  labelChipStyle,
  labelDotColor,
  labelsOf,
  resolveLabel,
  withLabel,
  withoutLabel,
  type LabelMap,
} from "./labels";
import { forgetThumbs, useThumb } from "./thumbs";

const DEFAULT_KEY = "imanager.default-folder";
const EXCLUDED_KEY = "imanager.excluded-folders";
const PINNED_KEY = "imanager.pinned-folders";
const LABELS_KEY = "imanager.labels";
const RECENT_LABELS_KEY = "imanager.recent-labels";
const REVERSED_KEY = "imanager.reversed-order";

type Toast = { message: string; error?: boolean };
type Nav = { stack: string[]; position: number };
type MenuItem = { name: string; path: string; drive?: boolean };
type CrumbMenu = { path: string; title: string; left: number; top: number; drives: boolean };

function Subtitle({ entry, cwd, searching }: { entry: Entry; cwd: string; searching: boolean }) {
  if (searching && entry.path.startsWith(cwd)) {
    const relative = entry.path.slice(cwd.length).replace(/^[\\/]+/, "");
    const folder = relative.split(/[\\/]+/).slice(0, -1).join(" / ");
    return <span className="card-sub">{folder || baseName(cwd)}</span>;
  }
  return <span className="card-sub">{entry.isDir ? "Folder" : formatBytes(entry.size)}</span>;
}

type CardActions = {
  select: (entry: Entry, event: ReactMouseEvent) => void;
  open: (entry: Entry) => void;
  drop: (from: string, toDir: string) => void;
  exclude: (path: string) => void;
};

// Memoized: a large folder mounts hundreds of cards, so only the ones whose own
// props changed may re-render when the selection or the folder moves.
const EntryCard = memo(function EntryCard({
  entry,
  selected,
  tabbable,
  dragValue,
  cwd,
  searching,
  actions,
}: {
  entry: Entry;
  selected: boolean;
  tabbable: boolean;
  dragValue: string;
  cwd: string;
  searching: boolean;
  // Mutated in place by App every render, so its identity never changes and each
  // card still calls the current handler.
  actions: { current: CardActions };
}) {
  const [over, setOver] = useState(false);
  const image = isImage(entry);
  const cardRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const src = useThumb(entry.path, image && visible);

  // Thumbnails load only once the card is near the viewport and scrolling has settled,
  // so a fast scroll just paints placeholders instead of decoding images.
  useEffect(() => {
    const node = cardRef.current;
    if (!image || !node) return;
    const observer = new IntersectionObserver(
      ([record]) => setVisible(record.isIntersecting),
      { rootMargin: "300px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [image]);

  return (
    <div
      ref={cardRef}
      className={`card${selected ? " selected" : ""}${over ? " over" : ""}`}
      draggable
      // Only the selection (or the first card when nothing is selected) sits in the
      // tab order, so a large folder doesn't turn Tab into hundreds of stops.
      tabIndex={tabbable ? 0 : -1}
      role="button"
      aria-label={entry.name}
      title={entry.path}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          actions.current.open(entry);
        }
      }}
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", dragValue);
        event.dataTransfer.effectAllowed = "move";
      }}
      onClick={(event) => actions.current.select(entry, event)}
      onDoubleClick={() => actions.current.open(entry)}
      onDragOver={
        entry.isDir
          ? (event) => {
              event.preventDefault();
              event.stopPropagation();
              setOver(true);
            }
          : undefined
      }
      onDragLeave={entry.isDir ? () => setOver(false) : undefined}
      onDrop={
        entry.isDir
          ? (event) => {
              event.preventDefault();
              event.stopPropagation();
              setOver(false);
              const from = event.dataTransfer.getData("text/plain");
              if (from) actions.current.drop(from, entry.path);
            }
          : undefined
      }
    >
      <div className={`thumb${image ? " photo" : ""}${entry.isDir ? " is-folder" : ""}`}>
        {image ? (
          <>
            <Icon name="image" className="thumb-placeholder" width={28} height={28} />
            {src && (
              <img
                src={src}
                alt=""
                loading="lazy"
                decoding="async"
                draggable={false}
                onLoad={(event) => event.currentTarget.classList.add("is-loaded")}
                onError={(event) => event.currentTarget.remove()}
              />
            )}
          </>
        ) : (
          <Icon name={entry.isDir ? "folder" : "file"} width={entry.isDir ? 38 : 30} height={entry.isDir ? 38 : 30} />
        )}
        {!entry.isDir && !image && <span className="ext-badge">{extension(entry.name) || "file"}</span>}
        {entry.isDir && (
          <button
            className="card-exclude"
            title={`Exclude "${entry.name}" from the library`}
            aria-label={`Exclude ${entry.name}`}
            onClick={(event) => {
              event.stopPropagation();
              actions.current.exclude(entry.path);
            }}
            onDoubleClick={(event) => event.stopPropagation()}
            onDragStart={(event) => event.preventDefault()}
          >
            <Icon name="x" width={12} height={12} />
          </button>
        )}
        {selected && (
          <span className="card-check" aria-hidden="true">
            <Icon name="check" width={11} height={11} strokeWidth={2.6} />
          </span>
        )}
      </div>
      <div className="card-text">
        <span className="card-name">{entry.name}</span>
        <Subtitle entry={entry} cwd={cwd} searching={searching} />
      </div>
    </div>
  );
});

export default function App() {
  const [root, setRoot] = useState<string | null>(null);
  const [nav, setNav] = useState<Nav>({ stack: [], position: -1 });
  const cwd = nav.stack[nav.position] ?? null;

  const [entries, setEntries] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [version, setVersion] = useState(0);

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Entry[] | null>(null);
  const [searching, setSearching] = useState(false);

  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const lastClickedRef = useRef<string | null>(null);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [toast, setToast] = useState<Toast | null>(null);
  const [menu, setMenu] = useState<CrumbMenu | null>(null);
  const [menuItems, setMenuItems] = useState<MenuItem[] | null>(null);
  const [managingExclusions, setManagingExclusions] = useState(false);
  const [gridOver, setGridOver] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [excluded, setExcluded] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(EXCLUDED_KEY) ?? "[]");
      return Array.isArray(saved) ? saved.filter((path) => typeof path === "string") : [];
    } catch {
      return [];
    }
  });

  const excludedKeys = useMemo(() => new Set(excluded.map(normalizePath)), [excluded]);

  useEffect(() => {
    localStorage.setItem(EXCLUDED_KEY, JSON.stringify(excluded));
  }, [excluded]);

  const [pinned, setPinned] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(PINNED_KEY) ?? "[]");
      return Array.isArray(saved) ? saved.filter((path) => typeof path === "string") : [];
    } catch {
      return [];
    }
  });
  const pinnedKeys = useMemo(() => new Set(pinned.map(normalizePath)), [pinned]);

  useEffect(() => {
    localStorage.setItem(PINNED_KEY, JSON.stringify(pinned));
  }, [pinned]);

  const [labels, setLabels] = useState<LabelMap>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(LABELS_KEY) ?? "{}");
      return saved && typeof saved === "object" && !Array.isArray(saved) ? (saved as LabelMap) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    localStorage.setItem(LABELS_KEY, JSON.stringify(labels));
  }, [labels]);

  // Most recently applied labels, newest first; the Details panel offers the top few.
  const [recentLabels, setRecentLabels] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(RECENT_LABELS_KEY) ?? "[]");
      return Array.isArray(saved) ? saved.filter((name) => typeof name === "string") : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    localStorage.setItem(RECENT_LABELS_KEY, JSON.stringify(recentLabels));
  }, [recentLabels]);

  const addLabels = (paths: string[], name: string) => {
    const label = resolveLabel(labels, name);
    if (!label || !paths.length) return;
    setLabels((current) => paths.reduce((map, path) => withLabel(map, path, label), current));
    setRecentLabels((current) => [label, ...current.filter((known) => known !== label)].slice(0, 10));
  };

  const removeLabels = (paths: string[], name: string) => {
    if (!paths.length) return;
    setLabels((current) => paths.reduce((map, path) => withoutLabel(map, path, name), current));
  };

  const [labelsOpen, setLabelsOpen] = useState(false);
  const [reversed, setReversed] = useState(() => localStorage.getItem(REVERSED_KEY) === "1");
  useEffect(() => {
    localStorage.setItem(REVERSED_KEY, reversed ? "1" : "0");
  }, [reversed]);
  const [labelViewer, setLabelViewer] = useState<{ images: Entry[]; index: number } | null>(null);
  const [selectionLabelDraft, setSelectionLabelDraft] = useState("");

  const searchRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const crumbsRef = useRef<HTMLElement>(null);
  const dragScrollRef = useRef<{ frame: number; node: HTMLElement; y: number } | null>(null);

  const stopDragScroll = () => {
    const active = dragScrollRef.current;
    if (!active) return;
    cancelAnimationFrame(active.frame);
    dragScrollRef.current = null;
  };

  // Scroll while dragging near an edge, on its own frame loop so it keeps moving smoothly
  // even when no dragover events arrive. The scroll itself pauses thumbnail loading.
  const startDragScroll = (node: HTMLElement, y: number) => {
    const active = dragScrollRef.current;
    if (active?.node === node) {
      active.y = y;
      return;
    }
    stopDragScroll();
    const state = { frame: 0, node, y };
    const step = () => {
      const rect = node.getBoundingClientRect();
      const edge = 64;
      let delta = 0;
      if (state.y < rect.top + edge) delta = -Math.ceil(((rect.top + edge - state.y) / edge) * 18);
      else if (state.y > rect.bottom - edge)
        delta = Math.ceil(((state.y - (rect.bottom - edge)) / edge) * 18);
      if (delta) {
        node.scrollTop += Math.max(-18, Math.min(18, delta));
      }
      state.frame = requestAnimationFrame(step);
    };
    state.frame = requestAnimationFrame(step);
    dragScrollRef.current = state;
  };

  useEffect(() => {
    window.addEventListener("drop", stopDragScroll);
    window.addEventListener("dragend", stopDragScroll);
    return () => {
      window.removeEventListener("drop", stopDragScroll);
      window.removeEventListener("dragend", stopDragScroll);
      const active = dragScrollRef.current;
      if (active) cancelAnimationFrame(active.frame);
      dragScrollRef.current = null;
    };
  }, []);

  const notify = useCallback((message: string, isError = false) => {
    setToast({ message, error: isError });
  }, []);

  // Restore the default folder, or start in Pictures.
  useEffect(() => {
    let alive = true;
    (async () => {
      const saved = localStorage.getItem(DEFAULT_KEY);
      const start =
        saved ?? (await pictureDir().catch(() => homeDir().catch(() => null)));
      if (!alive || !start) return;
      setRoot(start);
      const initial: Nav = { stack: [start], position: 0 };
      setNav(initial);
      history.replaceState({ index: 0 }, "");
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    setMenu(null);
  }, [cwd]);

  useEffect(() => {
    if (!menu) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(null);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [menu]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const typing =
        document.activeElement instanceof HTMLInputElement ||
        document.activeElement instanceof HTMLTextAreaElement;
      if (event.key === "/" && !typing) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);

  // Each folder visit is its own history entry, so the toolbar buttons, mouse side
  // buttons, and Alt+Left/Right all move through the same stack. Entries carry only their
  // index; the stack stays in memory so a back step still knows the forward path.
  const navigate = useCallback(
    (path: string) => {
      if (nav.stack[nav.position] !== path) {
        const stack = [...nav.stack.slice(0, nav.position + 1), path];
        const next: Nav = { stack, position: stack.length - 1 };
        history.pushState({ index: next.position }, "");
        setNav(next);
        setEntries([]);
        setLoading(true);
      }
      setQuery("");
      setSelectedPaths([]);
      setViewerIndex(null);
      setCreating(false);
    },
    [nav],
  );

  const goBack = useCallback(() => {
    if (nav.position > 0) history.back();
  }, [nav.position]);

  const goForward = useCallback(() => {
    if (nav.position < nav.stack.length - 1) history.forward();
  }, [nav.position, nav.stack.length]);

  useEffect(() => {
    const onPop = (event: PopStateEvent) => {
      const index = (event.state as { index?: number } | null)?.index;
      if (typeof index !== "number") return;
      setNav((previous) =>
        index >= 0 && index < previous.stack.length ? { ...previous, position: index } : previous,
      );
      setEntries([]);
      setLoading(true);
      setSelectedPaths([]);
      setViewerIndex(null);
      setQuery("");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    if (!cwd) return;
    let alive = true;
    setLoading(true);
    listDir(cwd)
      .then((list) => {
        if (!alive) return;
        setEntries(list);
        setError(null);
      })
      .catch((reason) => {
        if (!alive) return;
        setEntries([]);
        setError(String(reason));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [cwd, reload]);

  // Opening a folder or starting a search starts at the top, not where the last list was scrolled.
  useEffect(() => {
    gridRef.current?.scrollTo({ top: 0 });
  }, [cwd, query]);

  // Deep paths overflow the crumb bar; keep the current folder in view.
  useEffect(() => {
    const node = crumbsRef.current;
    if (node) node.scrollLeft = node.scrollWidth;
  }, [cwd]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || !cwd) {
      setResults(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = setTimeout(() => {
      searchEntries(cwd, trimmed, excluded)
        .then((found) => {
          setResults(found);
          setSearching(false);
        })
        .catch((reason) => {
          setResults([]);
          setSearching(false);
          notify(String(reason), true);
        });
    }, 250);
    return () => clearTimeout(timer);
  }, [query, cwd, reload, notify, excluded]);

  const items = useMemo(() => {
    const source = query.trim() ? (results ?? []) : entries;
    // Images only; folders stay so the tree can still be navigated.
    const visible = source.filter(
      (entry) => (entry.isDir || isImage(entry)) && !excludedKeys.has(normalizePath(entry.path)),
    );
    return reversed ? visible.reverse() : visible;
  }, [query, results, entries, excludedKeys, reversed]);
  const images = items.filter(isImage);
  // When nothing is selected, the first card is the grid's single tab stop.
  const firstTabPath = selectedPaths.length === 0 ? items[0]?.path : null;
  const selectedEntries = useMemo(
    () => items.filter((entry) => selectedPaths.includes(entry.path)),
    [items, selectedPaths],
  );
  const searchingNow = query.trim().length > 0;
  const detailsEntry =
    selectedEntries.length === 1 ? selectedEntries[0] : null;

  // Labels shared by the current multi-selection, counted over images only.
  const selectedImages = selectedEntries.filter(isImage);
  const selectionLabels = new Map<string, number>();
  for (const entry of selectedImages) {
    for (const name of labelsOf(labels, entry.path)) {
      selectionLabels.set(name, (selectionLabels.get(name) ?? 0) + 1);
    }
  }
  const selectionLabelNames = [...selectionLabels.keys()].sort((a, b) => a.localeCompare(b));
  const selectionSuggestions = recentLabels
    .filter((name) => !selectionLabels.has(name))
    .slice(0, 4);

  useEffect(() => {
    setSelectedPaths((current) =>
      current.filter((path) => items.some((entry) => entry.path === path)),
    );
  }, [items]);

  const selectEntry = (entry: Entry, event: ReactMouseEvent) => {
    setDetailsOpen(true);
    if (event.shiftKey && lastClickedRef.current) {
      const from = items.findIndex((item) => item.path === lastClickedRef.current);
      const to = items.findIndex((item) => item.path === entry.path);
      if (from >= 0 && to >= 0) {
        const [start, end] = from < to ? [from, to] : [to, from];
        setSelectedPaths(items.slice(start, end + 1).map((item) => item.path));
        return;
      }
    }
    if (event.ctrlKey || event.metaKey) {
      setSelectedPaths((current) =>
        current.includes(entry.path)
          ? current.filter((path) => path !== entry.path)
          : [...current, entry.path],
      );
    } else {
      setSelectedPaths([entry.path]);
    }
    lastClickedRef.current = entry.path;
  };

  const refresh = () => {
    setReload((value) => value + 1);
    setVersion((value) => value + 1);
  };

  // The grid is responsive, so keys read the real column count instead of assuming one.
  const gridMetrics = () => {
    const cards = gridRef.current?.querySelectorAll<HTMLElement>(".card");
    if (!cards?.length) return { columns: 1, rows: 1 };
    const firstRowBreak = Array.from(cards).findIndex(
      (card) => card.offsetTop !== cards[0].offsetTop,
    );
    const columns = Math.max(1, firstRowBreak === -1 ? cards.length : firstRowBreak);
    const rowStep = cards[columns]
      ? cards[columns].offsetTop - cards[0].offsetTop
      : cards[0].offsetHeight;
    const viewport = gridRef.current?.clientHeight ?? 0;
    return { columns, rows: Math.max(1, Math.floor(viewport / Math.max(1, rowStep))) };
  };

  const moveSelection = (target: number) => {
    if (!items.length) return;
    const entry = items[Math.max(0, Math.min(items.length - 1, target))];
    setSelectedPaths([entry.path]);
    lastClickedRef.current = entry.path;
    const card = gridRef.current?.querySelectorAll<HTMLElement>(".card")[
      items.indexOf(entry)
    ];
    // Focus follows the selection so Enter opens the highlighted card.
    card?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: "nearest" });
  };

  const navigateGrid = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.target instanceof HTMLInputElement || !items.length) return;
    const selected = items.findIndex((entry) => selectedPaths.includes(entry.path));
    const { columns, rows } = gridMetrics();
    const page = columns * rows;
    let next: number | null = null;
    switch (event.key) {
      case "ArrowLeft": next = selected - 1; break;
      case "ArrowRight": next = selected + 1; break;
      case "ArrowUp": next = selected - columns; break;
      case "ArrowDown": next = selected + columns; break;
      case "PageUp": next = selected - page; break;
      case "PageDown": next = selected + page; break;
      case "Home": next = 0; break;
      case "End": next = items.length - 1; break;
      default: return;
    }
    event.preventDefault();
    moveSelection(selected < 0 ? 0 : next);
  };

  // Re-list the current folder when the window comes back into focus (files may have changed outside).
  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);

  const openEntry = (entry: Entry) => {
    if (entry.isDir) {
      navigate(entry.path);
    } else if (isImage(entry)) {
      const index = images.findIndex((image) => image.path === entry.path);
      if (index >= 0) setViewerIndex(index);
    } else {
      notify("No preview available for this file type");
    }
  };

  const editImage = (entry: Entry) => {
    if (!isEditable(entry)) {
      notify("This image format can't be edited", true);
      return;
    }
    setEditing(entry);
  };

  const chooseDefaultFolder = async () => {
    const picked = await open({
      directory: true,
      multiple: false,
      title: "Choose your default image folder",
      defaultPath: root ?? undefined,
    });
    if (typeof picked !== "string") return;
    localStorage.setItem(DEFAULT_KEY, picked);
    setRoot(picked);
    setVersion((value) => value + 1);
    navigate(picked);
    notify(`Default folder set to "${baseName(picked)}"`);
  };

  const startCreating = () => {
    setQuery("");
    setCreating(true);
    setFolderName("");
    setTimeout(() => folderInputRef.current?.focus(), 0);
  };

  const submitFolder = async () => {
    if (!cwd || !folderName.trim()) return;
    try {
      await createFolder(cwd, folderName);
      setCreating(false);
      setFolderName("");
      refresh();
      notify("Folder created");
    } catch (reason) {
      notify(String(reason), true);
    }
  };

  const moveMany = async (paths: string[], destination: string) => {
    const targets = paths.filter(
      (path) =>
        normalizePath(path) !== normalizePath(destination) &&
        normalizePath(parentPath(path)) !== normalizePath(destination),
    );
    if (!targets.length) return;

    // A file whose name is already used there gets an offer to keep both by appending
    // "-copy". Folders are left to the plain "already exists" error.
    const destinations = targets.map((path) => joinName(destination, baseName(path)));
    const [sources, taken] = await Promise.all([statPaths(targets), statPaths(destinations)]);
    const files = new Set(sources.map((entry) => normalizePath(entry.path)));
    const used = new Set(taken.map((entry) => normalizePath(entry.path)));
    const clashes = targets.filter(
      (path, index) =>
        files.has(normalizePath(path)) && used.has(normalizePath(destinations[index])),
    );

    const copies = new Map<string, string>();
    if (clashes.length) {
      const kept = await confirm(
        clashes.length === 1
          ? `A file named "${baseName(clashes[0])}" already exists in "${baseName(destination)}". Rename it to "${copyNames(baseName(clashes[0]), 1)[0]}"?`
          : `${clashes.length} files already exist in "${baseName(destination)}". Keep both by adding "-copy" to their names?`,
        { title: "Name already used", okLabel: "Keep both", cancelLabel: "Skip" },
      );
      if (kept) {
        const busy = new Set(
          (
            await statPaths(
              clashes.flatMap((path) =>
                copyNames(baseName(path)).map((name) => joinName(destination, name)),
              ),
            )
          ).map((entry) => normalizePath(entry.path)),
        );
        for (const path of clashes) {
          const name = copyNames(baseName(path)).find(
            (candidate) => !busy.has(normalizePath(joinName(destination, candidate))),
          );
          if (name) {
            copies.set(path, name);
            busy.add(normalizePath(joinName(destination, name)));
          }
        }
      }
    }
    const clashSet = new Set(clashes);
    const skipped = clashes.filter((path) => !copies.has(path)).length;

    let moved = 0;
    let error: string | null = null;
    const remapped: { from: string; to: string }[] = [];
    for (const path of targets) {
      if (clashSet.has(path) && !copies.has(path)) continue;
      try {
        remapped.push({ from: path, to: await moveEntry(path, destination, copies.get(path)) });
        moved += 1;
      } catch (reason) {
        error = String(reason);
      }
    }
    // The thumbnails themselves moved with the files; the old paths must not answer.
    forgetThumbs(remapped.map(({ from }) => from));
    // Pins follow the folders they point at, including pins nested inside a moved folder.
    setPinned((current) =>
      current.map((pin) => {
        const hit = remapped.find(({ from }) => isInside(pin, from));
        return hit ? hit.to + pin.slice(hit.from.length) : pin;
      }),
    );
    setLabels((current) => {
      const next: LabelMap = {};
      for (const [path, names] of Object.entries(current)) {
        const hit = remapped.find(({ from }) => isInside(path, from));
        next[hit ? hit.to + path.slice(hit.from.length) : path] = names;
      }
      return next;
    });
    setSelectedPaths([]);
    setDetailsOpen(true);
    refresh();
    if (error) notify(error, true);
    else if (!moved && skipped)
      notify(`Skipped ${skipped === 1 ? "the file" : `${skipped} files`} that already existed there`);
    else
      notify(
        `${moved === 1 ? `Moved "${baseName(targets[0])}"` : `Moved ${moved} items`} to "${baseName(destination)}"` +
          (skipped ? `, skipped ${skipped} already there` : ""),
      );
  };

  // Dropped paths arrive newline-separated so one drag can carry the whole selection.
  const moveFromPath = (from: string, destination: string) => {
    moveMany(from.split("\n").filter(Boolean), destination);
  };

  const pickDestination = async (paths: string[], label: string) => {
    const destination = await open({
      directory: true,
      multiple: false,
      title: `Move ${label} to…`,
      defaultPath: cwd ?? undefined,
    });
    if (typeof destination === "string") moveMany(paths, destination);
  };

  const removeMany = async (paths: string[], label: string) => {
    const approved = await confirm(`Delete ${label} permanently?`, {
      title: "Delete",
      kind: "warning",
      okLabel: "Delete",
      cancelLabel: "Cancel",
    });
    if (!approved) return;
    let deleted = 0;
    let error: string | null = null;
    const gone: string[] = [];
    for (const path of paths) {
      try {
        await deleteEntry(path);
        gone.push(path);
        deleted += 1;
      } catch (reason) {
        error = String(reason);
      }
    }
    forgetThumbs(gone);
    setPinned((current) => current.filter((pin) => !paths.some((path) => isInside(pin, path))));
    setLabels((current) =>
      Object.fromEntries(
        Object.entries(current).filter(
          ([path]) => !paths.some((deleted) => isInside(path, deleted)),
        ),
      ),
    );
    setSelectedPaths([]);
    refresh();
    if (error) notify(error, true);
    else notify(deleted === 1 ? `Deleted "${baseName(paths[0])}"` : `Deleted ${deleted} items`);
  };

  const reveal = (entry: Entry) => {
    revealItemInDir(entry.path).catch((reason) => notify(String(reason), true));
  };

  const renameItem = async (entry: Entry, name: string) => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === entry.name) return;
    try {
      const to = await renameEntry(entry.path, trimmed);
      forgetThumbs([entry.path]);
      const remap = (path: string) =>
        isInside(path, entry.path) ? to + path.slice(entry.path.length) : path;
      // Pins, labels, the default folder and the current location all follow the new name.
      setPinned((current) => current.map(remap));
      setLabels((current) =>
        Object.fromEntries(
          Object.entries(current).map(([path, names]) => [remap(path), names]),
        ),
      );
      if (root && isInside(root, entry.path)) {
        const nextRoot = remap(root);
        localStorage.setItem(DEFAULT_KEY, nextRoot);
        setRoot(nextRoot);
      }
      if (cwd && isInside(cwd, entry.path)) navigate(remap(cwd));
      setSelectedPaths([]);
      refresh();
      notify(`Renamed to "${trimmed}"`);
    } catch (reason) {
      notify(String(reason), true);
    }
  };

  const openCrumbMenu = async (
    crumb: { name: string; path: string },
    index: number,
    anchor: DOMRect,
  ) => {
    setMenu({
      path: crumb.path,
      title: index === 0 ? "Drives" : parentPath(crumb.path),
      drives: index === 0,
      left: Math.max(8, Math.min(anchor.left, window.innerWidth - 266)),
      top: Math.max(8, Math.min(anchor.bottom + 6, window.innerHeight - 332)),
    });
    setMenuItems(null);
    try {
      const items: MenuItem[] =
        index === 0
          ? (await listDrives()).map((drive) => ({
              name: drive.replace(/\\$/, ""),
              path: drive,
              drive: true,
            }))
          : (await listDir(parentPath(crumb.path)))
              .filter(
                (entry) => entry.isDir && !excludedKeys.has(normalizePath(entry.path)),
              )
              .map((entry) => ({ name: entry.name, path: entry.path }));
      setMenuItems(items);
    } catch (reason) {
      setMenuItems([]);
      notify(String(reason), true);
    }
  };

  const excludeFolder = (path: string) => {
    if (/^[A-Za-z]:[\\/]?$/.test(path) || path === "/") {
      notify("Choose a folder inside the drive, not the whole drive", true);
      return;
    }
    if (root && normalizePath(path) === normalizePath(root)) {
      notify("The default folder can't be excluded", true);
      return;
    }
    if (excludedKeys.has(normalizePath(path))) return;
    setExcluded((current) => [...current, path]);
    setPinned((current) => current.filter((pin) => !isInside(pin, path)));
    setSelectedPaths([]);
    refresh();
    if (cwd && isInside(cwd, path)) {
      navigate(root && !isInside(root, path) ? root : parentPath(path));
    }
    notify(`Excluded "${baseName(path)}" from the library`);
  };

  const includeFolder = (path: string) => {
    setExcluded((current) =>
      current.filter((entry) => normalizePath(entry) !== normalizePath(path)),
    );
    refresh();
    notify(`Included "${baseName(path)}" again`);
  };

  const togglePin = (path: string) => {
    if (pinnedKeys.has(normalizePath(path))) {
      setPinned((current) =>
        current.filter((entry) => normalizePath(entry) !== normalizePath(path)),
      );
      notify(`Unpinned "${baseName(path)}" from the library`);
      return;
    }
    if (root && normalizePath(path) === normalizePath(root)) {
      notify("The default folder is already in the library", true);
      return;
    }
    setPinned((current) => [...current, path]);
    notify(`Pinned "${baseName(path)}" to the library`);
  };

  const addExclusion = async () => {
    const picked = await open({
      directory: true,
      multiple: false,
      title: "Choose a folder to exclude",
      defaultPath: cwd ?? undefined,
    });
    if (typeof picked === "string") excludeFolder(picked);
  };

  const crumbs = cwd ? breadcrumbs(cwd) : [];

  // A single stable object handed to every card, so memoized cards never re-render
  // just because a handler was rebuilt, and still call the latest one.
  const cardActions = useRef<CardActions>({} as CardActions);
  cardActions.current = {
    select: selectEntry,
    open: openEntry,
    drop: moveFromPath,
    exclude: excludeFolder,
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <Logo />
          </span>
          <span>imanager</span>
        </div>

        <div className="search">
          <Icon name="search" width={16} height={16} />
          <input
            ref={searchRef}
            value={query}
            placeholder="Search this folder…"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setQuery("");
                event.currentTarget.blur();
              }
            }}
          />
          {query ? (
            <button className="search-clear" onClick={() => setQuery("")} aria-label="Clear search">
              <Icon name="x" width={14} height={14} />
            </button>
          ) : (
            <kbd>/</kbd>
          )}
        </div>

        <div className="top-actions">
          <button className="btn btn-labels" onClick={() => setLabelsOpen(true)}>
            <Icon name="tag" width={16} height={16} /> Labels
          </button>
          <button className="btn btn-newfolder" onClick={startCreating} disabled={!cwd}>
            <Icon name="folderPlus" width={16} height={16} /> New folder
          </button>
          <button className="btn primary" onClick={chooseDefaultFolder}>
            <Icon name="star" width={16} height={16} /> Default folder
          </button>
        </div>
      </header>

      <div className="body">
        <aside
          className="sidebar"
          onDragOverCapture={(event) => {
            const tree = (event.target as Element).closest(".tree");
            if (tree instanceof HTMLElement) startDragScroll(tree, event.clientY);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) stopDragScroll();
          }}
        >
          <div className="sidebar-head">
            <span>Library</span>
            <div className="sidebar-tools">
              <button
                className="icon-btn icon-ban"
                onClick={() => setManagingExclusions(true)}
                title={`Manage excluded folders (${excluded.length})`}
                aria-label="Manage excluded folders"
              >
                <Icon name="ban" width={16} height={16} />
              </button>
              <button
                className="icon-btn icon-folder"
                onClick={chooseDefaultFolder}
                title="Change default folder"
                aria-label="Change default folder"
              >
                <Icon name="folder" width={16} height={16} />
              </button>
            </div>
          </div>
          {root ? (
            <Tree
              roots={[
                root,
                ...pinned.filter(
                  (path) => normalizePath(path) !== normalizePath(root),
                ),
              ]}
              cwd={cwd ?? root}
              version={version}
              excluded={excludedKeys}
              pinned={pinnedKeys}
              onNavigate={navigate}
              onMove={moveFromPath}
              onExclude={excludeFolder}
              onUnpin={togglePin}
            />
          ) : (
            <p className="sidebar-empty">No default folder yet.</p>
          )}
          <div className="sidebar-foot">
            <span>
              {cwd &&
                `${
                  entries.filter(
                    (entry) =>
                      (entry.isDir || isImage(entry)) &&
                      !excludedKeys.has(normalizePath(entry.path)),
                  ).length
                } items`}
            </span>
            {cwd && <span className="path" title={cwd}>{cwd}</span>}
          </div>
        </aside>

        <main
          className="main"
          onDragOverCapture={(event) => {
            if (!gridRef.current || !event.dataTransfer.types.includes("text/plain")) return;
            startDragScroll(gridRef.current, event.clientY);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) stopDragScroll();
          }}
        >
          <div className="toolbar">
            <div className="nav-buttons">
              <button
                className="icon-btn"
                onClick={goBack}
                disabled={nav.position <= 0}
                title="Back"
                aria-label="Back"
              >
                <Icon name="chevronLeft" width={18} height={18} />
              </button>
              <button
                className="icon-btn"
                onClick={goForward}
                disabled={nav.position >= nav.stack.length - 1}
                title="Forward"
                aria-label="Forward"
              >
                <Icon name="chevronRight" width={18} height={18} />
              </button>
              <button
                className="icon-btn"
                onClick={() => cwd && navigate(parentPath(cwd))}
                disabled={!cwd || breadcrumbs(cwd).length <= 1}
                title="Up one folder"
                aria-label="Up one folder"
              >
                <Icon name="arrowUp" width={18} height={18} />
              </button>
              <span className="nav-sep" aria-hidden="true" />
              <button
                className={`icon-btn${reversed ? " active" : ""}`}
                onClick={() => setReversed((value) => !value)}
                title={reversed ? "Reverse order (on) — click for default order" : "Reverse order"}
                aria-label="Reverse order"
                aria-pressed={reversed}
              >
                <Icon name="sortDesc" width={18} height={18} />
              </button>
              <button
                className="icon-btn"
                onClick={refresh}
                disabled={!cwd}
                title="Refresh"
                aria-label="Refresh"
              >
                <Icon name="refresh" width={18} height={18} />
              </button>
            </div>

            <nav className="crumbs" ref={crumbsRef}>
              {crumbs.map((crumb, index) => (
                <span className="crumb-wrap" key={crumb.path}>
                  {index > 0 && <Icon name="chevronRight" width={12} height={12} />}
                  <button
                    className={`crumb${index === crumbs.length - 1 ? " current" : ""}`}
                    onClick={(event) =>
                      openCrumbMenu(crumb, index, event.currentTarget.getBoundingClientRect())
                    }
                    aria-haspopup="menu"
                    aria-expanded={menu?.path === crumb.path}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => {
                      event.preventDefault();
                      const from = event.dataTransfer.getData("text/plain");
                      if (from) moveFromPath(from, crumb.path);
                    }}
                    title={`Show folders in ${parentPath(crumb.path)}`}
                  >
                    {crumb.name}
                  </button>
                </span>
              ))}
            </nav>

            <span className="count">
              {searchingNow
                ? searching
                  ? "Searching…"
                  : `${items.length} found`
                : `${items.length} items`}
            </span>
          </div>

          <div className="content">
            <section
              ref={gridRef}
              className={`grid-wrap${gridOver ? " drop" : ""}`}
              onKeyDown={navigateGrid}
              onDragOverCapture={(event) => {
                if (!cwd || !event.dataTransfer.types.includes("text/plain")) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setGridOver(true);
                if (gridRef.current) startDragScroll(gridRef.current, event.clientY);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setGridOver(false);
                  stopDragScroll();
                }
              }}
              onDrop={(event) => {
                event.preventDefault();
                setGridOver(false);
                stopDragScroll();
                const from = event.dataTransfer.getData("text/plain");
                if (cwd && from) moveFromPath(from, cwd);
              }}
              onDragEnd={() => {
                setGridOver(false);
                stopDragScroll();
              }}
            >
              {searchingNow && searching ? (
                <div className="empty">
                  <span className="spinner" />
                  <p>Searching…</p>
                </div>
              ) : loading && !searchingNow && items.length === 0 ? (
                <div className="empty">
                  <span className="spinner" />
                  <p>Loading folder…</p>
                </div>
              ) : !cwd ? (
                <div className="empty">
                  <Icon name="folder" width={38} height={38} />
                  <h3>No folder open</h3>
                  <p className="muted">Choose a folder to start browsing your images.</p>
                  <button className="btn primary" onClick={chooseDefaultFolder}>
                    <Icon name="star" width={15} height={15} /> Choose folder
                  </button>
                </div>
              ) : error ? (
                <div className="empty">
                  <Icon name="folder" width={40} height={40} />
                  <h3>Can't open this folder</h3>
                  <p className="muted">{error}</p>
                  <button className="btn primary" onClick={chooseDefaultFolder}>
                    Choose another folder
                  </button>
                </div>
              ) : items.length === 0 && !creating ? (
                <div className="empty">
                  <Icon name={searchingNow ? "search" : "image"} width={38} height={38} />
                  <h3>{searchingNow ? `No matches for "${query.trim()}"` : "No images here"}</h3>
                  <p className="muted">
                    {searchingNow
                      ? "Try a different name."
                      : "This folder has no supported image files. Drop some here, or create a folder to get started."}
                  </p>
                  {!searchingNow && (
                    <button className="btn" onClick={startCreating}>
                      <Icon name="folderPlus" width={15} height={15} /> New folder
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid">
                  {creating && (
                    <div className="new-folder">
                      <Icon name="folderPlus" width={30} height={30} />
                      <input
                        ref={folderInputRef}
                        value={folderName}
                        placeholder="Folder name"
                        onChange={(event) => setFolderName(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") submitFolder();
                          if (event.key === "Escape") setCreating(false);
                        }}
                      />
                      <div className="new-folder-actions">
                        <button className="btn primary small" onClick={submitFolder}>
                          Create
                        </button>
                        <button className="btn small" onClick={() => setCreating(false)}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                  {items.map((entry) => (
                    <EntryCard
                      key={entry.path}
                      entry={entry}
                      selected={selectedPaths.includes(entry.path)}
                      tabbable={
                        selectedPaths.includes(entry.path) || entry.path === firstTabPath
                      }
                      dragValue={
                        selectedPaths.includes(entry.path) && selectedPaths.length > 1
                          ? selectedPaths.join("\n")
                          : entry.path
                      }
                      cwd={cwd ?? ""}
                      searching={searchingNow}
                      actions={cardActions}
                    />
                  ))}
                </div>
              )}
            </section>

            {selectedEntries.length > 1 ? (
              <aside className="details">
                <header className="details-head">
                  <h2>Selection</h2>
                  <button
                    className="icon-btn"
                    onClick={() => setSelectedPaths([])}
                    aria-label="Clear selection"
                  >
                    <Icon name="x" width={16} height={16} />
                  </button>
                </header>
                <div className="details-name">{selectedEntries.length} items selected</div>
                <p className="details-sub">
                  {formatBytes(selectedEntries.reduce((sum, entry) => sum + entry.size, 0))} total
                </p>
                {selectedImages.length > 0 && (
                  <div className="details-labels">
                    <span className="details-labels-head">Labels</span>
                    {selectionLabelNames.length > 0 && (
                      <div className="label-chips">
                        {selectionLabelNames.map((name) => {
                          const count = selectionLabels.get(name) ?? 0;
                          const partial = count < selectedImages.length;
                          const paths = selectedImages.map((entry) => entry.path);
                          return (
                            <span
                              className={`label-chip${partial ? " partial" : ""}`}
                              key={name}
                              style={labelChipStyle(name)}
                            >
                              <span className="label-name">{name}</span>
                              {partial && (
                                <>
                                  <span className="label-count">
                                    {count}/{selectedImages.length}
                                  </span>
                                  <button
                                    title={`Apply "${name}" to all selected images`}
                                    aria-label={`Apply label ${name} to all selected images`}
                                    onClick={() => addLabels(paths, name)}
                                  >
                                    <Icon name="plus" width={10} height={10} />
                                  </button>
                                </>
                              )}
                              <button
                                title={`Remove "${name}" from selected images`}
                                aria-label={`Remove label ${name}`}
                                onClick={() => removeLabels(paths, name)}
                              >
                                <Icon name="x" width={10} height={10} />
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    )}
                    <input
                      className="label-input"
                      value={selectionLabelDraft}
                      placeholder="Add label to selection…"
                      onChange={(event) => setSelectionLabelDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter") return;
                        addLabels(
                          selectedImages.map((entry) => entry.path),
                          selectionLabelDraft,
                        );
                        setSelectionLabelDraft("");
                      }}
                    />
                    {selectionSuggestions.length > 0 && (
                      <div className="label-chips">
                        {selectionSuggestions.map((label) => (
                          <button
                            key={label}
                            className="label-chip label-suggest"
                            title={`Add "${label}" to selection`}
                            onClick={() =>
                              addLabels(
                                selectedImages.map((entry) => entry.path),
                                label,
                              )
                            }
                          >
                            <Icon name="plus" width={9} height={9} style={{ color: labelDotColor(label) }} />
                            <span>{label}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <div className="details-actions">
                  <button
                    className="btn"
                    onClick={() => pickDestination(selectedPaths, `${selectedEntries.length} items`)}
                  >
                    <Icon name="move" width={15} height={15} /> Move…
                  </button>
                  <button
                    className="btn danger"
                    onClick={() =>
                      removeMany(selectedPaths, `${selectedEntries.length} selected items`)
                    }
                  >
                    <Icon name="trash" width={15} height={15} /> Delete
                  </button>
                </div>
              </aside>
            ) : detailsEntry ? (
              <Details
                key={detailsEntry.path}
                entry={detailsEntry}
                labels={labelsOf(labels, detailsEntry.path)}
                recentLabels={recentLabels}
                pinned={pinnedKeys.has(normalizePath(detailsEntry.path))}
                onAddLabel={(name) => addLabels([detailsEntry.path], name)}
                onRemoveLabel={(name) => removeLabels([detailsEntry.path], name)}
                onTogglePin={() => togglePin(detailsEntry.path)}
                onClose={() => {
                  setSelectedPaths([]);
                  setDetailsOpen(false);
                }}
                onOpen={() => openEntry(detailsEntry)}
                onEdit={() => editImage(detailsEntry)}
                onMove={() => pickDestination([detailsEntry.path], `"${detailsEntry.name}"`)}
                onRename={(name) => renameItem(detailsEntry, name)}
                onDelete={() => removeMany([detailsEntry.path], `"${detailsEntry.name}"`)}
                onReveal={() => reveal(detailsEntry)}
                onExclude={() => excludeFolder(detailsEntry.path)}
              />
            ) : detailsOpen ? (
              <aside className="details">
                <header className="details-head">
                  <h2>Details</h2>
                  <button
                    className="icon-btn"
                    onClick={() => setDetailsOpen(false)}
                    aria-label="Close details"
                  >
                    <Icon name="x" width={16} height={16} />
                  </button>
                </header>
                <div className="details-preview empty">
                  <Icon name="image" width={34} height={34} />
                </div>
                <div className="details-empty">No files selected</div>
              </aside>
            ) : null}
          </div>
        </main>
      </div>

      {menu && (
        <>
          <div className="menu-backdrop" onClick={() => setMenu(null)} />
          <div
            className="crumb-menu"
            style={{ left: menu.left, top: menu.top }}
            role="menu"
            aria-label={menu.drives ? "Drives" : `Folders in ${menu.title}`}
          >
            <div className="crumb-menu-head" title={menu.title}>
              {menu.drives ? "Drives" : menu.title}
            </div>
            {menuItems === null ? (
              <div className="crumb-menu-empty">Loading…</div>
            ) : menuItems.length === 0 ? (
              <div className="crumb-menu-empty">No folders found</div>
            ) : (
              menuItems.map((item) => (
                <button
                  key={item.path}
                  className={`crumb-menu-item${item.path === menu.path ? " active" : ""}`}
                  role="menuitem"
                  title={item.path}
                  onClick={() => {
                    setMenu(null);
                    navigate(item.path);
                  }}
                >
                  <Icon name={item.drive ? "drive" : "folder"} width={15} height={15} />
                  <span>{item.name}</span>
                  {item.path === menu.path && <Icon name="check" width={14} height={14} />}
                </button>
              ))
            )}
          </div>
        </>
      )}

      {managingExclusions && (
        <div className="modal-backdrop" onClick={() => setManagingExclusions(false)}>
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label="Excluded folders"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="modal-head">
              <h2>Excluded folders</h2>
              <button
                className="icon-btn"
                onClick={() => setManagingExclusions(false)}
                aria-label="Close"
              >
                <Icon name="x" width={16} height={16} />
              </button>
            </header>
            <p className="modal-note">
              Excluded folders stay hidden from the grid, the sidebar tree, and search.
            </p>
            {excluded.length === 0 ? (
              <p className="modal-empty">No folders excluded yet.</p>
            ) : (
              <div className="exclusion-list">
                {excluded.map((path) => (
                  <div className="exclusion" key={path}>
                    <Icon name="ban" width={15} height={15} />
                    <div className="exclusion-text">
                      <span>{baseName(path)}</span>
                      <span className="exclusion-path" title={path}>
                        {path}
                      </span>
                    </div>
                    <button className="btn small" onClick={() => includeFolder(path)}>
                      Include
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="modal-actions">
              <button className="btn primary" onClick={addExclusion}>
                <Icon name="plus" width={15} height={15} /> Add folder…
              </button>
            </div>
          </div>
        </div>
      )}

      {viewerIndex !== null && images[viewerIndex] && (
        <Lightbox
          images={images}
          index={viewerIndex}
          onIndex={setViewerIndex}
          onClose={() => setViewerIndex(null)}
        />
      )}

      {editing && (
        <Editor
          key={editing.path}
          entry={editing}
          onClose={() => setEditing(null)}
          onSaved={(path) => {
            setEditing(null);
            refresh();
            notify(`Saved "${baseName(path)}"`);
          }}
        />
      )}

      {labelsOpen && (
        <Labels
          labels={labels}
          onOpen={(images, index) => setLabelViewer({ images, index })}
          onClose={() => {
            setLabelsOpen(false);
            setLabelViewer(null);
          }}
        />
      )}

      {labelViewer && labelViewer.images[labelViewer.index] && (
        <Lightbox
          images={labelViewer.images}
          index={labelViewer.index}
          onIndex={(index) => setLabelViewer((current) => current && { ...current, index })}
          onClose={() => setLabelViewer(null)}
        />
      )}

      {toast && <div className={`toast${toast.error ? " error" : ""}`}>{toast.message}</div>}
    </div>
  );
}
