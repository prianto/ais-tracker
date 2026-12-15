import config from "./config.js";
import { savePositions } from "./db.js";
import { parseTime, toSql } from "./time.js";

const number = (v) =>
  v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
const text = (v) =>
  v === null || v === undefined || v === "" ? null : String(v);

// returns null for records that cannot be stored
export function normalize(r) {
  const time = parseTime(r?.date, config.aisZone);
  const lat = number(r?.lat);
  const lon = number(r?.lon);
  if (!r?.vessel_id || !time || lat === null || lon === null) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;

  return {
    vesselId: String(r.vessel_id),
    name: text(r.name),
    imo: text(r.IMO),
    mmsi: text(r.MMSI),
    ts: toSql(time),
    lat,
    lon,
    speed: number(r.speed),
    calcspeed: number(r.calcspeed),
    heading: number(r.heading),
    distance: number(r.distance),
    port: text(r.port),
    ior: number(r.ior),
    ips: number(r.ips),
  };
}

export async function pollOnce() {
  const res = await fetch(config.aisUrl, {
    headers: config.aisAuth ? { Authorization: config.aisAuth } : {},
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`AIS server returned HTTP ${res.status}`);
  const body = await res.json();
  // the server sends {"data": [...]}, a bare array is accepted too
  const records = Array.isArray(body) ? body : body?.data;
  if (!Array.isArray(records))
    throw new Error('AIS response has no "data" array');

  const rows = records.map(normalize).filter(Boolean);
  const inserted = await savePositions(rows);
  console.log(
    `poll: received ${records.length}, new ${inserted}, skipped ${records.length - rows.length}`,
  );
}

export function startPoller() {
  let timer;
  let stopped = false;
  let running = Promise.resolve();

  // schedule the next poll only after this one ends, so polls never overlap
  const tick = () => {
    running = pollOnce()
      .catch((err) => console.error("poll failed:", err.message))
      .finally(() => {
        if (!stopped) timer = setTimeout(tick, config.pollSeconds * 1000);
      });
  };
  tick();

  return async () => {
    stopped = true;
    clearTimeout(timer);
    await running;
  };
}
