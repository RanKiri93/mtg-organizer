// Where the floating card preview goes next to the cursor.

export const PREVIEW_WIDTH = 250;
export const PREVIEW_HEIGHT = Math.round(PREVIEW_WIDTH * (88 / 63));
/** Space between the two sides of a double-faced card. */
export const PREVIEW_SPLIT = 8;
const GAP = 20;
const EDGE = 8;

/** Right of the cursor, or left of it where that doesn't fit; kept inside the window. `faces` is how many pictures sit side by side. */
export function placePreview(cursor: { x: number; y: number }, view: { width: number; height: number }, faces: 1 | 2) {
  const width = PREVIEW_WIDTH * faces + PREVIEW_SPLIT * (faces - 1);
  const left = cursor.x + GAP + width > view.width ? cursor.x - GAP - width : cursor.x + GAP;
  const top = Math.min(cursor.y - PREVIEW_HEIGHT / 2, view.height - PREVIEW_HEIGHT - EDGE);
  return { left: Math.max(EDGE, left), top: Math.max(EDGE, top), width };
}
