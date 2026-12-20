/** 周报 / 月报：睡眠 + 进食，并做「起床时间 ↔ 进食顿数」的关联分析 */
import type { Database } from "bun:sqlite";
import { listSleep, type SleepRow } from "./sleep.ts";
import type { MealRow } from "./meal.ts";
import { mealsByDate, SALT_MG, SALT_LABEL } from "./meal.ts";
import {
  f1, hm2min, mean, median, min2hm, normSleep, pearson, pstdev, shiftDays, today, wakeMin as wakeMinutes,
} from "./util.ts";

export const TARGET_WAKE = "09:30";   // 目标起床时间（可改）
export const TARGET_KCAL = 2100;      // 21 岁男性日常需求中值（糙算）
const WD = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function weekday(date: string): string {
  return WD[new Date(date + "T12:00:00").getDay()];
}

export type ReportData = ReturnType<typeof buildReportData>;

export function buildReportData(db: Database, days: number) {
  const from = shiftDays(today(), -days + 1);
  const sleepRows: SleepRow[] = (listSleep(db, days * 2))
    .filter((r) => r.date >= from).sort((a, b) => a.date.localeCompare(b.date));
  const meals = mealsByDate(db, from);

  const dates = Array.from(new Set([...sleepRows.map((r) => r.date), ...meals.keys()])).sort();

  const perDay = dates.map((d) => {
    const s = sleepRows.find((r) => r.date === d) ?? null;
    const ms = meals.get(d) ?? [];
    const kcal = ms.reduce((a, m) => a + (m.kcal ?? 0), 0) || null;
    const protein = ms.reduce((a, m) => a + (m.protein_g ?? 0), 0) || null;
    const cost = ms.reduce((a, m) => a + (m.price ?? 0), 0) || (ms.some(m => m.price !== null && m.price !== undefined) ? 0 : null);
    const times = ms.map((m) => hm2min(m.time)).filter((x): x is number => x !== null);
    // 钠：按档位折算（仅量级），高钠档 >= 3
    const saltMs = ms.filter((m) => m.salt !== null && m.salt !== undefined);
    const saltMg = saltMs.length ? saltMs.reduce((a, m) => a + SALT_MG[m.salt!], 0) : null;
    const highSalt = saltMs.filter((m) => m.salt! >= 3).length;
    const lateHighSalt = saltMs.filter((m) => {
      if (m.salt! < 3) return false;
      const t = hm2min(m.time);
      if (t === null) return false;
      return t >= 22 * 60 || t < 4 * 60;   // 22:00 后或凌晨 4 点前
    }).length;
    return {
      date: d, sleep: s,
      wakeMin: s?.wake_at ? wakeMinutes(s.wake_at) : null,
      sleepMin: s?.sleep_at ? normSleep(s.sleep_at) : null,
      nap: s?.nap_min ?? null,
      napNote: s?.nap_note ?? null,
      meals: ms.length, firstMeal: times.length ? min2hm(Math.min(...times)) : null,
      lastMeal: times.length ? min2hm(Math.max(...times)) : null,
      kcal, protein, cost, saltMg, highSalt, lateHighSalt,
    };
  });

  const wakeMins = perDay.map((d) => d.wakeMin).filter((x): x is number => x !== null);
  const sleepMins = perDay.map((d) => d.sleepMin).filter((x): x is number => x !== null);
  const totals = perDay.map((d) => d.sleep?.total_h).filter((x): x is number => typeof x === "number");
  const kcalList = perDay.map((d) => d.kcal).filter((x): x is number => x !== null);
  const mealCounts = perDay.map((d) => d.meals).filter((x) => x > 0);
  const deeps = perDay.map((d) => d.sleep?.deep_h).filter((x): x is number => typeof x === "number");
  const naps = perDay.map((d) => d.nap).filter((x): x is number => typeof x === "number" && x > 0);
  const costList = perDay.map((d) => d.cost).filter((x): x is number => x !== null);
  const saltList = perDay.map((d) => d.saltMg).filter((x): x is number => x !== null);
  const highSaltTotal = perDay.reduce((a, d) => a + d.highSalt, 0);
  const lateHighSaltTotal = perDay.reduce((a, d) => a + d.lateHighSalt, 0);
  const totalCost = costList.reduce((a, b) => a + b, 0);

  // 关联：起床时间（分钟）↔ 当日进食顿数
  const pairs = perDay.filter((d) => d.wakeMin !== null && d.meals > 0);
  const corr = pearson(pairs.map((d) => d.wakeMin!), pairs.map((d) => d.meals));

  return {
    range: { from, to: today(), days },
    perDay,
    stats: {
      wakeMedian: median(wakeMins), wakeSd: pstdev(wakeMins),
      sleepMedian: median(sleepMins),
      totalMedian: median(totals), deepMedian: median(deeps),
      napMedian: median(naps), napDays: naps.length,
      kcalMedian: median(kcalList), kcalMean: mean(kcalList),
      mealsMedian: median(mealCounts),
      costMedian: median(costList), costMean: mean(costList),
      totalCost: costList.length ? totalCost : null,
      saltAvg: saltList.length ? mean(saltList) : null,
      saltDays: saltList.length,
      highSaltTotal, lateHighSaltTotal,
      targetWake: TARGET_WAKE, targetKcal: TARGET_KCAL,
      gapToTargetMin: median(wakeMins) !== null ? median(wakeMins)! - hm2min(TARGET_WAKE)! : null,
      wakeVsMealsCorr: corr, corrSamples: pairs.length,
    },
  };
}

