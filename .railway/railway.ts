import { defineRailway, github, project, service, volume } from "railway/iac";

export default defineRailway(() => {
  const data = volume("attendx-data", {
    region: "asia-southeast1-eqsg3a",
    sizeMB: 1024
  });

  const api = service("attendx-api", {
    source: github("pheonix2008-cpu/ATTENDX", { branch: "master" }),
    build: "npm ci",
    start: "npm start",
    healthcheck: "/api/health",
    volumeMounts: {
      "/data": { ...data, backupSchedules: ["DAILY"] }
    },
    env: {
      NODE_ENV: "production",
      DATABASE_PATH: "/data/attendx.db",
      SESSION_SECRET: { generator: "${{secret(64)}}", isSealed: true },
      CORS_ORIGIN: "https://attendx-gilt.vercel.app",
      FRONTEND_URL: "https://attendx-gilt.vercel.app",
      PASSWORD_RESET_URL: "https://attendx-gilt.vercel.app/reset-password"
    }
  });

  return project("attendx", { resources: [api, data] });
});
