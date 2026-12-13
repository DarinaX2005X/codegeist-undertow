// Small wording helpers for job messages. The UI formats `resumeAt` in the viewer's own time zone; these are the
// server-side sentences, so they say UTC.
export function fmtClock(iso: string): string {
  return `${iso.slice(11, 16)} UTC`;
}
