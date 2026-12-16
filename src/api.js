import express from "express";
import config from "./config.js";
import { query } from "./db.js";
import { frames } from "./frames.js";
import { aggregate, isoFromEpoch, INTERVALS, MODES } from "./aggregate.js";
import { parseZone, parseTime, toSql, fromSql } from "./time.js";

class BadRequest extends Error {
  status = 400;
}

class NotFound extends Error {
  status = 404;
}

// the vessel to filter on: vessel_id, imo or mmsi (only one of them), as a vessel_id
async function resolveVessel(q) {
  const given = ["vessel_id", "imo", "mmsi"].filter(
    (name) => q[name] !== undefined,
  );
  if (given.length === 0) return undefined;
  if (given.length > 1)
    throw new BadRequest("use only one of vessel_id, imo, mmsi");

  const name = given[0];
  const value = q[name];
  if (typeof value !== "string" || !value.trim()) {
    throw new BadRequest(`${name} must be one non-empty value`);
  }
  if (name === "vessel_id") return value;

  // name comes from the fixed list above, so it is safe in the SQL
  const rows = await query(`SELECT vessel_id FROM vessels WHERE ${name} = ?`, [
    value.trim(),
  ]);
  if (rows.length === 0)
    throw new NotFound(`no vessel with ${name} ${value.trim()}`);
  if (rows.length > 1) {
    throw new BadRequest(
      `${name} matches several vessels (${rows.map((r) => r.vessel_id).join(", ")}), use vessel_id`,
    );
  }
  return rows[0].vessel_id;
}

function zoneOf(query) {
  if (query.tz === undefined) return config.defaultZone;
  const zone = parseZone(query.tz);
  if (!zone)
    throw new BadRequest("invalid tz, use for example Asia/Jakarta or +07:00");
  return zone;
}

function intOf(query, name, fallback, max) {
  if (query[name] === undefined) return fallback;
  const value = Number(query[name]);
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new BadRequest(`${name} must be an integer from 0 to ${max}`);
  }
  return value;
}

const COLUMNS = "p.vessel_id, p.ts, p.lat, p.lon, p.speed, p.heading, p.port";

export const app = express();

// groups [vesselId, point] pairs into one track per vessel
async function toTracks(pairs) {
  const names = await query("SELECT vessel_id, name FROM vessels");
  const nameOf = new Map(names.map((v) => [v.vessel_id, v.name]));
  const tracks = new Map();
  for (const [id, point] of pairs) {
    if (!tracks.has(id))
      tracks.set(id, { vessel_id: id, name: nameOf.get(id), points: [] });
    tracks.get(id).points.push(point);
  }
  return [...tracks.values()];
}

// latest known position of every vessel
app.get("/api/vessels/latest", async (req, res) => {
  const zone = zoneOf(req.query);
  const rows = await query(
    `SELECT ${COLUMNS}, v.name, v.imo, v.mmsi
     FROM latest_positions p JOIN vessels v USING (vessel_id)
     ORDER BY v.name`,
  );
  res.json({
    timezone: zone.name,
    data: rows.map(({ ts, ...row }) => ({ ...row, time: fromSql(ts, zone) })),
  });
});

