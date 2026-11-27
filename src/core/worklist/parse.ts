import { LIVE_VIDEO_ID } from '@/core/domain/ids';

export const MAX_LIST_BYTES = 5_000_000;

/** Rows of cells. Understands quotes, and commas, tabs or semicolons between cells. */
export function parseTable(text: string): string[][] {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const separator = separatorOf(clean);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endCell = () => {
    row.push(cell.trim());
    cell = '';
  };
  const endRow = () => {
    endCell();
    if (row.some((value) => value !== '')) rows.push(row);
    row = [];
  };
  for (let i = 0; i < clean.length; i += 1) {
    const char = clean.charAt(i);
    if (quoted) {
      if (char !== '"') cell += char;
      else if (clean.charAt(i + 1) === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (char === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (char === separator) endCell();
    else if (char === '\n') endRow();
    else if (char !== '\r') cell += char;
  }
  endRow();
  return rows;
}

function separatorOf(text: string): string {
  const first = text.slice(0, 10_000).split('\n', 1)[0] ?? '';
  const counts = ['\t', ',', ';'].map((char) => [char, first.split(char).length] as const);
  const [char] = counts.reduce((a, b) => (b[1] > a[1] ? b : a));
  return char;
}

const LINKS = [
  /^https:\/\/(?:www\.|m\.)?youtube\.com\/watch\?(?:[^#\s]*&)?v=([\w-]{11})(?:[&#]|$)/,
  /^https:\/\/(?:www\.|m\.)?youtube\.com\/(?:shorts|live|embed)\/([\w-]{11})(?:[/?#]|$)/,
  /^https:\/\/youtu\.be\/([\w-]{11})(?:[/?#]|$)/,
  /^https:\/\/studio\.youtube\.com\/video\/([\w-]{11})(?:[/?#]|$)/,
];

/** A whole cell that is a video ID or a link to a video. Anything else is not guessed at. */
export function videoIdIn(value: string): string | null {
  // A spreadsheet-safe file marks cells that begin like a formula with an apostrophe.
  const cell = value.startsWith("'") ? value.slice(1) : value;
  if (LIVE_VIDEO_ID.test(cell)) return cell;
  for (const pattern of LINKS) {
    const id = pattern.exec(cell)?.[1];
    if (id) return id;
  }
  return null;
}

export interface ColumnInfo {
  index: number;
  /** First cell, or its position if that cell is itself a video. */
  name: string;
  videos: number;
  other: number;
}

export interface TableInfo {
  columns: ColumnInfo[];
  /** Rows whose number of cells differs from the first row's: a sign that the file was misread. */
  uneven: number;
}

/**
 * Every column of a file and how many videos it holds. Which exports hold video IDs, and in which column,
 * is not documented, so no heading is relied on and the person decides: an ordinary word can have the
 * length of an ID.
 */
export function inspectTable(rows: readonly (readonly string[])[]): TableInfo {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const columns = Array.from({ length: width }, (_, index) => {
    const cells = rows.map((row) => row[index] ?? '').filter((cell) => cell !== '');
    const videos = cells.filter((cell) => videoIdIn(cell) !== null).length;
    const first = rows[0]?.[index] ?? '';
    const name =
      first !== '' && videoIdIn(first) === null ? first.slice(0, 40) : `Column ${index + 1}`;
    return { index, name, videos, other: cells.length - videos };
  });
  const expected = rows[0]?.length ?? 0;
  return { columns, uneven: rows.filter((row) => row.length !== expected).length };
}

/**
 * A cell that seems meant as a video but is not a valid one: a YouTube link without a usable video,
 * or a run of ID characters of the wrong length. Such a cell is reported, never repaired.
 */
export function looksMalformed(value: string): boolean {
  const cell = value.startsWith("'") ? value.slice(1) : value;
  if (videoIdIn(cell) !== null) return false;
  if (/youtu\.?be|youtube\.com/i.test(cell)) return true;
  return /^[\w-]{8,14}$/.test(cell) && /\d/.test(cell) && /[A-Za-z]/.test(cell);
}

export const MAX_REJECTS_SHOWN = 20;

export interface Rejected {
  /** 1-based, counting the rows that are not empty, the heading included. */
  row: number;
  value: string;
}

export interface FoundVideos {
  ids: string[];
  repeated: number;
  /** Cells that are neither empty nor a video, such as a heading or a total. */
  ignored: number;
  /** Of the ignored cells, those that look like a broken video ID or link. */
  malformed: number;
  /** The first malformed cells, with their rows, so the person can fix the file. */
  rejects: Rejected[];
}

export function videosInColumn(rows: readonly (readonly string[])[], index: number): FoundVideos {
  const ids = new Set<string>();
  let repeated = 0;
  let ignored = 0;
  let malformed = 0;
  const rejects: Rejected[] = [];
  for (const [i, row] of rows.entries()) {
    const cell = row[index] ?? '';
    if (cell === '') continue;
    const id = videoIdIn(cell);
    if (!id) {
      ignored += 1;
      if (looksMalformed(cell)) {
        malformed += 1;
        if (rejects.length < MAX_REJECTS_SHOWN)
          rejects.push({ row: i + 1, value: cell.slice(0, 80) });
      }
    } else if (ids.has(id)) repeated += 1;
    else ids.add(id);
  }
  return { ids: [...ids], repeated, ignored, malformed, rejects };
}
