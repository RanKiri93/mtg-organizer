import { describe, expect, it } from 'vitest';
import { PREVIEW_HEIGHT, PREVIEW_WIDTH, placePreview } from '../previewPlace';

const view = { width: 1200, height: 800 };

describe('placePreview', () => {
  it('goes right of the cursor, centred on it', () => {
    expect(placePreview({ x: 100, y: 400 }, view, 1)).toEqual({ left: 120, top: 400 - PREVIEW_HEIGHT / 2, width: PREVIEW_WIDTH });
  });

  it('goes left of the cursor sooner when a card has two sides to show', () => {
    const cursor = { x: 800, y: 400 };
    expect(placePreview(cursor, view, 1).left).toBeGreaterThan(cursor.x);
    const two = placePreview(cursor, view, 2);
    expect(two.left + two.width).toBeLessThan(cursor.x);
  });

  it('never starts off screen', () => {
    expect(placePreview({ x: 300, y: 5 }, { width: 600, height: 800 }, 2)).toMatchObject({ left: 8, top: 8 });
    const low = placePreview({ x: 100, y: 795 }, view, 1);
    expect(low.top + PREVIEW_HEIGHT).toBeLessThanOrEqual(view.height);
    expect(placePreview({ x: 100, y: 100 }, { width: 1200, height: 300 }, 1).top).toBe(8);
  });
});
