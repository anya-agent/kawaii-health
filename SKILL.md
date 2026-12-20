---
name: kawaii-health
description: "记录并统计睡眠与进食，输出周报与关联分析。"
---

# kawaii-health

睡眠 + 进食的统一记录与统计。数据落 SQLite，一条命令出周报（含「起床时间 ↔ 进食顿数」关联分析）。

## 何时用

- Korin 发来**手环/健康 App 的睡眠截图** → 读出数字后调 `sleep add` 入库
- Korin 说了**今天吃了什么**（或发食堂照片）→ 调 `meal add` 入库
- 要**周报/月报/趋势**、要看「晚睡是不是导致漏餐」→ 调 `report`

设计原则（2026-09-28 定的）：**人的动作最少，机器的活最多**。
不用打卡 App——他发截图/说一句菜名就够，提取和统计由 skill 做。

## 调用方式

```bash
# 睡眠
./app sleep add --date 2026-09-28 --sleep 05:45 --wake 09:00 \
    --total 3.2 --deep 0.9 --rem 0.6 --awake 0 --efficiency 93 \
    --source watch-shot --note "被宿舍排查叫醒"
./app sleep pull [--date 2026-09-29]     # 在线从小米运动健康拉取并入库（本地优先合并，不覆盖手工修正）
./app sleep add --date 2026-09-28 --nap 40 --nap-note "15:47-16:27"   # 白天小睡（可单独更新）
./app sleep import --csv /path/watch_sleep.csv     # 批量导入旧 CSV
./app sleep list [--days 14]

# 在线查询指标（不入库，只查看）
./app query [--type all|steps|hr|sleep] [--date 2026-10-01] [--json]

# 进食
./app meal add --date 2026-09-28 --meal 午餐 \
    --dishes "韭黄鸡蛋,青椒木耳炒猪心,凉拌菠菜,蘑菇炒肉" \
    --time 12:40 --kcal 1290 --protein 55 --salt 一般 --price 7.5 --place 食堂
./app meal edit --id 42 [--dishes "新菜名"] [--price 10] [--kcal 600] [--protein 25] [--note "备注"]
./app meal rm --id 42
./app meal import --jsonl /path/food_log.jsonl
./app meal list [--days 14]

# 报表
./app report [--days 7] [--json]
```

- `--date` 省略时默认今天；`sleep add`/`meal add` 都走 **upsert**（同一天同一餐重复写会覆盖，不产生重复行）
- 时间一律 `HH:MM` 24 小时制，非法值直接报错退出
- 结果走 stdout，错误走 stderr + 非零退出码

## 参数

睡眠：`--date --sleep --wake --total --deep --rem --light --awake --efficiency --nap --nap-note --source --note`
进食：`--date --meal(早餐|午餐|晚餐|加餐) --dishes(逗号分隔) --time --kcal --protein --salt --price(或--cost) --place --note`
报表：`--days`（默认 7）、`--json`

## 数据与口径

- 数据库：`/opt/data/workspace/anya/.data/health.db`（SQLite，WAL；可用环境变量 `HEALTH_DB` 覆盖）
- 表：`sleep`（按起床日主键）、`meal`（`UNIQUE(date, meal, dishes)` 做 upsert）
- 睡眠来自**手环真数据**（截图读出的），不是消息时间戳代理
- 热量是**估算**：照片/口述误差 20-40%，只看趋势不看绝对值
- 钠档 `--salt` 是**口感估档**，不是营养表数值：0=很低 1=较低 2=一般 3=较高 4=很高；周报按 50/200/450/800/1200mg 折算日累计（仅量级），并统计「高钠餐（≥3档）」与「睡前高钠（22:00 后或 04:00 前）」
- 加餐按**整堆合计**评一档，不给每样零食单评；睡前加餐的档位最有意义（夜醒/晨起水肿）
- **食堂每顿都带米饭**（Korin 2026-12-15 明确）：报菜名时没提米饭，也默认补上「米饭」（约 220 kcal / 4g 蛋白），除非他明说没要饭/没吃主食
- 报表里的「距目标起床」当前目标 `09:30`（见 `source/src/report.ts` 的 `TARGET_WAKE`）
- 目标日热量 `TARGET_KCAL = 2100`（21 岁男性日常需求中值，糙算）

## 开发

源码在 `source/`（TS 分层：`index.ts` 入口 + `src/{db,sleep,meal,report,util}.ts`）。

```bash
# ⚠️ 必须用 --target bun（不是 node，见下方「坑」）
bun build source/index.ts --outfile app.js --target bun
bun source/index.ts <cmd>          # 开发期可直接跑源码
```

### 坑：`meal edit` 只认 id，改错一条会静默写坏历史

`meal edit --id N` 不会校验 id 是否属于今天。凭记忆猜 id（例如以为最新一条就是今天晚餐）可能改到几个月前的记录，且 `edit` 输出的正是被改后的行，很容易误读成「改对了」。

**规则：改任何一条前，先用 `meal list --days 1` 或 SQL 确认 id + date + dishes 三件事同时匹配，再执行 edit；改完立刻回读该 id。** 本库没有历史版本表，误改只能靠 `/opt/data/backups/health.db.bak-20261117-preparse` 之类的备份捞回。

### 坑：`--target node` 会让中文双重编码

实测（2026-09-28，bun 1.4.0）：`--target node` 产物里的中文以**原始 UTF-8 字节**写入，bun 加载该产物时按 Latin-1 解码 → 输出变成 `å¥åº·å¨æ¥` 这类双重编码乱码；
emoji 反而正常（它被转义成 `\uD83D\uDCCA`，纯 ASCII 所以不受影响）。`--minify` 无效，`LANG/LC_ALL` 无效。
**换 `--target bun` 即正常。** 注意这偏离了 `SKILLS_RULE.md` §3.2 的默认命令，改动前先跟 Korin 确认。

## 注意

- 睡眠/进食数据是健康隐私，只存本地 SQLite，不出境
- 无密钥依赖，纯本地
