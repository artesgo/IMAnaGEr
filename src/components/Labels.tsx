import { useEffect, useState } from "react";
import { baseName, parentPath, statPaths, type Entry } from "../fs";
import { useThumb } from "../thumbs";
import { matchesLabels, labelDotColor, type LabelMap } from "../labels";
import { Icon } from "./Icon";

type Props = {
  labels: LabelMap;
  onOpen: (images: Entry[], index: number) => void;
  onClose: () => void;
};

// Same small previews as the main grid, so the label results don't decode originals.
function Thumb({ path }: { path: string }) {
  const src = useThumb(path, true);
  if (!src) return null;
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onLoad={(event) => event.currentTarget.classList.add("is-loaded")}
      onError={(event) => event.currentTarget.remove()}
    />
  );
}

export function Labels({ labels, onOpen, onClose }: Props) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [selected, setSelected] = useState<string[]>([]);

  // Stat every labelled path once, so toggling labels filters in memory.
  useEffect(() => {
    let alive = true;
    statPaths(Object.keys(labels))
      .then((found) => {
        if (!alive) return;
        found.sort((a, b) => a.name.localeCompare(b.name));
        setEntries(found);
      })
      .catch(() => alive && setEntries([]));
    return () => {
      alive = false;
    };
  }, [labels]);

  const found = entries ?? [];
  const counts = new Map<string, number>();
  for (const entry of found) {
    for (const name of labels[entry.path] ?? []) {
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  const names = [...counts.keys()].sort((a, b) => a.localeCompare(b));
  // Drop selections whose label no longer exists on any image.
  const active = selected.filter((name) => counts.has(name));
  const results = found.filter((entry) => matchesLabels(labels[entry.path] ?? [], active));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal labels-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Labels"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="modal-head">
          <h2>Labels</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close labels">
            <Icon name="x" width={16} height={16} />
          </button>
        </header>

        <div className="labels-body">
          <aside className="labels-side">
            <div className="labels-side-head">
              <span>Filter by label</span>
              {active.length > 0 && (
                <button className="labels-clear" onClick={() => setSelected([])}>
                  Clear
                </button>
              )}
            </div>
            {names.length === 0 ? (
              <p className="modal-empty">
                No labels yet. Select an image and add labels in the Details panel.
              </p>
            ) : (
              <div className="labels-list">
                {names.map((name) => {
                  const on = active.includes(name);
                  return (
                    <button
                      key={name}
                      className={`labels-item${on ? " active" : ""}`}
                      aria-pressed={on}
                      style={on ? { borderColor: labelDotColor(name) } : undefined}
                      onClick={() =>
                        setSelected((current) =>
                          current.includes(name)
                            ? current.filter((label) => label !== name)
                            : [...current, name],
                        )
                      }
                    >
                      <span
                        className="label-dot"
                        style={{ background: labelDotColor(name) }}
                        aria-hidden="true"
                      />
                      <span className="labels-name">{name}</span>
                      <span className="count">{counts.get(name)}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </aside>

          <section className="labels-results">
            {entries === null ? (
              <p className="modal-empty">Loading…</p>
            ) : results.length === 0 ? (
              <p className="modal-empty">
                {names.length === 0
                  ? "Nothing labelled yet."
                  : active.length > 1
                    ? "No images carry all of the selected labels."
                    : "No images match."}
              </p>
            ) : (
              <div className="grid">
                {results.map((entry, index) => (
                  <div
                    key={entry.path}
                    className="card"
                    role="button"
                    tabIndex={0}
                    title={entry.path}
                    onClick={() => onOpen(results, index)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onOpen(results, index);
                      }
                    }}
                  >
                    <div className="thumb photo">
                      <Thumb path={entry.path} />
                    </div>
                    <div className="card-text">
                      <span className="card-name">{entry.name}</span>
                      <span className="card-sub">{baseName(parentPath(entry.path))}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
