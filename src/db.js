import mysql from "mysql2/promise";
import config from "./config.js";

// works with both MariaDB and MySQL
export const pool = mysql.createPool({
  ...config.db,
  connectionLimit: 5,
  dateStrings: true, // keep DATETIME as text, no hidden time zone conversion
  flags: ["-FOUND_ROWS"], // affectedRows = rows really inserted/changed
});

export async function query(sql, params) {
  const [rows] = await pool.query(sql, params);
  return rows;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS vessels (
     vessel_id VARCHAR(32) PRIMARY KEY,
     name VARCHAR(128),
     imo VARCHAR(16),
     mmsi VARCHAR(16)
   )`,
  `CREATE TABLE IF NOT EXISTS positions (
     vessel_id VARCHAR(32) NOT NULL,
     ts DATETIME NOT NULL,
     lat DOUBLE NOT NULL,
     lon DOUBLE NOT NULL,
     speed FLOAT, calcspeed FLOAT, heading FLOAT, distance DOUBLE,
     port VARCHAR(32), ior INT, ips INT,
     PRIMARY KEY (vessel_id, ts),
     KEY idx_positions_ts (ts)
   )`,
  `CREATE TABLE IF NOT EXISTS latest_positions (
     vessel_id VARCHAR(32) PRIMARY KEY,
     ts DATETIME NOT NULL,
     lat DOUBLE NOT NULL,
     lon DOUBLE NOT NULL,
     speed FLOAT, heading FLOAT,
     port VARCHAR(32)
   )`,
];

export async function initSchema() {
  for (const sql of SCHEMA) await pool.query(sql);
}

export async function savePositions(rows) {
  if (!rows.length) return 0;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    await conn.query(
      `INSERT INTO vessels (vessel_id, name, imo, mmsi) VALUES ?
       ON DUPLICATE KEY UPDATE name = VALUES(name), imo = VALUES(imo), mmsi = VALUES(mmsi)`,
      [rows.map((r) => [r.vesselId, r.name, r.imo, r.mmsi])],
    );

    const [inserted] = await conn.query(
      `INSERT INTO positions
         (vessel_id, ts, lat, lon, speed, calcspeed, heading, distance, port, ior, ips)
       VALUES ?
       ON DUPLICATE KEY UPDATE vessel_id = vessel_id`,
      [
        rows.map((r) => [
          r.vesselId,
          r.ts,
          r.lat,
          r.lon,
          r.speed,
          r.calcspeed,
          r.heading,
          r.distance,
          r.port,
          r.ior,
          r.ips,
        ]),
      ],
    );

    // only move forward in time; ts must be assigned last
    // (MySQL 8.0.20+ warns that VALUES() is deprecated, but MariaDB has no row alias)
    const newer = (col) =>
      `${col} = IF(VALUES(ts) >= ts, VALUES(${col}), ${col})`;
    await conn.query(
      `INSERT INTO latest_positions (vessel_id, ts, lat, lon, speed, heading, port)
       VALUES ?
       ON DUPLICATE KEY UPDATE
         ${["lat", "lon", "speed", "heading", "port"].map(newer).join(", ")},
         ts = GREATEST(ts, VALUES(ts))`,
      [
        rows.map((r) => [
          r.vesselId,
          r.ts,
          r.lat,
          r.lon,
          r.speed,
          r.heading,
          r.port,
        ]),
      ],
    );

    await conn.commit();
    return inserted.affectedRows;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}
