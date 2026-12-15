const pad = (value: number) => String(value).padStart(2, '0');

/** "09:40" for today, "14.12.2026 · 16:05" otherwise. Always rendered left-to-right. */
export function formatCreated(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const sameDay =
    date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  return sameDay ? time : `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} · ${time}`;
}

/** The join link as shown to people: without the protocol. */
export function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//, '');
}