// tracks for playback
app.get("/api/positions", async (req, res) => {
  const zone = zoneOf(req.query);
  const start = parseTime(req.query.start, zone);
  const end = parseTime(req.query.end, zone);
  if (!start || !end)
    throw new BadRequest(
      "start and end are required, as epoch seconds or 2026-12-15T00:00:00",
    );
  if (end <= start) throw new BadRequest("end must be after start");
  if (end.diff(start, "hours").hours > config.maxRangeHours) {
    throw new BadRequest(`range is limited to ${config.maxRangeHours} hours`);
  }

  const step = intOf(req.query, "step", 0, 86400); // seconds, 0 = all points
  const lookback = intOf(req.query, "lookback", 3600, 86400);
  const vesselId = await resolveVessel(req.query);

  const from = toSql(start);
  const to = toSql(end);
  const { pos, interval, group = "vessel" } = req.query;
  if (group !== "vessel" && group !== "time")
    throw new BadRequest("group must be vessel or time");
  const fill = req.query.fill ?? "none";
  if (fill !== "none" && fill !== "last")
    throw new BadRequest("fill must be none or last");
  if (fill === "last" && group !== "time")
    throw new BadRequest("fill needs group=time");
  if (group === "time" && interval === undefined)
    throw new BadRequest("group=time needs interval");

  if (interval !== undefined || pos !== undefined) {
    if (!Object.hasOwn(INTERVALS, interval))
      throw new BadRequest("interval must be hour or halfhour");
    const mode = pos ?? "first";
    if (!MODES.includes(mode)) throw new BadRequest("pos must be first or avg");
    if (req.query.step !== undefined || req.query.lookback !== undefined) {
      throw new BadRequest("step and lookback cannot be used with interval");
    }

    if (group === "time") {
      return res.json({
        timezone: zone.name,
        start: fromSql(from, zone),
        end: fromSql(to, zone),
        pos: mode,
        interval,
        frames: await frames({
          mode,
          size: INTERVALS[interval],
          offset: start.offset * 60,
          from,
          to,
          vesselId,
          zone,
          fill,
        }),
      });
    }

    const rows = await aggregate({
      mode,
      size: INTERVALS[interval],
      offset: start.offset * 60,
      from,
      to,
      vesselId,
    });
    const points = rows.map(({ vessel_id: id, epoch, ts, ...point }) => [
      id,
      {
        time: isoFromEpoch(epoch, zone), // start of the interval
        epoch,
        ...(ts && { data_time: fromSql(ts, zone) }), // pos=first: time of the record used
        ...point,
      },
    ]);

    return res.json({
      timezone: zone.name,
      start: fromSql(from, zone),
      end: fromSql(to, zone),
      pos: mode,
      interval,
      vessels: await toTracks(points),
    });
  }

  const only = vesselId ? "AND p.vessel_id = ?" : "";
  const extra = vesselId ? [vesselId] : [];

  let sql = `SELECT ${COLUMNS} FROM positions p WHERE p.ts BETWEEN ? AND ? ${only}`;
  let params = [from, to, ...extra];

  if (step > 0) {
    // keep the first point of every time bucket per vessel
    sql = `SELECT vessel_id, ts, lat, lon, speed, heading, port FROM (
             SELECT ${COLUMNS}, ROW_NUMBER() OVER (
               PARTITION BY p.vessel_id, TIMESTAMPDIFF(SECOND, ?, p.ts) DIV ?
               ORDER BY p.ts) AS n
             FROM positions p WHERE p.ts BETWEEN ? AND ? ${only}
           ) t WHERE n = 1`;
    params = [from, step, ...params];
  }

  const rows = await query(`${sql} ORDER BY vessel_id, ts`, params);

  // last point before the range, so vessels are visible when playback starts
  const before =
    lookback > 0
      ? await query(
          `SELECT ${COLUMNS} FROM positions p
       JOIN (SELECT vessel_id, MAX(ts) AS ts FROM positions p
             WHERE p.ts >= ? AND p.ts < ? ${only}
             GROUP BY vessel_id) m USING (vessel_id, ts)`,
          [toSql(start.minus({ seconds: lookback })), from, ...extra],
        )
      : [];

  res.json({
    timezone: zone.name,
    start: fromSql(from, zone),
    end: fromSql(to, zone),
    vessels: await toTracks(
      [...before, ...rows].map(({ vessel_id: id, ts, ...point }) => [
        id,
        { time: fromSql(ts, zone), ...point },
      ]),
    ),
  });
});

app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status === 500) console.error(err);
  res
    .status(status)
    .json({ error: status === 500 ? "internal error" : err.message });
});
