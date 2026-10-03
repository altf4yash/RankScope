/**
 * Wall-clock time in a brand's timezone ↔ an exact instant. Pure, and no date library: `Intl` knows
 * every IANA zone and its daylight-saving rules.
 *
 * The calendar thinks in "Tuesday 10:00 in Asia/Kolkata"; a publishing service needs one instant. The
 * conversion happens once, when a piece is scheduled, and the instant is stored (`publish_at`) so a
 * later change to the brand's timezone cannot silently move a post that is already queued.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The zone's offset from UTC at an instant, in minutes (Asia/Kolkata → 330). */
export function offsetMinutes(instantMs, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(new Date(instantMs))
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)]),
  );
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return Math.round((asUtc - Math.floor(instantMs / 1000) * 1000) / 60_000);
}

/**
 * "2026-10-06" + "10:00" in "Asia/Kolkata" → "2026-10-06T04:30:00.000Z".
 *
 * Twice through the offset so a time near a daylight-saving change lands on the right side of it. A
 * wall-clock time that does not exist (skipped by a spring-forward) resolves to the instant after the gap.
 */
export function zonedToUtc(date, time, timeZone) {
  if (!DATE.test(String(date))) throw new RangeError(`"${date}" is not a YYYY-MM-DD date`);
  if (!TIME.test(String(time))) throw new RangeError(`"${time}" is not an HH:MM time`);
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  let instant = wall - offsetMinutes(wall, timeZone) * 60_000;
  instant = wall - offsetMinutes(instant, timeZone) * 60_000;
  return new Date(instant).toISOString();
}

/** An instant as the brand reads it: `{ date: '2026-10-06', time: '10:00' }`. */
export function utcToZoned(iso, timeZone) {
  const ms = new Date(iso).getTime();
  const local = new Date(ms + offsetMinutes(ms, timeZone) * 60_000).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

export const isValidTime = (value) => TIME.test(String(value ?? ''));
export const isValidDate = (value) => DATE.test(String(value ?? '')) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
