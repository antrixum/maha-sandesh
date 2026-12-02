module.exports = {
  apps: [
    {
      name: "gov-server",
      script: "dist/index.js",
      // Important: WhatsApp Web session & scraper cron must run as a single instance
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      max_memory_restart: "1G",
      env: {
        NODE_ENV: "production",
        LOG_LEVEL: "info",
      },
    },
  ],
};
