# AIS tracker

Polls an AIS REST endpoint, stores positions in MariaDB or MySQL, serves them over HTTP.
Needs Node.js 20.6+ and MariaDB 10.5+ or MySQL 8.0+. Uses the `mysql2` driver.

## Setup

    -- run in the mariadb client as root
    CREATE DATABASE ais;
    CREATE USER 'ais'@'localhost' IDENTIFIED BY 'change-me';
    CREATE USER 'ais'@'127.0.0.1' IDENTIFIED BY 'change-me';
    GRANT ALL ON ais.* TO 'ais'@'localhost';
    GRANT ALL ON ais.* TO 'ais'@'127.0.0.1';

    pnpm install
    cp .env.example .env    # Windows cmd: copy .env.example .env
    pnpm start

Tables are created on startup. To try it without the real AIS server, run `pnpm mock`
in a second terminal.

## Run with PM2

    npm install -g pm2
    pm2 start ecosystem.config.cjs
    pm2 logs ais-tracker
    pm2 restart ais-tracker     # after changing .env or the code
    pm2 save                    # remember the process list

`ecosystem.config.cjs` also has an optional, commented-out daily purge entry.

## Settings (.env)

| Name                     | Meaning                                                   |
| ------------------------ | --------------------------------------------------------- |
| POLL_INTERVAL_SECONDS    | time between polls                                        |
| AIS_URL, AIS_AUTH_HEADER | source endpoint, optional Authorization header            |
| AIS_TIMEZONE             | zone of the `date` field from the source. **Check this.** |
| DEFAULT_TIMEZONE         | output zone when a request has no `tz`                    |
| MAX_RANGE_HOURS          | largest range for one playback request                    |

## MySQL 8 login error

MySQL 8 may refuse the connection with `PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED`. If the database is on
the same machine or a trusted network, set `DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true`. Do not use it
over an untrusted network, because someone in between could capture the password; use TLS there.
MariaDB with its default login method is not affected.

## Delete old data

    pnpm purge --dry-run    # count only
    pnpm purge              # delete

Deletes positions older than `RETENTION_MONTHS` (default 1). Deletion is permanent.
The newest position of every vessel is kept, however old. Vessel names are kept too.
Safe to run while the app is running.

To run it daily on Windows (Command Prompt, change the path):

    schtasks /create /tn "AIS purge" /sc daily /st 01:00 /tr "cmd /c cd /d C:\path\to\ais-tracker && npm run purge"

## API

`tz` accepts `Asia/Jakarta`, `UTC` or an offset like `+07:00`.

    GET /api/vessels/latest?tz=Asia/Jakarta
    GET /api/positions?start=2026-12-15T00:00:00&end=2026-12-15T12:00:00&tz=Asia/Jakarta

Optional for `/api/positions`:

- `vessel_id`, `imo` or `mmsi`: one vessel only (use just one of them). Works with every mode below,
  including `group=time`. An unknown IMO/MMSI gives 404; one that matches several `vessel_id` gives 400.
- `step`: at most one point per N seconds (default 0, all points)
- `lookback`: seconds to search before `start` for each vessel's last point (default 3600, 0 to disable)

`start` and `end` without an offset are read in `tz`. Both ends are inclusive.
A point returned because of `lookback` has a `time` earlier than `start`.

### Interval mode

    GET /api/positions?pos=first&start=1796058000&end=1796144399&tz=%2B07%3A00&interval=halfhour

- `interval`: `hour` or `halfhour`. Intervals follow the clock of `tz`.
- `pos`: `first` (default) returns the first record of each interval.
  `avg` averages lat, lon and speed; heading uses a circular average; `port` is not returned.
- `time` and `epoch` are the start of the interval, `samples` is the number of records in it.
  With `pos=first`, `data_time` is the time of the record used.
- Intervals without data are omitted. `step` and `lookback` do not apply.

### Playback: grouped by time

    GET /api/positions?start=1796058000&end=1796144399&tz=%2B07%3A00&interval=halfhour&group=time

Returns `frames`, one per interval. `group=time` needs `interval`.

- By default (`fill=none`) a frame lists only the vessels that have data in that interval.
  A frame with no data has an empty `vessels` list, so the timeline stays regular.
- To connect a vessel's points in a viewer, join two only when their `epoch` values are
  exactly one interval apart (1800 or 3600 seconds). A larger difference is a gap.
- `fill=last` lists every known vessel in every frame. A vessel without data in that interval
  has `status: "last_known"`, its previous position, `data_time` (when it was recorded)
  and `age_seconds`; the others have `status: "reported"`.
- There are no frames in the future.

The API has no authentication. Add it before exposing this outside your network.
