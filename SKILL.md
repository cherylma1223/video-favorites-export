---
name: video-favorites-export
version: 1.2.1
description: "把本机 Chrome 中已登录账号的 B站（哔哩哔哩）与抖音收藏夹导出为结构化 JSON：收藏夹列表、视频标题、作者、时长、链接、收藏时间。当用户要同步 / 备份 / 导出 B站收藏夹、抖音收藏夹、抖音「我的收藏」，或需要一份可导入数据库或表格的视频清单时使用。也可用于两个平台上「某主题」的收藏夹增量抓取。Export Bilibili / Douyin favorites to JSON."
license: MIT
metadata:
  requires:
    bins: ["node"]
  cliHelp: "node scripts/export.mjs --help"
---

# video-favorites-export（v1.0.2）

把 **本机 Chrome 里已登录账号**的 B站 / 抖音收藏夹导出成 JSON。全程只读，不代登录、不下载视频、不写任何远端数据。

## 运行环境（先确认能不能用）

| 条件 | 要求 | 不满足时 |
|---|---|---|
| 运行位置 | **用户本机**（要读本机浏览器登录态） | 云端沙箱/容器上**无法工作**，直接告知用户 |
| 浏览器 | Chrome / Chromium / Edge，且该 profile 已登录目标平台 | 让用户先登录 |
| Node.js | >= 22（脚本零依赖） | 升级 Node |

安装：把整个目录放进 agent 的 skills 目录即可（DSH 为 `.agents/skills/` 或 `~/.agents/skills/`；Claude Code 为 `.claude/skills/`）。**不需要 npm install**。

自检（不联网、不开浏览器，用于确认安装完整）：

```bash
node scripts/selftest.mjs
```

## 何时使用

- 用户说「同步 / 备份 / 导出我的 B站收藏夹、抖音收藏、哔哩哔哩收藏、抖音我的收藏」
- 用户要把收藏的视频清单喂给别的系统（数据库、表格、RAG 语料）
- 用户只想导出某个主题的收藏夹（如「关键词」）

**不要**用它做：下载视频、抓取他人账号、批量点赞/关注、绕过验证码。

## 前置条件（必须先满足）

1. 本机安装了 **Google Chrome**（脚本用 `--headless=new` 启动独立实例，不会影响用户正在用的窗口）
2. 该 Chrome 的某个 profile **已登录**目标平台（抖音需登录，B站需有 `SESSDATA`）
3. **Node.js >= 22**（脚本零依赖，依赖内置 `fetch` / `WebSocket`）

先做体检，避免跑到一半才失败：

```bash
node scripts/check-env.mjs Default
```

输出 `"ok": true` 才继续；否则按 `issues` 提示让用户处理（多为未装 Chrome / profile 名不对 / Node 版本过低）。

## 第一步：先让用户选平台（必须）

本 skill 支持多平台，**不要替用户决定**。先问用户要导出哪些（可多选）：

```bash
node scripts/export.mjs --list-platforms   # 列出当前支持的平台（JSON）
```

当前平台：

| id | 名称 |
|---|---|
| `bilibili` | B站（哔哩哔哩） |
| `douyin` | 抖音 |

然后把用户的选择**显式**传给 `--platform`（逗号分隔，可多选）：

```bash
node scripts/export.mjs --platform douyin
node scripts/export.mjs --platform bilibili,douyin
node scripts/export.mjs --all                       # 全部平台
```

> 在终端里直接运行且不传 `--platform` 时，会给用户一个交互式多选菜单；
> 非交互环境（被 agent 调用、管道）**不会静默导出全部**，而是以退出码 2 报错，要求显式指定。

### 给 agent 的提问模板（照抄）

必须先调用提问工具，形如：

- 问题：要导出哪些平台的收藏夹？（可多选）
- 选项：B站（`bilibili`） / 抖音（`douyin`）
- 允许多选：是

规则：用户没有明确选择时，**不得自行决定，也不得默认 `--all`**；用户不选则停止。

### 宿主没有提问能力时（降级路径）

如果你的宿主不提供向用户提问的能力（纯命令行 / 工具调用型 agent）：

1. **不要猜**，也不要用 `--all` 代劳
2. 直接运行一次不带 `--platform` 的命令，把返回的报错原文转述给用户（里面已列出可用平台与示例）
3. 或者先跑 `--list-platforms` 把平台清单展示给用户，等用户回复后再执行
4. 用户始终不回应 → 停止，不要导出

这条降级路径存在的意义：宁可不导出，也不要替用户导出他没选的东西。

### 先预演，再真正导出（推荐）

```bash
node scripts/export.mjs --platform douyin --dry-run
```

只做体检 + 列出「将导出 N 个收藏夹（约 M 条）」，**不抓取任何视频**。可先把这份计划回显给用户确认，再正式跑。

`--dry-run` 同样遵守平台选择规则（仍需 `--platform` 或交互选择）。

### 扩展新平台（如小红书）

1. 新建 `scripts/xiaohongshu.mjs`，导出同签名函数 `exportXiaohongshu({ profile, outDir, match, headed, quiet, log })`
2. 在 `scripts/platforms.mjs` 的 `PLATFORMS` 里追加一项 `{ id, label, run }`
3. 输出写到 `<outDir>/xiaohongshu.json`，字段与现有平台一致即可自动并入 `merged.json`

