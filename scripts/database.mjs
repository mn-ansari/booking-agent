import fs from "node:fs";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const localRequire = createRequire(resolve(".local/verification/package.json"));
const { default: EmbeddedPostgres } = await import(
  pathToFileURL(localRequire.resolve("embedded-postgres"))
);
fs.mkdirSync(".local", { recursive: true });
const path = ".local/runtime.env";
if (!fs.existsSync(path)) {
  const password = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(
    path,
    "DATABASE_URL=postgresql://salon:" +
      password +
      "@127.0.0.1:55439/salondesk\n",
    { mode: 0o600 },
  );
}
const uri = new URL(
  fs
    .readFileSync(path, "utf8")
    .match(/^DATABASE_URL=(.+)$/m)[1]
    .trim(),
);
const db = new EmbeddedPostgres({
  databaseDir: ".local/postgres",
  user: "salon",
  password: uri.password,
  port: 55439,
  persistent: true,
  authMethod: "scram-sha-256",
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
  postgresFlags: ["-h", "127.0.0.1"],
});
if (!fs.existsSync(".local/postgres/PG_VERSION")) await db.initialise();
await db.start();
const client = db.getPgClient("postgres", "127.0.0.1");
await client.connect();
if (
  !(await client.query("SELECT 1 FROM pg_database WHERE datname='salondesk'"))
    .rowCount
)
  await client.query(
    "CREATE DATABASE salondesk WITH TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C'",
  );
await client.end();
process.on("SIGTERM", async () => {
  await db.stop();
  process.exit(0);
});
process.on("SIGINT", async () => {
  await db.stop();
  process.exit(0);
});
