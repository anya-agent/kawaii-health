/** 通用工具：日期、参数解析、格式化 */

export const TZ = process.env.TZ || "Asia/Shanghai";

/** 今天（本地时区）YYYY-MM-DD */
export function today(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: TZ });
}

/** 某个日期偏移 N 天 */
export function shiftDays(date: string, delta: number): string {
  const d = new Date(date + "T12:00:00");
  d.setDate(d.getDate() + delta);
  return d.toLocaleDateString("sv-SE", { timeZone: TZ });
}

/** "HH:MM" → 分钟数；非法（时>23 / 分>59 / 格式错）返回 null */
export function hm2min(v?: string | null): number | null {
  if (!v) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** 校验时间串，非法直接退出（CLI 入口用） */
export function checkHm(v: string | undefined, label: string): void {
  if (v === undefined) return;
  if (hm2min(v) === null) die(`${label} 不是合法时间（HH:MM，24 小时制）：${v}`);
}

/** 起床时间：同一天内直接用原始分钟（不做跨夜归一化） */
export function wakeMin(v?: string | null): number | null {
  return hm2min(v);
}

/** 分钟数 → "HH:MM" */
export function min2hm(v: number | null): string {
  if (v === null || Number.isNaN(v)) return "—";
  const x = ((Math.round(v) % 1440) + 1440) % 1440;
  return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
}

/** 入睡时间归一化：< 12:00 视为跨夜 → +24h，便于跨日比较 */
export function normSleep(v?: string | null): number | null {
  const m = hm2min(v);
  if (m === null) return null;
  return m < 720 ? m + 1440 : m;
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function mean(xs: number[]): number | null {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

/** 皮尔逊相关系数；样本不足返回 null */
export function pearson(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  const mx = mean(xs.slice(0, n))!, my = mean(ys.slice(0, n))!;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    const a = xs[i] - mx, b = ys[i] - my;
    num += a * b; dx += a * a; dy += b * b;
  }
  if (dx === 0 || dy === 0) return null;
  return num / Math.sqrt(dx * dy);
}

export function pstdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs)!;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
}

export function f1(v: number | null, suffix = ""): string {
  return v === null ? "—" : v.toFixed(1) + suffix;
}

/** 极简参数解析：--key value / --flag / -k value
 *  注意：`-12` / `-0.5` 这类负数（如 --nap -30）要当值，不能当 flag */
export function parseArgs(argv: string[]) {
  const positional: string[] = [];
  const opts: Record<string, string | boolean> = {};
  const isNegNumber = (s: string | undefined) => !!s && /^-\d/.test(s);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || (next.startsWith("-") && !isNegNumber(next))) opts[key] = true;
      else { opts[key] = next; i++; }
    } else if (a.startsWith("-") && a.length === 2) {
      const next = argv[i + 1];
      if (next === undefined || (next.startsWith("-") && !isNegNumber(next))) opts[a.slice(1)] = true;
      else { opts[a.slice(1)] = next; i++; }
    } else positional.push(a);
  }
  return { positional, opts };
}

export function str(v: string | boolean | undefined): string | undefined {
  return typeof v === "string" ? v : undefined;
}

export function num(v: string | boolean | undefined): number | null {
  if (typeof v !== "string") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function die(msg: string): never {
  process.stderr.write(msg.endsWith("\n") ? msg : msg + "\n");
  process.exit(1);
}
