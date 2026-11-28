# 排障手册

## 先跑体检

```bash
node scripts/check-env.mjs Default
```

`issues` 里通常能直接看出问题；下面是按退出码的对照处理。

## 退出码 2：前置失败

| 报错关键字 | 原因 | 处理 |
|---|---|---|
| 找不到 Chrome | 未安装或不在默认路径 | 安装 Chrome/Chromium/Edge，或 `CHROME_BIN=/path/to/chrome node scripts/export.mjs ...` |
| 没有找到浏览器配置目录 | 非标准安装/便携版 | 用 `CHROME_PROFILE_ROOT` 指向含 `Local State` 的配置根目录 |
| 无法读取浏览器 Cookie 文件（EBUSY/EPERM） | Windows 上浏览器正在运行 | 完全退出浏览器后重试 |
| 当前环境没有图形界面 | Linux 无 DISPLAY 下用了 `--headed` | 去掉 `--headed`，或换有桌面的机器 |
| 找不到 Chrome profile | `--profile` 名字不对 | 打开 `chrome://version` 看「个人资料路径」末段 |
| 缺 SESSDATA / nav 未返回 mid | B站未登录或登录过期 | 在**同一个 Chrome profile** 里登录 bilibili.com |
| 找不到「收藏」标签页 | 抖音未登录 / 页面改版 | 先登录抖音；仍是此错 → 退出码 4 流程 |
| 调试端口未就绪 | 杀软/防火墙拦了本地端口 | 放行 `127.0.0.1` 随机高位端口，或换机器 |

## 退出码 3：B站风控（-412 request was banned）

**不要立刻重试**，越试封得越久。

1. 等 30 分钟以上再跑
2. 调大间隔：`--pace 3000`（默认 2000ms）
3. 缩小范围：`--match 关键词` 或 `--max-folders 5` 分批跑
4. 断点续跑会跳过已抓满的夹，不需从头来

> 脚本内置 3 次自动重试（间隔 60 秒）。若连续 3 次仍打不开收藏页，会以退出码 2 报出并附页面诊断（标题、是否出现「登录」），此时多为账号未登录或平台风控，先手动打开 douyin.com 确认。

## 退出码 4：抖音页面改版

说明脚本依赖的 DOM/接口结构变了。判断依据：日志里长时间没有 `collects/list` / `collects/video/list`，或卡片始终找不到（`找不到卡片，跳过`）。

处理顺序：

1. 加 `--headed` 看真实页面长什么样（是否还叫「收藏」标签、卡片文案是否还是「共 N 作品」）
2. 检查抖音接口是否换路径（旧：`/aweme/v1/web/collects/list/`、`/aweme/v1/web/collects/video/list/`）
3. 对应修正 `scripts/douyin.mjs` 里的 `CLICK_FAV_TAB` 或 `findCardExpr`

## 抓到了但条数偏少

先看 `summary.json` 的 `gaps`：

- `reason` 有值 → 视频已删除/私密，**补不回来**（平台计数不回退）
- 该夹在日志里显示 `放弃（连续 6 轮无新增）` → 富媒体夹滚动被中断，可重跑（会重抓未满的夹）
- 该夹显示 `到底（has_more=0）` 但仍少 → 属于前者

## 抖音滚轮打偏（历史坑）

抖音列表是虚拟列表，`el.scrollTop = scrollHeight` 这类直接赋值**不会触发预取**。必须用 CDP `Input.dispatchMouseEvent` 的 `mouseWheel`，且坐标要落在**可滚动容器的中心**（脚本运行时用 `getBoundingClientRect()` 现算）。若把坐标写死，会出现「6 个夹 0 个到底」的假失败。

## 断点续跑相关

```bash
# 全量重来
rm <out>/progress.json
# 或
node scripts/export.mjs --fresh --out <out>
```
