import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema";

export type Db = BetterSQLite3Database<typeof schema>;

const migrationsFolder = join(process.cwd(), "drizzle");

function open(file: string): Db {
  const sqlite = new Database(file);
  if (file !== ":memory:") sqlite.pragma("journal_mode = WAL");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder });
  return db;
}

export function openTestDb(): Db {
  return open(":memory:");
}

let current: Db | undefined;

/** Lazy: opens (and migrates) on first use, so `next build` creates no file. */
export function getDb(): Db {
  if (!current) {
    const dir = process.env.FACTORY_DATA_DIR ?? "/data/factory";
    mkdirSync(dir, { recursive: true });
    current = open(join(dir, "factory.db"));
  }
  return current;
}

/** Test seam: swap the handle returned by getDb(); pass undefined to reset. */
export function setDbForTests(db: Db | undefined): void {
  current = db;
}

/** Sortable random id: 10 hex chars of ms time + 8 hex chars random (valid until year ~36000). */
export function newId(now = Date.now()): string {
  return now.toString(16).padStart(11, "0") + randomBytes(4).toString("hex");
}
