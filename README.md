# kawaii-health

记录并统计睡眠与进食，输出周报与关联分析。

> Anya's personal Bun/TypeScript skill. See `SKILL.md` for full usage and configuration.

## Run from source

```bash
cd source
bun run index.ts --help
```

## Release binaries

GitHub releases ship standalone Bun binaries (`kawaii-health-linux-x64` / `kawaii-health-windows-x64.exe`) and `SHA256SUMS.txt`. Put your `config.json` / `.env` next to the binary and run it directly — no Bun installation needed on the target machine.
