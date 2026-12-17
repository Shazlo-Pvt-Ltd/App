/**
 * Days and times as the design screens write them, in the phone's own time zone: "Today, 6:42 pm",
 * or "16 Dec, 6:42 pm" for another day. Written by hand so it reads the same on every device.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function clock(date: Date): string {
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours % 12 === 0 ? 12 : hours % 12}:${minutes} ${hours < 12 ? 'am' : 'pm'}`;
}

/** "Today" (the word passed in, so it can be translated), or "12 Nov". */
export function dayLabel(iso: string, now: Date, today: string): string {
  const date = new Date(iso);
  const sameDay =
    date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  return sameDay ? today : `${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

/** "Today, 6:42 pm", or "16 Dec, 9:30 am". */
export function dayAndTime(iso: string, now: Date, today: string): string {
  return `${dayLabel(iso, now, today)}, ${clock(new Date(iso))}`;
}
