/** 睡眠记录 */
import type { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { checkHm, die, f1, normSleep, num, str, today } from "./util.ts";

export type SleepRow = {
  date: string; sleep_at: string | null; wake_at: string | null;
  total_h: number | null; deep_h: number | null; rem_h: number | null;
  light_h: number | null; awake_cnt: number | null; efficiency: number | null;
  nap_min: number | null; nap_note: string | null;
  source: string | null; note: string | null;
};

export function upsertSleep(db: Database, r: Partial<SleepRow> & { date: string }) {
  const existing = db.query("SELECT * FROM sleep WHERE date = ?").get(r.date) as SleepRow | null;
  const merged: Record<string, unknown> = { ...(existing ?? {}) };

  // 冲突解决策略：如果已有本地记录且来源是手动录入 (manual / watch-shot)，而新写入来自云端 (mi_fitness)，优先保留本地人工录入的值
  const isCloudIncoming = r.source === "mi_fitness";
  const isLocalExisting = existing && (existing.source === "manual" || existing.source === "watch-shot");

  for (const [k, v] of Object.entries(r)) {
    if (v !== null && v !== undefined) {
      if (isCloudIncoming && isLocalExisting && existing![k as keyof SleepRow] !== null && existing![k as keyof SleepRow] !== undefined) {
        // 本地已有该字段且是人工填写的，保留本地，不被云端覆盖
        continue;
      }
      merged[k] = v;
    } else if (!isCloudIncoming) {
      // 显式传入 null 的非云端情况
      merged[k] = null;
    }
  }
  // 如果保留了本地优先，源标记保留或组合
  if (isCloudIncoming && isLocalExisting) {
    merged.source = existing!.source;
    if (r.note && !merged.note) merged.note = r.note;
  }
  merged.updated_at = new Date().toISOString();
  db.run(
    `INSERT INTO sleep (date, sleep_at, wake_at, total_h, deep_h, rem_h, light_h, awake_cnt, efficiency, nap_min, nap_note, source, note, updated_at)
     VALUES ($date,$sleep_at,$wake_at,$total_h,$deep_h,$rem_h,$light_h,$awake_cnt,$efficiency,$nap_min,$nap_note,$source,$note,$updated_at)
     ON CONFLICT(date) DO UPDATE SET
       sleep_at=excluded.sleep_at, wake_at=excluded.wake_at, total_h=excluded.total_h,
       deep_h=excluded.deep_h, rem_h=excluded.rem_h, light_h=excluded.light_h,
       awake_cnt=excluded.awake_cnt, efficiency=excluded.efficiency,
       nap_min=excluded.nap_min, nap_note=excluded.nap_note,
       source=excluded.source, note=excluded.note, updated_at=excluded.updated_at`,
    {
      $date: merged.date ?? r.date,
      $sleep_at: merged.sleep_at ?? null, $wake_at: merged.wake_at ?? null,
      $total_h: merged.total_h ?? null, $deep_h: merged.deep_h ?? null,
      $rem_h: merged.rem_h ?? null, $light_h: merged.light_h ?? null,
      $awake_cnt: merged.awake_cnt ?? null, $efficiency: merged.efficiency ?? null,
      $nap_min: merged.nap_min ?? null, $nap_note: merged.nap_note ?? null,
      $source: merged.source ?? "manual", $note: merged.note ?? null,
      $updated_at: merged.updated_at,
    } as Record<string, string | number | null>,
  );
  return getSleep(db, String(merged.date ?? r.date));
}

export function getSleep(db: Database, date: string): SleepRow | null {
  return (db.query("SELECT * FROM sleep WHERE date = ?").get(date) as SleepRow) ?? null;
}

export function listSleep(db: Database, days: number): SleepRow[] {
  return db.query("SELECT * FROM sleep ORDER BY date DESC LIMIT ?").all(days) as SleepRow[];
}

/** CLI: sleep add */
export function cmdSleepAdd(db: Database, o: Record<string, string | boolean>) {
  const date = str(o.date) ?? today();
  const total = num(o.total);
  const deep = num(o.deep);
  const nap = num(o.nap);
  if (total === null && !str(o.sleep) && !str(o.wake) && nap === null) {
    die("至少要给 --total / --sleep --wake / --nap 之一");
  }
  checkHm(str(o.sleep), "--sleep");
  checkHm(str(o.wake), "--wake");
  if (total !== null && (total <= 0 || total > 24)) die(`--total 超出范围（0~24h）：${total}`);
  if (deep !== null && (deep < 0 || (total !== null && deep > total))) {
    die(`--deep 不合法（不能为负，也不能大于总时长）：${deep}`);
  }
  if (nap !== null && (nap < 0 || nap > 1440)) die(`--nap 不合理（0~1440 分钟）：${nap}`);

  // 只写「本次显式给出的字段」：否则补录一个 --nap 会把已有的深睡/REM 清成 NULL
  const patch: Partial<SleepRow> & { date: string } = {
    date,
    source: str(o.source) ?? "manual",
  };
  if (total !== null) patch.total_h = total;
  if (deep !== null) patch.deep_h = deep;
  if (str(o.sleep)) patch.sleep_at = str(o.sleep)!;
  if (str(o.wake)) patch.wake_at = str(o.wake)!;
  if (num(o.rem) !== null) patch.rem_h = num(o.rem);
  if (num(o.light) !== null) patch.light_h = num(o.light);
  if (num(o.awake) !== null) patch.awake_cnt = num(o.awake);
  if (num(o.efficiency) !== null) patch.efficiency = num(o.efficiency);
  if (nap !== null) patch.nap_min = nap;
  if (str(o["nap-note"])) patch.nap_note = str(o["nap-note"])!;
  if (str(o.note)) patch.note = str(o.note)!;

  const row = upsertSleep(db, patch);
  const parts = [`${row.date} 睡眠已记录`];
  if (row.sleep_at || row.wake_at) parts.push(`${row.sleep_at ?? "—"} → ${row.wake_at ?? "—"}`);
  if (row.total_h !== null) parts.push(`总计 ${f1(row.total_h, "h")}`);
  if (row.deep_h !== null) parts.push(`深睡 ${f1(row.deep_h, "h")}`);
  if (row.awake_cnt !== null) parts.push(`觉醒 ${row.awake_cnt} 次`);
  if (row.nap_min !== null) parts.push(`小睡 ${row.nap_min}m${row.nap_note ? `（${row.nap_note}）` : ""}`);
  process.stdout.write(parts.join(" ｜ ") + "\n");
}

/** 小米健康桥接脚本目录（可用 MI_BRIDGE_DIR 覆盖，便于测试） */
const BRIDGE_DIR =
  process.env.MI_BRIDGE_DIR || `${process.env.HOME ?? "."}/.kawaii-health/mi_fitness_data_bridge`;

/**
 * 调用 Python 桥接脚本并取出末尾的 JSON 行。
 * - 60s 超时：桥接脚本卡死时不至于把整个 CLI 挂住
 * - exitCode != 0 且无输出 → 直接报错
 */
function runBridge(script: string, args: string[], timeoutMs = 60_000): any {
  const proc = Bun.spawnSync(["uv", "run", "python", `${BRIDGE_DIR}/${script}`, ...args], {
    cwd: BRIDGE_DIR,
    env: process.env,
    timeout: timeoutMs,
  });
  const out = proc.stdout.toString().trim();
  const err = proc.stderr.toString().trim();
  if (proc.exitCode !== 0 && !out) {
    die(`桥接脚本失败（exit ${proc.exitCode}）：${err || out}`);
  }
  const jsonLine = out
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.startsWith("{") && l.endsWith("}"));
  if (!jsonLine) die(`未找到有效 JSON 响应\n${err || out}`);
  try {
    return JSON.parse(jsonLine!);
  } catch (e) {
    die(`解析数据失败：${e}\n${jsonLine}`);
  }
}

