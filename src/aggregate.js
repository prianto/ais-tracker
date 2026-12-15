import { DateTime } from "luxon";
import { query } from "./db.js";

export const INTERVALS = { halfhour: 1800, hour: 3600 };
export const MODES = ["first", "avg"];

// one row per vessel per interval. Intervals follow the clock of the requested zone.
export async function aggregate({ mode, size, offset, from, to, vesselId }) {
  const only = vesselId ? "AND vessel_id = ?" : "";
  const extra = vesselId ? [vesselId] : [];
  // local time as seconds since 1970, independent of the server time zone
  const bucket = "(TIMESTAMPDIFF(SECOND, '1970-01-01', ts) + ?) DIV ?";
  const params = [offset, size, from, to, ...extra];
  const where = `FROM positions WHERE ts BETWEEN ? AND ? ${only}`;

  const sql =
    mode !== "avg" // 'first' or 'last' record of the interval
      ? `SELECT vessel_id, bucket, ts, lat, lon, speed, heading, port, samples FROM (
         SELECT vessel_id, ts, lat, lon, speed, heading, port, bucket,
           ROW_NUMBER() OVER (PARTITION BY vessel_id, bucket ORDER BY ts ${mode === "last" ? "DESC" : "ASC"}) AS n,
           COUNT(*) OVER (PARTITION BY vessel_id, bucket) AS samples
         FROM (SELECT *, ${bucket} AS bucket ${where}) p
       ) t WHERE n = 1 ORDER BY vessel_id, bucket`
      : `SELECT vessel_id, ${bucket} AS bucket,
         ROUND(AVG(lat), 6) AS lat, ROUND(AVG(lon), 6) AS lon, ROUND(AVG(speed), 2) AS speed,
         AVG(SIN(RADIANS(heading))) AS y, AVG(COS(RADIANS(heading))) AS x,
         COUNT(*) AS samples
       ${where} GROUP BY vessel_id, bucket ORDER BY vessel_id, bucket`;

  const rows = await query(sql, params);

  return rows.map(({ bucket, samples, x, y, ...row }) => ({
    ...row,
    ...(mode === "avg" && { heading: meanAngle(y, x) }),
    epoch: Number(bucket) * size - offset,
    samples: Number(samples),
  }));
}

// circular mean: 359 and 1 give 0, not 180
function meanAngle(y, x) {
  if (y === null || x === null) return null;
  if (Math.hypot(x, y) < 1e-9) return null; // headings cancel out
  const degrees = (Math.atan2(y, x) * 180) / Math.PI;
  return (Math.round((degrees + 360) * 100) % 36000) / 100;
}

export const isoFromEpoch = (epoch, zone) =>
  DateTime.fromSeconds(epoch, { zone }).toISO({ suppressMilliseconds: true });
