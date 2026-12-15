import config from "./config.js";
import { pool, initSchema } from "./db.js";
import { app } from "./api.js";
import { startPoller } from "./poller.js";

await initSchema();
const stopPoller = startPoller();

const server = app.listen(config.port, (err) => {
  if (err) throw err;
  console.log(
    `API on http://localhost:${config.port}, polling every ${config.pollSeconds}s`,
  );
});

async function shutdown() {
  server.close();
  await stopPoller();
  await pool.end();
  process.exit(0);
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
