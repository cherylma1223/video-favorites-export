# video-favorites-export

> 把本机浏览器里已登录的 **B站 / 抖音收藏夹**导出成结构化 JSON。零依赖，Node ≥ 22。
> Export Bilibili / Douyin favorites (收藏夹) from your locally logged-in browser to structured JSON.

## ⚠️ 硬性前提（请先读这一段）

**必须在用户本机运行。** 本工具通过读取本机浏览器（Chrome / Chromium / Edge）的登录态访问收藏夹，因此：

- ✅ 支持：本地 macOS / Windows / Linux，装了 Chrome 类浏览器且已登录 B站/抖音
- ❌ 不支持：云端托管沙箱、无浏览器的容器、未登录的 profile

如果托管平台把你的 skill 放在云端执行，这个 skill **在其上无法工作**——它不是"装好即用"，而是"装在有浏览器登录态的那台机器上"。

> **首次调用请明确告知要导出哪个平台**（例如「导出抖音收藏夹」或「导出 B站 和抖音」）。
> skill **不会替你默认选择**：不给平台会直接报错退出（退出码 2），而不是"全部导出"。

## 安装

```bash
# 无需 npm install —— 全部使用 Node 内置能力
git clone <this-repo> && cd video-favorites-export
node scripts/check-env.mjs Default
```

放到 agent 的 skills 目录即可被发现（不同平台路径不同，常见为 `.claude/skills/`、`.agents/skills/` 或平台的 skills 目录）。

## 用法

```bash
# 1) 体检：确认浏览器、profile、Node 版本
node scripts/check-env.mjs Default

# 2) 导出（默认两个平台、全部收藏夹）
node scripts/export.mjs --platform douyin,bilibili --out ./favorites-export

# 3) 看结果
cat ./favorites-export/summary.json
```

平台可多选（逗号分隔），也可用 `--all`；终端里不给 `--platform` 会交互式让你选：

```bash
node scripts/export.mjs --list-platforms          # 看支持哪些平台
node scripts/export.mjs --platform douyin --dry-run # 预演：只列计划，不抓取
node scripts/export.mjs --platform douyin         # 只导抖音
node scripts/export.mjs --platform bilibili       # 只导 B站
```

常用参数：

```bash
node scripts/export.mjs --match 关键词              # 只导标题含该关键词的收藏夹
node scripts/export.mjs --platform bilibili       # 只导 B站
node scripts/export.mjs --headed                  # 显示浏览器窗口（抖音被风控时的兜底）
node scripts/export.mjs --fresh                   # 忽略断点重头抓
node scripts/export.mjs --max-folders 2 --out /tmp/probe   # 快速验证
```

运行时你会看到这样的进度（终端里原地刷新）：

```
[3/33] 示例收藏夹 · 第 5 页 · 已 92/201 · 12s
[3/33] 示例收藏夹 完成 201/201 · 41s
```

## 输出

```
<out>/bilibili.json   <out>/douyin.json   原始分平台结果
<out>/merged.json    跨平台合并表（下游请用这个）
<out>/summary.json   机器可读摘要：夹数/条数/完全对齐数/缺口清单
<out>/progress.json  断点续跑状态（删掉即重头来）
```

字段说明见 [`references/output-schema.md`](references/output-schema.md)。

## 退出码

| 码 | 含义 | 建议动作 |
|---|---|---|
| 0 | 成功（可能含已删除视频的缺口） | 读 `summary.json` |
| 2 | 环境/登录问题 | 修环境，**不要重试** |
| 3 | 平台限流 | 等 30 分钟，加大 `--pace` |
| 4 | 页面改版 | 需更新 skill，**不要重试** |

## 已知限制

- **B站**：可完整导出（接口分页到底）
- **抖音**：依赖页面 DOM 与中文界面（「收藏」标签、「共 N 作品」卡片），平台改版即失效
- 收藏夹标称数量可能大于实际可抓数量：视频被删除/设为私密后计数不回退，属正常损耗
- 抖音部分字段（时长、收藏时间）接口不提供，为 `null`

## 隐私

登录态只在内存中使用，不落盘、不打印；浏览器以临时 profile 启动，退出即删除。详见 [SECURITY.md](SECURITY.md)。

## 开发

```bash
node scripts/selftest.mjs   # 离线自检，不联网、不开浏览器
```

MIT License
