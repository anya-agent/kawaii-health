#!/usr/bin/env bun
/** kawaii-health —— 睡眠 + 进食记录与周报（SQLite）
 *  用法：bun app.js <group> <cmd> [--key value]
 */
import { openDb } from "./src/db.ts";
import { cmdSleepAdd, cmdSleepImport, listSleep, cmdSleepPull, cmdMetricQuery } from "./src/sleep.ts";
import { cmdMealAdd, cmdMealImport, listMeals, cmdMealEdit, cmdMealRm } from "./src/meal.ts";
import { buildReportData, renderReport } from "./src/report.ts";
import { die, checkHm, num, parseArgs, str } from "./src/util.ts";

const HELP = `kawaii-health —— 睡眠 + 进食记录与周报

  bun app.js sleep add --date 2026-09-28 --sleep 05:45 --wake 09:00 --total 3.2 --deep 0.9 --awake 0 [--note "被叫醒"]
  bun app.js sleep pull [--date 2026-09-29]     # 在线从小米运动健康拉取并入库（本地优先合并）
  bun app.js sleep import --csv /path/watch_sleep.csv
  bun app.js sleep list [--days 14]

  bun app.js query [--type all|steps|hr|sleep] [--date 2026-10-01] [--json] # 实时查小米运动健康指标（不入库）

  bun app.js meal add --date 2026-09-28 --meal 午餐 --dishes "韭黄鸡蛋,青椒木耳炒猪心" --kcal 1290 --protein 55 [--salt 0-4|很低|较低|一般|较高|很高] [--price 7.5] [--time 12:40] [--place 食堂]
  bun app.js meal edit --id 42 [--dishes "新菜名"] [--price 10] [--kcal 600] [--protein 25]
  bun app.js meal rm --id 42
  bun app.js meal import --jsonl /path/food_log.jsonl
  bun app.js meal list [--days 14]

  bun app.js report [--days 7] [--json]

环境变量：HEALTH_DB 覆盖数据库路径（默认 /opt/data/workspace/anya/.data/health.db）
`;

function main() {
  const argv = process.argv.slice(2);
  if (!argv.length || argv[0] === "-h" || argv[0] === "--help") {
    process.stdout.write(HELP);
    return;
  }
  const { positional, opts } = parseArgs(argv);
  const [group, cmd] = positional;
  const db = openDb();

  if (group === "query" || group === "metric") {
    return void cmdMetricQuery(opts);
  }

  if (group === "report" || group === "week") {
    const days = num(opts.days as any) ?? (group === "week" ? 7 : 7);
    const data = buildReportData(db, days!);
    process.stdout.write(opts.json ? JSON.stringify(data, null, 2) + "\n" : renderReport(data) + "\n");
    return;
  }

  if (group === "sleep") {
    if (cmd === "add") {
      checkHm(str(opts.sleep), "--sleep");
      checkHm(str(opts.wake), "--wake");
      return void cmdSleepAdd(db, opts);
    }
    if (cmd === "pull") return void cmdSleepPull(db, opts);
    if (cmd === "import") return void cmdSleepImport(db, opts);
    if (cmd === "list") {
      const days = num(opts.days as any) ?? 14;
      const rows = listSleep(db, days!);
      if (!rows.length) return void process.stdout.write("（无睡眠记录）\n");
      for (const r of rows) {
        process.stdout.write(
          `${r.date}  入睡 ${r.sleep_at ?? "—"}  起床 ${r.wake_at ?? "—"}  时长 ${r.total_h ?? "—"}h  深睡 ${r.deep_h ?? "—"}h  觉醒 ${r.awake_cnt ?? "—"}  [${r.source ?? "?"}]\n`);
      }
      return;
    }
    die(`未知子命令 sleep ${cmd ?? ""}\n${HELP}`);
  }

  if (group === "meal") {
    if (cmd === "add") {
      checkHm(str(opts.time), "--time");
      return void cmdMealAdd(db, opts);
    }
    if (cmd === "edit" || cmd === "update") {
      checkHm(str(opts.time), "--time");
      return void cmdMealEdit(db, opts);
    }
    if (cmd === "rm" || cmd === "del" || cmd === "delete") {
      return void cmdMealRm(db, opts);
    }
    if (cmd === "import") return void cmdMealImport(db, opts);
    if (cmd === "list") {
      const days = num(opts.days as any) ?? 14;
      const rows = listMeals(db, days!);
      if (!rows.length) return void process.stdout.write("（无进食记录）\n");
      for (const r of rows) {
        const extra = [
          r.kcal ? `${r.kcal} kcal` : null,
          r.protein_g ? `${r.protein_g}g 蛋白` : null,
          r.salt !== null && r.salt !== undefined ? `钠${["很低","较低","一般","较高","很高"][r.salt]}` : null,
          r.price !== null && r.price !== undefined ? `¥${r.price}` : null,
        ].filter(Boolean).join(" ");
        process.stdout.write(
          `#${r.id}  ${r.date} ${r.meal}  ${r.time ?? "—"}  ${r.dishes ?? ""}${extra ? "  " + extra : ""}\n`);
      }
      return;
    }
    die(`未知子命令 meal ${cmd ?? ""}\n${HELP}`);
  }

  if (group === "init") {
    process.stdout.write("数据库已就绪：" + (process.env.HEALTH_DB ?? "/opt/data/workspace/anya/.data/health.db") + "\n");
    return;
  }

  die(`未知命令 ${group}\n${HELP}`);
}

main();
