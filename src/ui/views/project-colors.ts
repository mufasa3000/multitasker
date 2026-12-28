/**
 * Cool hues only: distinguishable from each other and never mistaken for the red, amber and grey
 * of the priorities.
 */
const HUES = [212, 172, 262, 192, 312, 140, 236, 286, 96, 336] as const;

/** A stable hue for a project, derived from its ID (FNV-1a), so its colour never changes. */
export function projectHue(projectId: string): number {
  let hash = 2166136261;
  for (const char of projectId) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return HUES[(hash >>> 0) % HUES.length] ?? HUES[0];
}

/** Inline style setting `--hue`, which the stylesheet turns into the project's colours. */
export const hueStyle = (projectId: string): string => `--hue:${String(projectHue(projectId))}`;
