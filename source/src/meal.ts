/** 进食记录 */
import type { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { die, num, shiftDays, str, today } from "./util.ts";

export type MealRow = {
  id?: number; date: string; meal: string; time: string | null;
  dishes: string | null; kcal: number | null; protein_g: number | null;
  salt?: number | null; place: string | null; note: string | null;
};

/** 钠档位：用户凭口感估档，不追求精确 mg */
export const SALT_LABEL = ["很低", "较低", "一般", "较高", "很高"] as const;
/** 每档折算钠（mg）——用于日累计，仅作量级参考 */
export const SALT_MG = [50, 200, 450, 800, 1200] as const;

/** 解析 --salt：支持 0~4 或 很低|较低|一般|较高|很高 */
export function parseSalt(v: string | boolean | undefined): number | null {
  if (v === undefined) return null;
  const s = String(v).trim();
  if (/^[0-4]$/.test(s)) return Number(s);
  const i = (SALT_LABEL as readonly string[]).indexOf(s);
  if (i >= 0) return i;
  die(`--salt 只支持 0~4 或 很低|较低|一般|较高|很高：${s}`);
}

export function addMeal(db: Database, r: MealRow) {
  db.run(
    `INSERT INTO meal (date, meal, time, dishes, kcal, protein_g, salt, price, place, note, created_at)
     VALUES ($date,$meal,$time,$dishes,$kcal,$protein_g,$salt,$price,$place,$note,$created_at)
     ON CONFLICT(date, meal, dishes) DO UPDATE SET
       time=COALESCE(excluded.time, meal.time), kcal=COALESCE(excluded.kcal, meal.kcal),
       protein_g=COALESCE(excluded.protein_g, meal.protein_g),
       salt=COALESCE(excluded.salt, meal.salt),
       price=COALESCE(excluded.price, meal.price),
       place=COALESCE(excluded.place, meal.place), note=COALESCE(excluded.note, meal.note)`,
    {
      $date: r.date, $meal: r.meal, $time: r.time ?? null, $dishes: r.dishes ?? null,
      $kcal: r.kcal ?? null, $protein_g: r.protein_g ?? null, $salt: r.salt ?? null, $price: r.price ?? null,
      $place: r.place ?? null, $note: r.note ?? null, $created_at: new Date().toISOString(),
    } as Record<string, string | number | null>,
  );
  return r;
}

export function listMeals(db: Database, days: number): MealRow[] {
  // 用本地时区算下界：SQLite 的 date('now') 是 UTC，凌晨 0~8 点会漂到前一天
  const n = Number.isFinite(days) && days > 0 ? Math.floor(days) : 1;
  const since = shiftDays(today(), -n);
  return db.query(
    `SELECT * FROM meal WHERE date >= ? ORDER BY date DESC, id DESC`,
  ).all(since) as MealRow[];
}

/** CLI: meal edit --id <id> [--dishes ...] [--kcal ...] [--protein ...] [--price ...] [--meal ...] [--note ...] [--place ...] [--date ...] */
export function cmdMealEdit(db: Database, o: Record<string, string | boolean>) {
  const id = num(o.id);
  if (!id) die("需要 --id <记录ID>");
  const existing = db.query("SELECT * FROM meal WHERE id = ?").get(id) as MealRow | null;
  if (!existing) die(`未找到 ID 为 ${id} 的进食记录`);

  const sets: string[] = [];
  const params: Record<string, string | number | null> = { $id: id };

  if (o.dishes !== undefined) { sets.push("dishes = $dishes"); params.$dishes = str(o.dishes) ?? null; }
  if (o.meal !== undefined) { sets.push("meal = $meal"); params.$meal = str(o.meal) ?? null; }
  if (o.date !== undefined) { sets.push("date = $date"); params.$date = str(o.date) ?? null; }
  if (o.time !== undefined) { sets.push("time = $time"); params.$time = str(o.time) ?? null; }
  if (o.kcal !== undefined) { sets.push("kcal = $kcal"); params.$kcal = num(o.kcal); }
  if (o.protein !== undefined) { sets.push("protein_g = $protein_g"); params.$protein_g = num(o.protein); }
  if (o.price !== undefined || o.cost !== undefined) {
    sets.push("price = $price");
    params.$price = num(o.price ?? o.cost);
  }
  if (o.salt !== undefined) { sets.push("salt = $salt"); params.$salt = parseSalt(o.salt); }
  if (o.place !== undefined) { sets.push("place = $place"); params.$place = str(o.place) ?? null; }
  if (o.note !== undefined) { sets.push("note = $note"); params.$note = str(o.note) ?? null; }

  if (!sets.length) die("未提供任何要修改的字段（支持 --dishes, --kcal, --protein, --salt, --price, --meal, --date, --time, --place, --note）");

  db.run(`UPDATE meal SET ${sets.join(", ")} WHERE id = $id`, params as any);
  const updated = db.query("SELECT * FROM meal WHERE id = ?").get(id) as MealRow;
  const extra = [
    updated.kcal !== null ? `${updated.kcal} kcal` : null,
    updated.protein_g !== null ? `蛋白 ${updated.protein_g}g` : null,
    updated.salt !== null && updated.salt !== undefined ? `钠 ${SALT_LABEL[updated.salt] ?? updated.salt}` : null,
    updated.price !== null && updated.price !== undefined ? `¥${updated.price}` : null,
  ].filter(Boolean).join(" ｜ ");
  process.stdout.write(`已更新 ID ${id} (${updated.date} ${updated.meal})：${updated.dishes}${extra ? " ｜ " + extra : ""}\n`);
}

/** CLI: meal rm --id <id> */
export function cmdMealRm(db: Database, o: Record<string, string | boolean>) {
  const id = num(o.id);
  if (!id) die("需要 --id <记录ID>");
  const existing = db.query("SELECT * FROM meal WHERE id = ?").get(id) as MealRow | null;
  if (!existing) die(`未找到 ID 为 ${id} 的进食记录`);

  db.run("DELETE FROM meal WHERE id = ?", [id]);
  process.stdout.write(`已删除 ID ${id} (${existing.date} ${existing.meal}：${existing.dishes})\n`);
}

/** 每餐的次数 / 每日顿数等聚合 */
export function mealsByDate(db: Database, since: string): Map<string, MealRow[]> {
  const rows = db.query("SELECT * FROM meal WHERE date >= ? ORDER BY date, time").all(since) as MealRow[];
  const m = new Map<string, MealRow[]>();
  for (const r of rows) {
    if (!m.has(r.date)) m.set(r.date, []);
    m.get(r.date)!.push(r);
  }
  return m;
}

/** CLI: meal add */
export function cmdMealAdd(db: Database, o: Record<string, string | boolean>) {
  const dishes = str(o.dishes);
  const meal = str(o.meal);
  if (!meal) die("需要 --meal 早餐|午餐|晚餐|加餐");
  if (!dishes) die("需要 --dishes \"菜品1,菜品2\"");
  const date = str(o.date) ?? today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) die(`--date 格式应为 YYYY-MM-DD：${date}`);
  const kcal = num(o.kcal), protein = num(o.protein), price = num(o.price ?? o.cost);
  const salt = parseSalt(o.salt);
  if (kcal !== null && (kcal < 0 || kcal > 5000)) die(`--kcal 不合理（0~5000）：${kcal}`);
  if (protein !== null && (protein < 0 || protein > 500)) die(`--protein 不合理（0~500g）：${protein}`);
  if (price !== null && (price < 0 || price > 10000)) die(`--price 不合理（0~10000 元）：${price}`);
  const r: MealRow = {
    date,
    meal: meal!, dishes: dishes!,
    time: str(o.time) ?? null,
    kcal, protein_g: protein, salt,
    price,
    place: str(o.place) ?? null, note: str(o.note) ?? null,
  };
  addMeal(db, r);
  const extra = [
    r.kcal !== null ? `${r.kcal} kcal` : null,
    r.protein_g !== null ? `蛋白 ${r.protein_g}g` : null,
    r.salt !== null && r.salt !== undefined ? `钠 ${SALT_LABEL[r.salt]}` : null,
    r.price !== null && r.price !== undefined ? `¥${r.price}` : null,
  ].filter(Boolean).join(" ｜ ");
  process.stdout.write(`已记录 ${r.date} ${r.meal}：${r.dishes}${extra ? " ｜ " + extra : ""}\n`);
}

