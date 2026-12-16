import { DateTime } from "luxon";
import { query } from "./db.js";
import { aggregate, isoFromEpoch } from "./aggregate.js";
import { fromSql } from "./time.js";

const epochOf = (ts) =>
  DateTime.fromFormat(ts, "yyyy-MM-dd HH:mm:ss", { zone: "utc" }).toSeconds();

// one frame per interval.
// fill 'none': a frame lists only the vessels that reported in it.
// fill 'last': a frame lists every known vessel, silent ones at their last known position.
export async function frames({
  mode,
  size,
  offset,
  from,
  to,
  vesselId,
  zone,
  fill,
}) {
  const carry = fill === "last";
  const options = { size, offset, from, to, vesselId };
  const only = vesselId ? "AND vessel_id = ?" : "";
  const extra = vesselId ? [vesselId] : [];

  const reported = await aggregate({ ...options, mode });
  // newest record of each interval: what gets carried into the following silent intervals
  const newest = carry ? await aggregate({ ...options, mode: "last" }) : [];
  // newest record before the range, so vessels are there from the first frame
  const before = carry
    ? await query(
        `SELECT p.vessel_id, p.ts, p.lat, p.lon, p.speed, p.heading, p.port FROM positions p
       JOIN (SELECT vessel_id, MAX(ts) AS ts FROM positions WHERE ts < ? ${only}
             GROUP BY vessel_id) m ON m.vessel_id = p.vessel_id AND m.ts = p.ts`,
        [from, ...extra],
      )
    : [];
  const names = new Map(
    (await query("SELECT vessel_id, name FROM vessels")).map((v) => [
      v.vessel_id,
      v.name,
    ]),
  );

  const key = (r) => `${r.vessel_id}|${r.epoch}`;
  const inFrame = new Map(reported.map((r) => [key(r), r]));
  const newestInFrame = new Map(newest.map((r) => [key(r), r]));
  const last = new Map(before.map((r) => [r.vessel_id, r]));
  const ids = [
    ...new Set([...last.keys(), ...reported.map((r) => r.vessel_id)]),
  ].sort((a, b) => String(names.get(a)).localeCompare(String(names.get(b))));

  const bucketStart = (epoch) =>
    Math.floor((epoch + offset) / size) * size - offset;
  // no frames in the future
  const lastFrame = bucketStart(
    Math.min(epochOf(to), Math.floor(Date.now() / 1000)),
  );

  const result = [];
  for (
    let epoch = bucketStart(epochOf(from));
    epoch <= lastFrame;
    epoch += size
  ) {
    const vessels = [];
    for (const id of ids) {
      const k = `${id}|${epoch}`;
      const now = inFrame.get(k);
      let point, age, dataTime;

      if (now) {
        const { vessel_id: _, epoch: __, ts, ...values } = now;
        point = values; // includes samples
        age = 0;
        dataTime = ts; // undefined with pos=avg
        if (carry) last.set(id, newestInFrame.get(k));
      } else {
        if (!carry) continue;
        const known = last.get(id);
        if (!known) continue; // nothing known about this vessel yet
        const { lat, lon, speed, heading, port, ts } = known;
        point = { lat, lon, speed, heading, port };
        age = Math.max(0, epoch - epochOf(ts));
        dataTime = ts;
      }

      vessels.push({
        vessel_id: id,
        name: names.get(id),
        ...(carry && {
          status: now ? "reported" : "last_known",
          age_seconds: age,
        }),
        ...(dataTime && { data_time: fromSql(dataTime, zone) }),
        ...point,
      });
    }
    result.push({ time: isoFromEpoch(epoch, zone), epoch, vessels });
  }
  return result;
}
