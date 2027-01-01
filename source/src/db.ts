/** SQLite 层：schema + 打开连接（bun:sqlite，零依赖） */
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { homedir } from "node:os";

export const DEFAULT_DB = `${homedir()}/.kawaii-health/health.db`;

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS sleep (
  date       TEXT PRIMARY KEY,   -- 起床日（YYYY-MM-DD）
  sleep_at   TEXT,               -- 入睡时间 HH:MM
  wake_at    TEXT,               -- 起床时间 HH:MM
  total_h    REAL,               -- 总睡眠（小时）
  deep_h     REAL,
  rem_h      REAL,
  light_h    REAL,
  awake_cnt  INTEGER,
  efficiency REAL,               -- 睡眠效率 %
  nap_min    INTEGER,            -- 白天小睡分钟数（合计）
  nap_note   TEXT,               -- 小睡时段说明，如 "15:47-16:27"
  source     TEXT,               -- manual | watch-shot | watch-auto
  note       TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS meal (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  date       TEXT NOT NULL,
  meal       TEXT NOT NULL,      -- 早餐/午餐/晚餐/加餐
  time       TEXT,
  dishes     TEXT,               -- 逗号分隔的菜品
  kcal       REAL,
  protein_g  REAL,
  salt       INTEGER,            -- 钠档位 0很低 1较低 2一般 3较高 4很高（感觉估档，非精确mg）
  price      REAL,               -- 花费金额（元）
  place      TEXT,               -- 食堂/宿舍/外卖
  note       TEXT,
  created_at TEXT,
  UNIQUE(date, meal, dishes)
);

CREATE INDEX IF NOT EXISTS idx_meal_date ON meal(date);
`;

export function openDb(path = process.env.HEALTH_DB || DEFAULT_DB): Database {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  // cron 与 agent 可能同时写：拿不到锁时等 3s 再报 BUSY，而不是立刻失败
  db.exec("PRAGMA busy_timeout = 3000;");
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

/** 轻量迁移：老库补列（幂等） */
function ensureColumn(db: Database, table: string, col: string, decl: string) {
  const cols = db.query(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${decl}`);
}

function migrate(db: Database) {
  ensureColumn(db, "sleep", "nap_min", "INTEGER");
  ensureColumn(db, "sleep", "nap_note", "TEXT");
  ensureColumn(db, "meal", "price", "REAL");
  ensureColumn(db, "meal", "salt", "INTEGER");
}
