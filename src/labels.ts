import type { CSSProperties } from "react";

export type LabelMap = Record<string, string[]>;

// Curated hues that sit calmly on the dark UI; the hash keeps a tag's colour stable
// everywhere it appears without needing to store it.
const LABEL_HUES = [18, 45, 70, 105, 150, 185, 215, 250, 285, 320, 345];

const hueOf = (name: string) => {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return LABEL_HUES[hash % LABEL_HUES.length];
};

// shortcut: tuned for the dark theme only; retune the ramp if a light theme ships.
export const labelChipStyle = (name: string): CSSProperties => {
  const hue = hueOf(name);
  return {
    background: `oklch(0.30 0.055 ${hue})`,
    borderColor: `oklch(0.45 0.09 ${hue})`,
    color: `oklch(0.92 0.05 ${hue})`,
  };
};

export const labelDotColor = (name: string) => `oklch(0.78 0.16 ${hueOf(name)})`;

const tidy = (name: string) => name.trim().replace(/\s+/g, " ");

// Resolves what a typed name becomes: an existing label's casing, or the tidied new name.
export function resolveLabel(map: LabelMap, raw: string): string | null {
  const name = tidy(raw);
  if (!name) return null;
  return allLabels(map).find((known) => known.toLowerCase() === name.toLowerCase()) ?? name;
}

export const labelsOf = (map: LabelMap, path: string) => map[path] ?? [];

export const allLabels = (map: LabelMap) =>
  [...new Set(Object.values(map).flat())].sort((a, b) => a.localeCompare(b));

export function withLabel(map: LabelMap, path: string, raw: string): LabelMap {
  // Reuse the casing of a label that already exists, so "cat" and "Cat" never split.
  const label = resolveLabel(map, raw);
  if (!label) return map;
  const current = labelsOf(map, path);
  if (current.includes(label)) return map;
  return { ...map, [path]: [...current, label].sort((a, b) => a.localeCompare(b)) };
}

export function withoutLabel(map: LabelMap, path: string, name: string): LabelMap {
  const current = map[path];
  if (!current || !current.includes(name)) return map;
  const next = current.filter((label) => label !== name);
  const copy = { ...map };
  if (next.length) copy[path] = next;
  else delete copy[path];
  return copy;
}

// Every required label must be present, so more labels mean narrower results.
export const matchesLabels = (labels: string[], required: string[]) =>
  required.every((name) => labels.includes(name));