export function renderReport(data: ReportData): string {
  const L: string[] = [];
  const { range, perDay, stats } = data;
  L.push(`📊 健康周报 ${range.from} ~ ${range.to}`);
  L.push("");
  L.push("【睡眠】");
  L.push("日期        入睡    起床     时长   深睡   觉醒  小睡");
  L.push("─".repeat(48));
  for (const d of perDay) {
    const s = d.sleep;
    if (!s && !d.meals) continue;
    L.push(
      `${d.date} ${weekday(d.date)}  ` +
      `${(s?.sleep_at ?? "—").padStart(5)}   ${(s?.wake_at ?? "—").padStart(5)}   ` +
      `${(s?.total_h !== null && s?.total_h !== undefined ? f1(s.total_h, "h") : "—").padStart(5)}  ` +
      `${(s?.deep_h !== null && s?.deep_h !== undefined ? f1(s.deep_h, "h") : "—").padStart(5)}  ` +
      `${(s?.awake_cnt ?? "—").toString().padStart(3)}  ` +
      `${d.nap !== null && d.nap !== undefined ? d.nap + "m" : "—"}`.padStart(0),
    );
  }
  if (!perDay.some((d) => d.sleep)) L.push("（暂无睡眠数据：发手环截图入库）");
  L.push("");
  L.push("【进食】");
  L.push("日期        顿数   首餐   末餐   估算热量   蛋白   花费");
  L.push("─".repeat(55));
  for (const d of perDay) {
    if (d.meals === 0) continue;
    L.push(
      `${d.date} ${weekday(d.date)}  ${String(d.meals).padStart(3)}   ` +
      `${(d.firstMeal ?? "—").padStart(5)}  ${(d.lastMeal ?? "—").padStart(5)}   ` +
      `${(d.kcal !== null ? d.kcal + " kcal" : "—").padStart(9)}   ` +
      `${(d.protein !== null ? d.protein + "g" : "—").padEnd(6)} ` +
      `${d.cost !== null ? "¥" + d.cost.toFixed(1) : "—"}`,
    );
  }
  if (!perDay.some((d) => d.meals > 0)) L.push("（暂无进食数据：发食堂照片/菜品名入库）");
  L.push("");
  L.push("【钠负荷】口感估档折算，仅作量级参考");
  L.push("日期        折算钠    高钠餐   睡前高钠");
  L.push("─".repeat(40));
  let saltRows = 0;
  for (const d of perDay) {
    if (d.saltMg === null) continue;
    saltRows++;
    L.push(
      `${d.date} ${weekday(d.date)}  ${(d.saltMg + "mg").padStart(7)}   ` +
      `${String(d.highSalt).padStart(4)}     ${String(d.lateHighSalt).padStart(4)}`,
    );
  }
  if (!saltRows) L.push("（暂无钠档数据：meal add 时加 --salt 很低|较低|一般|较高|很高）");
  L.push("");
  L.push("【统计】");
  const bits: string[] = [];
  if (stats.wakeMedian !== null) bits.push(`起床中位数 ${min2hm(stats.wakeMedian)}（波动 ±${(stats.wakeSd / 60).toFixed(1)}h）`);
  if (stats.sleepMedian !== null) bits.push(`入睡中位数 ${min2hm(stats.sleepMedian)}`);
  if (stats.totalMedian !== null) bits.push(`睡眠中位数 ${f1(stats.totalMedian, "h")}`);
  if (stats.deepMedian !== null) bits.push(`深睡中位数 ${f1(stats.deepMedian, "h")}`);
  if (stats.napMedian !== null) bits.push(`小睡中位数 ${stats.napMedian}m（${stats.napDays} 天有小睡）`);
  L.push(bits.length ? bits.join(" ｜ ") : "（数据不足）");

  const bits2: string[] = [];
  if (stats.mealsMedian !== null) bits2.push(`每日顿数中位数 ${stats.mealsMedian}`);
  if (stats.kcalMedian !== null) bits2.push(`日热量中位数 ${stats.kcalMedian} kcal（目标 ${stats.targetKcal}）`);
  if (stats.totalCost !== null) bits2.push(`期间总餐费 ¥${stats.totalCost.toFixed(1)}（日均 ¥${(stats.totalCost / (stats.costMedian !== null ? perDay.filter(d => d.cost !== null).length : 1)).toFixed(1)}）`);
  if (stats.saltAvg !== null) {
    const tone = stats.saltAvg > 2000 ? "⚠️ 超 WHO 建议" : "在建议内";
    bits2.push(`日均折算钠 ~${Math.round(stats.saltAvg)}mg（${tone}，n=${stats.saltDays} 天）｜高钠餐 ${stats.highSaltTotal} 次，其中睡前 ${stats.lateHighSaltTotal} 次`);
  }
  if (bits2.length) L.push(bits2.join(" ｜ "));

  if (stats.gapToTargetMin !== null) {
    const g = stats.gapToTargetMin;
    L.push(g > 0
      ? `距目标起床 ${stats.targetWake} 还差 ${(g / 60).toFixed(1)} 小时（当前更晚）`
      : `已比目标起床 ${stats.targetWake} 早 ${(-g / 60).toFixed(1)} 小时 🎉`);
  }
  if (stats.wakeVsMealsCorr !== null) {
    const c = stats.wakeVsMealsCorr;
    const dir = Math.abs(c) < 0.3 ? "基本无关" : c < 0 ? "负相关（起得越晚，吃得越少）" : "正相关";
    L.push(`关联分析：起床时间 ↔ 进食顿数 r = ${c.toFixed(2)}（${dir}，n=${stats.corrSamples}）`);
  }
  L.push("");
  L.push("口径：睡眠=手环/截图数据；进食顿数按当天记录条数；热量为估算（照片误差 20-40%，看趋势即可）");
  L.push(`钠档：${SALT_LABEL.map((s, i) => `${i}=${s}`).join(" ")}；折算 ${SALT_MG.map((v, i) => SALT_LABEL[i] + v).join("/")}mg；日建议 <2000mg`);
  return L.join("\n");
}
