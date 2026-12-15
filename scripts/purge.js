// deletes positions older than RETENTION_MONTHS
//   pnpm purge --dry-run   count only
//   pnpm purge             delete
// The newest position of every vessel is always kept, so the map still shows it.
import { DateTime } from "luxon";
import { pool, query } from "../src/db.js";
import { toSql } from "../src/time.js";

const BATCH = 5000; // small batches, so the running poller is not blocked

const WHERE = `FROM positions
  WHERE ts < ? AND NOT EXISTS (
    SELECT 1 FROM latest_positions l
    WHERE l.vessel_id = positions.vessel_id AND l.ts = positions.ts)`;

async function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a !== "--dry-run");
  // a mistyped --dry-run must not delete anything
  if (unknown.length) throw new Error(`unknown option: ${unknown.join(" ")}`);
  const dryRun = args.includes("--dry-run");

  const months = Number(process.env.RETENTION_MONTHS || 1);
  if (!Number.isInteger(months) || months < 1) {
    throw new Error("RETENTION_MONTHS must be a whole number, 1 or more");
  }

  const cutoff = toSql(DateTime.utc().minus({ months }));

  if (dryRun) {
    const [row] = await query(`SELECT COUNT(*) AS total ${WHERE}`, [cutoff]);
    console.log(
      `dry run: ${row.total} positions older than ${cutoff} UTC would be deleted`,
    );
    return;
  }

  let total = 0;
  let deleted;
  do {
    const result = await query(`DELETE ${WHERE} ORDER BY ts LIMIT ${BATCH}`, [
      cutoff,
    ]);
    deleted = result.affectedRows;
    total += deleted;
  } while (deleted === BATCH);
  console.log(`deleted ${total} positions older than ${cutoff} UTC`);
}

try {
  await main();
} catch (err) {
  console.error("purge failed:", err.message || err.code);
  process.exitCode = 1;
} finally {
  await pool.end();
}