/** CLI: sleep pull [--date YYYY-MM-DD] 从小米运动健康在线拉取 */
export function cmdSleepPull(db: Database, o: Record<string, string | boolean>) {
  const targetDate = str(o.date) ?? today();
  process.stdout.write(`正在从小米运动健康拉取 ${targetDate} 的睡眠数据...\n`);

  const data = runBridge("pull_sleep.py", [targetDate]);
  if (data.error) die(`小米运动健康返回错误：${data.error}`);
  if (!data.date) die(`小米运动健康响应缺少 date 字段：${JSON.stringify(data)}`);

  const row = upsertSleep(db, {
    date: data.date,
    sleep_at: data.sleep_at ?? null,
    wake_at: data.wake_at ?? null,
    total_h: data.total_h != null ? Number(data.total_h) : null,
    deep_h: data.deep_h != null ? Number(data.deep_h) : null,
    rem_h: data.rem_h != null ? Number(data.rem_h) : null,
    light_h: data.light_h != null ? Number(data.light_h) : null,
    awake_cnt: data.awake_cnt != null ? Number(data.awake_cnt) : null,
    source: data.source ?? "mi_fitness",
    note: data.score ? `睡眠得分: ${data.score}` : null,
  } as Partial<SleepRow> & { date: string });

  const parts = [`${row.date} 小米运动健康数据已同步入库`];
  if (row.sleep_at || row.wake_at) parts.push(`${row.sleep_at ?? "—"} → ${row.wake_at ?? "—"}`);
  if (row.total_h !== null) parts.push(`总计 ${f1(row.total_h, "h")}`);
  if (row.deep_h !== null) parts.push(`深睡 ${f1(row.deep_h, "h")}`);
  if (row.rem_h !== null) parts.push(`REM ${f1(row.rem_h, "h")}`);
  if (data.score) parts.push(`得分 ${data.score}`);
  process.stdout.write(parts.join(" ｜ ") + "\n");
}

