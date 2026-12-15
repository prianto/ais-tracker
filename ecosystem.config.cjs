// PM2 config: pm2 start ecosystem.config.cjs
module.exports = {
  apps: [
    {
      name: "ais",
      script: "src/index.js",
      cwd: __dirname,
      node_args: "--env-file=.env",
      // keep 1: every extra instance would poll the AIS server again
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      // wait longer after repeated crashes, e.g. while the database is down
      exp_backoff_restart_delay: 1000,
      kill_timeout: 20000, // lets a running poll finish
      max_memory_restart: "300M",
      time: true, // timestamps in the logs
    },

    // Optional: delete old data every day at 01:00 (see RETENTION_MONTHS).
    // Uncomment (and add a comma above) only where old data may be removed.
    // It also runs once on "pm2 start".
    // , {
    //   name: 'ais-purge',
    //   script: 'scripts/purge.js',
    //   cwd: __dirname,
    //   node_args: '--env-file=.env',
    //   autorestart: false,
    //   cron_restart: '0 1 * * *',
    //   time: true
    // }
  ],
};