/** CLI: meal import --jsonl <旧 food_log.jsonl> */
export function cmdMealImport(db: Database, o: Record<string, string | boolean>) {
  const path = str(o.jsonl);
  if (!path) die("需要 --jsonl <path>");
  const lines = readFileSync(path!, "utf8").trim().split(/\r?\n/).filter(Boolean);
  let n = 0;
  for (const line of lines) {
    let j: any;
    try { j = JSON.parse(line); } catch { continue; }
    const dishes = Array.isArray(j.dishes) ? j.dishes.join("、") : (j.dishes ?? "");
    addMeal(db, {
      date: j.date, meal: j.meal ?? "未标注", time: j.time ?? null, dishes,
      kcal: typeof j.est_kcal_with_rice === "number" ? j.est_kcal_with_rice
        : (typeof j.est_kcal === "number" ? j.est_kcal : null),
      protein_g: typeof j.protein_g_est === "number" ? j.protein_g_est : null,
      place: j.source ?? null, note: j.note ?? null,
    });
    n++;
    for (const pre of (j.pre_meal_today ?? [])) {
      addMeal(db, {
        date: j.date, meal: "加餐", time: pre.time ?? null,
        dishes: pre.item ?? "未标注", kcal: typeof pre.est_kcal === "number" ? pre.est_kcal : null,
        place: null, note: "由旧日志导入",
      });
      n++;
    }
  }
  process.stdout.write(`已导入 ${n} 条进食记录（源：${path}）\n`);
}
