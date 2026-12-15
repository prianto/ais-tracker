import { parseZone } from "./time.js";

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing env variable ${name}`);
  return value;
}

function positive(name, fallback) {
  const value = Number(process.env[name] || fallback);
  if (!Number.isFinite(value) || value <= 0)
    throw new Error(`${name} must be a positive number`);
  return value;
}

function zone(name, fallback) {
  const value = parseZone(process.env[name] || fallback);
  if (!value) throw new Error(`${name} is not a valid time zone`);
  return value;
}

export default {
  aisUrl: required("AIS_URL"),
  aisAuth: process.env.AIS_AUTH_HEADER || "",
  aisZone: zone("AIS_TIMEZONE", "Asia/Makassar"),
  pollSeconds: positive("POLL_INTERVAL_SECONDS", 60),
  port: positive("PORT", 4150),
  defaultZone: zone("DEFAULT_TIMEZONE", "UTC"),
  maxRangeHours: positive("MAX_RANGE_HOURS", 168),
  db: {
    host: process.env.DB_HOST || "127.0.0.1",
    port: positive("DB_PORT", 3306),
    user: required("DB_USER"),
    password: process.env.DB_PASSWORD || "",
    database: required("DB_NAME"),
    // MySQL 8 password login without TLS, see README
    allowPublicKeyRetrieval:
      process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === "true",
  },
};
