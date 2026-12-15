// fake AIS server for local testing: npm run mock
import { createServer } from "node:http";

const pad = (n) => String(n).padStart(2, "0");
// current time as WITA (UTC+8), like the sample data
function now() {
  const d = new Date(Date.now() + 8 * 3600e3);
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  );
}

let step = 0;
createServer((req, res) => {
  step++;
  res.setHeader("content-type", "application/json");
  res.end(
    JSON.stringify({
      data: [
        {
          date: now(),
          name: "MOCK Moving",
          vessel_id: "1",
          lat: -1.38 + step * 0.001,
          lon: 116.83,
          speed: 5,
          calcspeed: 5,
          heading: 0,
          distance: 0,
          port: "PHKT",
          ior: 0,
          ips: 0,
          IMO: "1",
          MMSI: "1",
        },
        {
          date: "2026-12-15 09:52:44",
          name: "MOCK Parked",
          vessel_id: "2",
          lat: -1.38527,
          lon: 116.8367,
          speed: 0,
          calcspeed: 0,
          heading: 343,
          distance: 0,
          port: "PHKT",
          ior: 0,
          ips: 0,
          IMO: "2",
          MMSI: "2",
        },
      ],
    }),
  );
}).listen(4000, () => console.log("mock AIS on http://localhost:4000/ais"));
