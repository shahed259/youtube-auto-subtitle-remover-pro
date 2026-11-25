export type Cell = string | number | boolean | null;

/**
 * Spreadsheets run cells that begin with these as formulas. Video titles are written by other
 * people, so a title like `=HYPERLINK(...)` must arrive as text. Includes full-width forms.
 */
const FORMULA_START = /^\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]|^[\t\r\n]/;

function encode(cell: Cell): string {
  if (cell === null) return '';
  if (typeof cell !== 'string') return String(cell);
  const safe = FORMULA_START.test(cell) ? `'${cell}` : cell;
  return /[",\r\n]/.test(safe) || safe !== safe.trim() ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** RFC 4180, with a byte-order mark so Excel reads Bangla and other scripts correctly. */
export function toCsv(columns: readonly string[], rows: readonly (readonly Cell[])[]): string {
  const lines = [columns, ...rows].map((row) => row.map(encode).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