/** CLI: query [--type all|steps|hr|sleep] [--date YYYY-MM-DD] [--json] 仅查询不入库 */
export function cmdMetricQuery(o: Record<string, string | boolean>) {
  const targetDate = str(o.date) ?? today();
  const queryType = str(o.type) ?? "all";

  const data = runBridge("query_metrics.py", [queryType, targetDate]);

  if (o.json) {
    process.stdout.write(JSON.stringify(data, null, 2) + "\n");
    return;
  }

  process.stdout.write(`📊 小米运动健康指标 [${data.date}]：\n`);
  if (data.activity) {
    process.stdout.write(`  🚶 步数：${data.activity.steps} 步 ｜ 距离：${Math.round(data.activity.distance_m)}m ｜ 活动消耗：${Math.round(data.activity.active_kcal)} kcal\n`);
  }
  if (data.heart_rate) {
    const hr = data.heart_rate;
    process.stdout.write(`  💓 心率：最新 ${hr.latest?.bpm ?? "—"} bpm (${hr.latest?.time ?? ""}) ｜ 均值 ${hr.avg ?? "—"} bpm (范围: ${hr.min}~${hr.max})\n`);
  }
  if (data.sleep) {
    const s = data.sleep;
    process.stdout.write(`  💤 睡眠：${s.sleep_at} → ${s.wake_at} (${s.total_h}h, 深睡 ${s.deep_h}h) ｜ 得分 ${s.score ?? "—"}\n`);
  }
  if (data.weight) {
    const w = data.weight;
    process.stdout.write(`  ⚖️ 体重：${w.weight_kg} kg ｜ BMI: ${w.bmi ?? "—"} (记录时间: ${w.date} ${w.time})\n`);
  }
}

/** CLI: sleep import --csv <旧 watch_sleep.csv> */
export function cmdSleepImport(db: Database, o: Record<string, string | boolean>) {
  const path = str(o.csv);
  if (!path) die("需要 --csv <path>");
  const text = readFileSync(path!, "utf8");
  const lines = text.trim().split(/\r?\n/);
  const head = lines.shift()!.split(",").map((s) => s.trim());
  const idx = (k: string) => head.indexOf(k);
  let n = 0;
  for (const line of lines) {
    if (!line.trim()) continue;
    const c = line.split(",");
    const date = c[idx("date")]?.trim();
    if (!date) continue;
    const numOrNull = (k: string) => {
      const v = c[idx(k)]?.trim();
      return v ? Number(v) : null;
    };
    upsertSleep(db, {
      date,
      sleep_at: c[idx("sleep_start")]?.trim() || null,
      wake_at: c[idx("wake_time")]?.trim() || null,
      total_h: numOrNull("total_h"), deep_h: numOrNull("deep_h"),
      awake_cnt: numOrNull("awake_cnt"),
      source: "watch-shot", note: c[idx("note")]?.trim() || null,
    } as Partial<SleepRow> & { date: string });
    n++;
  }
  process.stdout.write(`已导入 ${n} 天睡眠记录（源：${path}）\n`);
}

/** 供 report 用：把入睡时间归一化 */
export function sleepMinutes(r: SleepRow) {
  return { wake: r.wake_at ? normSleep(r.wake_at) : null, sleep: r.sleep_at ? normSleep(r.sleep_at) : null };
}
