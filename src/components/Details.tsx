import { useState } from "react";
import {
  extension,
  formatBytes,
  formatDate,
  imageSrc,
  isEditable,
  isImage,
  parentPath,
  type Entry,
} from "../fs";
import { labelChipStyle, labelDotColor } from "../labels";
import { Icon } from "./Icon";

type Props = {
  entry: Entry;
  labels: string[];
  recentLabels: string[];
  pinned: boolean;
  onAddLabel: (name: string) => void;
  onRemoveLabel: (name: string) => void;
  onTogglePin: () => void;
  onClose: () => void;
  onOpen: () => void;
  onEdit: () => void;
  onMove: () => void;
  onRename: (name: string) => void;
  onDelete: () => void;
  onReveal: () => void;
  onExclude: () => void;
};

export function Details({
  entry,
  labels,
  recentLabels,
  pinned,
  onAddLabel,
  onRemoveLabel,
  onTogglePin,
  onClose,
  onOpen,
  onEdit,
  onMove,
  onRename,
  onDelete,
  onReveal,
  onExclude,
}: Props) {
  const [dimensions, setDimensions] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(entry.name);
  // Recent labels already on this image would do nothing, so leave them out.
  const suggestions = recentLabels.filter((label) => !labels.includes(label)).slice(0, 4);

  return (
    <aside className="details">
      <header className="details-head">
        <h2>Details</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Close details">
          <Icon name="x" width={16} height={16} />
        </button>
      </header>

      <div className={`details-preview${entry.isDir ? " folder" : ""}`}>
        {isImage(entry) ? (
          <>
            <Icon name="image" className="preview-placeholder" width={34} height={34} />
            <img
              src={imageSrc(entry.path)}
              alt={entry.name}
              onLoad={(event) =>
                setDimensions(
                  `${event.currentTarget.naturalWidth} × ${event.currentTarget.naturalHeight}`,
                )
              }
              onError={(event) => event.currentTarget.remove()}
            />
          </>
        ) : (
          <Icon name={entry.isDir ? "folder" : "file"} width={40} height={40} />
        )}
      </div>

      {renaming ? (
        <input
          className="label-input"
          autoFocus
          value={nameDraft}
          aria-label="New folder name"
          onChange={(event) => setNameDraft(event.target.value)}
          onFocus={(event) => event.currentTarget.select()}
          onBlur={() => setRenaming(false)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              onRename(nameDraft);
              setRenaming(false);
            } else if (event.key === "Escape") {
              setRenaming(false);
            }
          }}
        />
      ) : (
        <div className="details-name">{entry.name}</div>
      )}
      {dimensions && <div className="details-sub">{dimensions} px</div>}

      <dl className="details-list">
        <div>
          <dt>Type</dt>
          <dd>
            {entry.isDir ? "Folder" : extension(entry.name).toUpperCase() || "File"}
          </dd>
        </div>
        {!entry.isDir && (
          <div>
            <dt>Size</dt>
            <dd>{formatBytes(entry.size)}</dd>
          </div>
        )}
        <div>
          <dt>Modified</dt>
          <dd>{formatDate(entry.modified)}</dd>
        </div>
        <div>
          <dt>Created</dt>
          <dd>{formatDate(entry.created)}</dd>
        </div>
        <div className="wide">
          <dt>Location</dt>
          <dd title={parentPath(entry.path)}>{parentPath(entry.path)}</dd>
        </div>
      </dl>

      {!entry.isDir && (
        <div className="details-labels">
          <span className="details-labels-head">Labels</span>
          {labels.length > 0 && (
            <div className="label-chips">
              {labels.map((label) => (
                <span className="label-chip" key={label} style={labelChipStyle(label)}>
                  {label}
                  <button
                    onClick={() => onRemoveLabel(label)}
                    aria-label={`Remove label ${label}`}
                  >
                    <Icon name="x" width={10} height={10} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <input
            className="label-input"
            value={draft}
            placeholder="Add label…"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              onAddLabel(draft);
              setDraft("");
            }}
          />
          {suggestions.length > 0 && (
            <div className="label-chips">
              {suggestions.map((label) => (
                <button
                  key={label}
                  className="label-chip label-suggest"
                  title={`Add "${label}"`}
                  onClick={() => onAddLabel(label)}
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
        {(entry.isDir || isImage(entry)) && (
          <button className="btn primary" onClick={onOpen}>
            {entry.isDir ? "Open folder" : "View image"}
          </button>
        )}
        {isImage(entry) && (
          <button
            className="btn"
            onClick={onEdit}
            aria-disabled={!isEditable(entry)}
            title={
              isEditable(entry)
                ? "Resize or crop into a new image"
                : "This format can't be edited"
            }
          >
            <Icon name="edit" width={15} height={15} /> Edit image…
          </button>
        )}
        <div className="button-row">
          <button className="btn" onClick={onMove}>
            <Icon name="move" width={15} height={15} /> Move…
          </button>
          <button className="btn" onClick={onReveal}>
            <Icon name="reveal" width={15} height={15} /> Show in folder
          </button>
        </div>
        {entry.isDir && (
          <button
            className="btn"
            onClick={() => {
              setNameDraft(entry.name);
              setRenaming(true);
            }}
          >
            <Icon name="edit" width={15} height={15} /> Rename folder
          </button>
        )}
        {entry.isDir && (
          <button className="btn" onClick={onTogglePin}>
            <Icon name="pin" width={15} height={15} />{" "}
            {pinned ? "Unpin from library" : "Pin to library"}
          </button>
        )}
        {entry.isDir && (
          <button className="btn" onClick={onExclude}>
            <Icon name="ban" width={15} height={15} /> Exclude folder
          </button>
        )}
        <button className="btn danger" onClick={onDelete}>
          <Icon name="trash" width={15} height={15} /> Delete
        </button>
      </div>
    </aside>
  );
}
