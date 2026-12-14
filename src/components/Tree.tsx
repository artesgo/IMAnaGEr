import { useEffect, useState } from "react";
import { baseName, listDir, normalizePath, type Entry } from "../fs";
import { Icon } from "./Icon";

type Props = {
  path: string;
  depth?: number;
  cwd: string;
  version: number;
  excluded: Set<string>;
  pinned: Set<string>;
  onNavigate: (path: string) => void;
  onMove: (from: string, toDir: string) => void;
  onExclude: (path: string) => void;
  onUnpin: (path: string) => void;
};

export function FolderNode({
  path,
  depth = 0,
  cwd,
  version,
  excluded,
  pinned,
  onNavigate,
  onMove,
  onExclude,
  onUnpin,
}: Props) {
  const [expanded, setExpanded] = useState(depth === 0);
  const [children, setChildren] = useState<Entry[] | null>(null);
  const [over, setOver] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    let alive = true;
    listDir(path)
      .then(
        (entries) =>
          alive &&
          setChildren(
            entries.filter(
              (entry) => entry.isDir && !excluded.has(normalizePath(entry.path)),
            ),
          ),
      )
      .catch(() => alive && setChildren([]));
    return () => {
      alive = false;
    };
  }, [path, expanded, version, excluded]);

  const active = cwd === path;

  return (
    <div className="tree-node">
      <div
        className={`tree-row${active ? " active" : ""}${over ? " over" : ""}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        draggable
        tabIndex={0}
        role="treeitem"
        aria-selected={active}
        aria-expanded={expanded}
        onDragStart={(event) => {
          event.dataTransfer.setData("text/plain", path);
          event.dataTransfer.effectAllowed = "move";
        }}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOver(false);
          const from = event.dataTransfer.getData("text/plain");
          if (from) onMove(from, path);
        }}
        onClick={() => {
          onNavigate(path);
          setExpanded(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onNavigate(path);
            setExpanded(true);
          }
        }}
        title={path}
      >
        <button
          className={`tree-chevron${expanded ? " open" : ""}`}
          onClick={(event) => {
            event.stopPropagation();
            setExpanded(!expanded);
          }}
          aria-label={expanded ? "Collapse folder" : "Expand folder"}
        >
          <Icon name="chevronRight" width={13} height={13} />
        </button>
        <Icon name="folder" width={15} height={15} className="tree-icon" />
        <span className="tree-label">{baseName(path)}</span>
        {depth > 0 && (
          <button
            className="tree-exclude"
            title={`Exclude "${baseName(path)}" from the library`}
            aria-label={`Exclude ${baseName(path)}`}
            draggable={false}
            onDragStart={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation();
              onExclude(path);
            }}
          >
            <Icon name="x" width={11} height={11} />
          </button>
        )}
        {pinned.has(normalizePath(path)) && (
          <button
            className="tree-exclude tree-pin"
            title={`Unpin "${baseName(path)}" from the library`}
            aria-label={`Unpin ${baseName(path)}`}
            draggable={false}
            onDragStart={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation();
              onUnpin(path);
            }}
          >
            <Icon name="pin" width={11} height={11} />
          </button>
        )}
      </div>
      {expanded && children && children.length > 0 && (
        <div className="tree-children" role="group">
          {children.map((child) => (
            <FolderNode
              key={child.path}
              path={child.path}
              depth={depth + 1}
              cwd={cwd}
              version={version}
              excluded={excluded}
              pinned={pinned}
              onNavigate={onNavigate}
              onMove={onMove}
              onExclude={onExclude}
              onUnpin={onUnpin}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function Tree({
  roots,
  cwd,
  version,
  excluded,
  pinned,
  onNavigate,
  onMove,
  onExclude,
  onUnpin,
}: {
  roots: string[];
  cwd: string;
  version: number;
  excluded: Set<string>;
  pinned: Set<string>;
  onNavigate: (path: string) => void;
  onMove: (from: string, toDir: string) => void;
  onExclude: (path: string) => void;
  onUnpin: (path: string) => void;
}) {
  return (
    <div className="tree" role="tree" aria-label="Folders">
      {roots.map((path, index) => (
        <FolderNode
          // A pin may repeat a root path elsewhere in the tree, so index keeps keys unique.
          key={`${index}:${path}`}
          path={path}
          cwd={cwd}
          version={version}
          excluded={excluded}
          pinned={pinned}
          onNavigate={onNavigate}
          onMove={onMove}
          onExclude={onExclude}
          onUnpin={onUnpin}
        />
      ))}
    </div>
  );
}
