/**
 * Geometry for cleaning a screenshot. Everything is covered until a part is uncovered, so a private
 * detail nobody noticed stays covered. Pixels outside the uncovered parts are never copied.
 */
export interface Size {
  width: number;
  height: number;
}

export interface Area extends Size {
  x: number;
  y: number;
}

export interface Point {
  x: number;
  y: number;
}

export const MAX_IMAGE_BYTES = 20_000_000;
export const MAX_IMAGE_SIDE = 8_000;
export const MAX_AREAS = 30;
/** Smaller is a slip of the hand. */
export const MIN_SIDE = 8;
export const IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp'];

const clamp = (value: number, max: number) => Math.min(Math.max(Math.round(value), 0), max);

/** The part between two corners, whatever the order, kept inside the picture. Null if too small. */
export function areaBetween(a: Point, b: Point, { width, height }: Size): Area | null {
  if (![a.x, a.y, b.x, b.y].every(Number.isFinite)) return null;
  const [left, right] = [clamp(Math.min(a.x, b.x), width), clamp(Math.max(a.x, b.x), width)];
  const [top, bottom] = [clamp(Math.min(a.y, b.y), height), clamp(Math.max(a.y, b.y), height)];
  const area = { x: left, y: top, width: right - left, height: bottom - top };
  return area.width >= MIN_SIDE && area.height >= MIN_SIDE ? area : null;
}

/** The smallest picture that holds every uncovered part, so nothing around them is kept. */
export function frameOf(areas: readonly Area[]): Area | null {
  if (areas.length === 0) return null;
  const x = Math.min(...areas.map((a) => a.x));
  const y = Math.min(...areas.map((a) => a.y));
  const right = Math.max(...areas.map((a) => a.x + a.width));
  const bottom = Math.max(...areas.map((a) => a.y + a.height));
  return { x, y, width: right - x, height: bottom - y };
}

/** Share of the picture that is uncovered, at most. Overlaps are counted twice. */
export function uncoveredShare(areas: readonly Area[], { width, height }: Size): number {
  if (width === 0 || height === 0) return 0;
  const total = areas.reduce((sum, a) => sum + a.width * a.height, 0);
  return Math.min(1, total / (width * height));
}

export type ImageProblem = 'type' | 'too-large' | 'unreadable' | 'dimensions';

export function fileProblem(type: string, bytes: number): ImageProblem | null {
  if (!IMAGE_TYPES.includes(type)) return 'type';
  return bytes > MAX_IMAGE_BYTES ? 'too-large' : null;
}

export function sizeProblem({ width, height }: Size): ImageProblem | null {
  const fits = Math.min(width, height) >= MIN_SIDE && Math.max(width, height) <= MAX_IMAGE_SIDE;
  return fits ? null : 'dimensions';
}
