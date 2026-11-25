import type { ReportFormat } from '@/core/reporting/reports';

const MIME: Record<ReportFormat, string> = {
  csv: 'text/csv;charset=utf-8',
  json: 'application/json',
};

/** Saves a file made here, on this device. Needs no extra permission and no network. */
export function saveFile(name: string, text: string, format: ReportFormat): void {
  const url = URL.createObjectURL(new Blob([text], { type: MIME[format] }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Released later so a slow save dialog can still read it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
