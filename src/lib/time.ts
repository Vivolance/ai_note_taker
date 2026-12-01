const pad2 = (value: number) => String(value).padStart(2, '0');

/** 75 -> "01:15", 3725 -> "1:02:05". */
export function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return hours > 0 ? `${hours}:${pad2(minutes)}:${pad2(seconds)}` : `${pad2(minutes)}:${pad2(seconds)}`;
}

/** Inverse of {@link formatClock}. Accepts "mm:ss", "h:mm:ss" and optional brackets. */
export function parseClock(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^\[?\s*(?:(\d{1,2}):)?(\d{1,3}):(\d{2})\s*\]?$/.exec(value.trim());
  if (!match) return null;
  const hours = match[1] ? Number(match[1]) : 0;
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (seconds >= 60 || (match[1] && minutes >= 60)) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

/** Human-friendly duration: "35 s", "42 min", "1 h 5 min". */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds} s`;
  const totalMinutes = Math.round(totalSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
}

export function formatMeetingDate(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Local calendar date as YYYY-MM-DD. */
export function toIsoDate(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function weekdayName(ms: number): string {
  return new Date(ms).toLocaleDateString('en-US', { weekday: 'long' });
}

export function isIsoDate(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

/** True when an ISO due date is before today (local time). */
export function isOverdue(dueDate: string, now: number = Date.now()): boolean {
  return dueDate < toIsoDate(now);
}

/** Minutes since midnight from "13:05", "1:05", "1:05 pm" or "13h05"; null when it isn't a time of day. */
export function parseTimeOfDay(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^(\d{1,2})(?:[:h.](\d{2}))?\s*([ap]\.?m\.?)?$/i.exec(value.trim());
  if (!match || (!match[2] && !match[3])) return null;
  let hours = Number(match[1]);
  const minutes = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3]?.[0]?.toLowerCase();
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    hours = (hours % 12) + (meridiem === 'p' ? 12 : 0);
  }
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/** "2026-12-02" (+ minutes since midnight) → epoch ms in the device's time zone; null for an invalid date. */
export function localDateTimeToMs(isoDate: string, minutesOfDay: number | null = null): number | null {
  if (!isIsoDate(isoDate)) return null;
  const [year, month, day] = isoDate.split('-').map(Number);
  const minutes = minutesOfDay ?? 0;
  return new Date(year, month - 1, day, Math.floor(minutes / 60), minutes % 60).getTime();
}

/** Start of the next local day, which correctly handles daylight-saving changes. */
export function nextLocalMidnight(ms: number): number {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
}

/** "2026-12-02 13:05" in local time, for prompts. */
export function toLocalDateTime(ms: number): string {
  const date = new Date(ms);
  return `${toIsoDate(ms)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatTimeOfDay(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** "Wed, 2 Dec". */
export function formatDayLabel(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

/** "Wed, 2 Dec · 1:00 PM – 2:00 PM", or "Wed, 2 Dec · all day". */
export function formatEventWhen(event: { startAt: number; endAt: number; allDay: boolean }): string {
  const day = formatDayLabel(event.startAt);
  if (event.allDay) return `${day} · all day`;
  if (event.endAt <= event.startAt) return `${day} · ${formatTimeOfDay(event.startAt)}`;
  const sameDay = toIsoDate(event.startAt) === toIsoDate(event.endAt - 1);
  const end = sameDay
    ? formatTimeOfDay(event.endAt)
    : new Date(event.endAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return `${day} · ${formatTimeOfDay(event.startAt)} – ${end}`;
}

export function formatDueDate(dueDate: string): string {
  const [year, month, day] = dueDate.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
  });
}