## 三步用法

```bash
# 1) 体检
node scripts/check-env.mjs Default

# 2) 导出（默认两个平台，全部收藏夹）
node scripts/export.mjs --platform douyin,bilibili --out ./favorites-export

# 3) 读结果
cat ./favorites-export/summary.json
```

常用变体：

```bash
# 只导出标题含该关键词的收藏夹
node scripts/export.mjs --match 关键词 --out ./out

# 只导 B站；限速更保守
node scripts/export.mjs --platform bilibili --pace 3000

# 抖音被风控时，偶尔用有头模式更稳
node scripts/export.mjs --platform douyin --headed

# 只抓前 2 个收藏夹做快速验证
node scripts/export.mjs --max-folders 2 --out /tmp/probe
```

## 运行时会发生什么（需向用户交代）

脚本启动后会自己打印这些提示，**不要重复解释**，但用户问起时你要知道：

- 会读取本机浏览器登录态：只读、仅驻留内存、**不落盘、不打印**
- 会启动一个**独立的无头浏览器**（临时 profile），不影响用户正在使用的窗口；退出即删除
- 每抓完一个收藏夹就落盘一次，可随时 Ctrl-C；重跑自动跳过已完成的夹
- 运行中会打印实时进度：`[3/33] 收藏夹名 · 第 5 页 · 已 92/201 · 12s`；非终端（写日志）时逐行输出，终端里原地刷新
- 耗时参考：B站约 2 秒/页；抖音约 1~2 分钟/大夹（400+ 条）

若脚本以非 0 退出，**按退出码给建议，不要原样重试**（见下方退出码表）。

## 输出契约

```
<out>/
├── bilibili.json   # { platform, account:{mid,name}, folders:[{folder_id,folder_title,folder_count,videos:[...]}] }
├── douyin.json     # { platform, folders:[...] }  同上结构
├── merged.json     # 跨平台合并表 { counts, items:[{platform,folder_id,folder_title,item_id,url,title,author,duration,saved_time,created_time}] }
├── summary.json    # 机器可读摘要：每平台 夹数/条数/完全对齐数/缺口清单
└── progress.json   # 断点续跑状态（删掉即可重头来）
```

视频记录的字段在所有平台一致：

| 字段 | 说明 |
|---|---|
| `item_id` | B站为 BV 号，抖音为 aweme_id |
| `title` / `url` / `author` | 标题、可点链接、作者昵称 |
| `duration` | 秒；抖音不提供，为 `null` |
| `saved_time` / `created_time` | 收藏时间 / 发布时间（Unix 秒），抖音部分为 `null` |

**下游对接请只读 `summary.json` 与 `merged.json`**，两者是稳定契约；`progress.json` 属于内部状态。

## 退出码（据此决策，别猜日志）

| 码 | 含义 | 该怎么做 |
|---|---|---|
| `0` | 成功，可能含已知缺口 | 读 `summary.json` 的 `totals.gaps` |
| `2` | 前置失败（无 Chrome / profile 错 / 未登录 / Node 太旧） | 按报错提示用户处理，**不要重试** |
| `3` | 风控放弃（B站 412 连续失败） | 建议等 30 分钟再跑，或换网络 |
| `4` | 页面改版（抖音抓不到 `collects/list`） | 明确告知「skill 需要更新」，**不要反复重试** |

## 断点续跑

- 每个收藏夹抓完就落盘一次，中断不丢数据
- 重跑时自动跳过「已抓满」的收藏夹；未满的会重抓
- 想全量重来：加 `--fresh`，或删除 `<out>/progress.json`

## 已知边界（务必如实告知用户）

1. **B站可以翻到底**（接口分页 + wbi 签名），能完整导出
2. **抖音受 DOM 限制**：靠「点页面 + 滚轮 + 读接口响应」，抖音改版就会失效（退出码 4）
3. **两平台都有「标称数量 ≥ 实际可抓」**：收藏后视频被删除/设为私密时，收藏夹计数不回退。这类缺口在 `summary.json` 的 `gaps` 里标为 `deleted_or_private`、`unavailable_or_private`，**不是抓取失败**
4. 抖音收藏夹详情依赖「列表容器坐标」投递滚轮事件——坐标写死会抓不到，脚本已改为运行时读取容器位置
5. **界面语言**：抖音逻辑依赖中文 UI（「收藏」标签、「共 N 作品」卡片），非中文界面会失效
6. **多浏览器**：默认按 Chrome → Chromium → Edge 顺序探测；可用 `CHROME_BIN` 指定可执行文件、`CHROME_PROFILE_ROOT` 指定配置根目录
7. **Windows**：Chrome 运行时会锁住 Cookie 文件，脚本会重试并在失败时提示「先完全退出浏览器」

## 隐私红线

- Cookie 只在内存中使用，**不落盘、不打印、不写进输出目录**
- 浏览器用临时 profile 启动，退出即整体删除
- 只导出当前登录账号自己的收藏夹；不要用它抓别人

## 排障

见 [`references/troubleshooting.md`](references/troubleshooting.md)；字段细节见 [`references/output-schema.md`](references/output-schema.md)。
