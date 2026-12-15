import { DateTime, FixedOffsetZone, IANAZone } from "luxon";

const SQL_FORMAT = "yyyy-MM-dd HH:mm:ss";

// accepts "Asia/Jakarta", "UTC", "+07:00", "UTC+7"
export function parseZone(input) {
  if (typeof input !== "string") return null;
  // an unencoded "+" in a query string arrives as a space
  const text = input.replace(/^ /, "+").trim();
  if (/^(utc|z)$/i.test(text)) return FixedOffsetZone.utcInstance;
  const offset = text.match(/^(?:utc)?([+-])(\d{1,2})(?::?(\d{2}))?$/i);
  if (offset) {
    const [, sign, hours, minutes = "0"] = offset;
    if (Number(hours) > 14 || Number(minutes) > 59) return null;
    const total = Number(hours) * 60 + Number(minutes);
    return FixedOffsetZone.instance(sign === "-" ? -total : total);
  }
  return IANAZone.isValidZone(text) ? IANAZone.create(text) : null;
}

// epoch seconds or ISO 8601. ISO without an offset is read in the given zone.
export function parseTime(input, zone) {
  if (typeof input !== "string") return null;
  if (/^\d{9,11}$/.test(input))
    return DateTime.fromSeconds(Number(input), { zone });
  const text = input
    .trim()
    .replace(/^(\d{4}-\d\d-\d\d) (\d\d:)/, "$1T$2")
    .replace(/ (\d\d:?\d\d)$/, "+$1");
  const time = DateTime.fromISO(text, { zone });
  return time.isValid ? time : null;
}

// database columns are always UTC
export const toSql = (time) => time.toUTC().toFormat(SQL_FORMAT);

export const fromSql = (text, zone) =>
  DateTime.fromFormat(text, SQL_FORMAT, { zone: "utc" })
    .setZone(zone)
    .toISO({ suppressMilliseconds: true });
