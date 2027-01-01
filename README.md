# kawaii-health

一个**单文件 SQLite + 纯 CLI** 的睡眠与进食记录工具，附带周报分析（起床时间 ↔ 用餐顿数关联、钠摄入档位、蛋白摄入等）。没有账号、没有云同步、没有订阅费。

给想用「发一条消息 / 一条命令」记下吃睡、并且自己掌控数据的人用：数据落本地 `.db` 文件，可随时 `cp` 备份。

```
$ bun app.js sleep list --days 3
2026-12-23  入睡 05:27  起床 12:12  时长 6.75h  深睡 1.15h  觉醒 0  [mi_fitness]
2026-12-22  入睡 09:46  起床 18:54  时长 9.13h  深睡 1.35h  觉醒 0  [mi_fitness]
2026-12-21  入睡 02:51  起床 08:34  时长 5.72h  深睡 1.17h  觉醒 0  [mi_fitness]

$ bun app.js meal add --date 2026-12-24 --meal 午餐 --dishes "麻辣烫,米饭" \
    --kcal 950 --protein 38 --salt 较高 --price 17.1 --time 14:00 --place 宿舍

$ bun app.js report --days 7
```

## 取舍

| 项 | 选择 |
|---|---|
| 数据存放 | 本地 SQLite，一个文件，可随时备份 |
| 交互方式 | CLI，一条命令一条记录，可被脚本 / AI agent 调用 |
| 依赖 | 只有 Bun 内置的 `bun:sqlite`，零 npm 依赖 |
| 联网 | 核心命令不联网；`sleep pull` / `query` 可选接小米运动健康桥接 |
| 分析 | 确定性汇总（均值 / 中位数 / 相关性），不预测、不推荐 |

## 快速开始

```bash
git clone https://github.com/anya-agent/kawaii-health.git
cd kawaii-health

# 建库（默认 ~/.kawaii-health/health.db，可用 HEALTH_DB 覆盖）
bun app.js init

# 记一觉
bun app.js sleep add --date 2026-12-24 --sleep 01:10 --wake 04:50 \
    --total 3.7 --deep 0.9 --rem 0.8 --awake 0

# 记一餐
bun app.js meal add --date 2026-12-24 --meal 午餐 --dishes "麻辣烫,米饭" \
    --kcal 950 --protein 38 --salt 较高 --price 17.1 --time 14:00 --place 宿舍

# 看周报
bun app.js report --days 7
```

数据库环境变量：

```bash
HEALTH_DB=/path/to/my.db bun app.js report --days 30
```

## 数据模型

两张核心表：

```
sleep   按起床日主键（date）
  sleep_at / wake_at   入睡、起床时间 HH:MM
  total_h / deep_h / rem_h / light_h / awake_cnt
  efficiency / nap_min / nap_note / source / note

meal    餐食（UNIQUE(date, meal, dishes) 做 upsert）
  date / meal(早餐|午餐|晚餐|加餐) / time / dishes
  kcal / protein_g / salt(0~4 档) / price / place / note
```

- 热量、蛋白为**估算**（误差 20~40%），看趋势不看绝对值
- `salt` 是**口感估档**（0 很低 ~ 4 很高），周报按 50/200/450/800/1200 mg 折算量级

## 小米运动健康桥接（可选）

`sleep pull` / `query` 会调用 `MI_BRIDGE_DIR` 下的 Python 桥接脚本（默认 `~/.kawaii-health/mi_fitness_data_bridge`）。不配置的话，只用 `sleep add` / `meal add` 手动记也完全可用。

## 构建

```bash
# ⚠️ 必须 --target bun，--target node 中文会双重编码
bun build source/index.ts --outfile app.js --target bun
```

## License

MIT
