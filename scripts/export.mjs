#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { exportBilibili } from "./bilibili.mjs";
import { exportDouyin } from "./douyin.mjs";
import { mergeExports } from "./merge.mjs";
import { ExportError, EXIT } from "./lib/errors.mjs";

function parseArgs(argv) {
  const opts = { platform: "both", match: [], profile: "Default", out: "favorites-export", fresh: false, maxFolders: 0, headed: false, quiet: false, pace: 2000 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--platform") opts.platform = argv[++i];
    else if (a === "--match") opts.match.push(argv[++i]);
    else if (a === "--profile") opts.profile = argv[++i];
    else if (a === "--out") opts.out = argv[++i];
    else if (a === "--pace") opts.pace = Number(argv[++i]);
    else if (a === "--max-folders") opts.maxFolders = Number(argv[++i]);
    else if (a === "--fresh") opts.fresh = true;
    else if (a === "--headed") opts.headed = true;
    else if (a === "--quiet") opts.quiet = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new ExportError("未知参数：" + a, EXIT.PRECHECK);
  }
  return opts;
}

function usage() {
  return [
    "用法：node export.mjs [选项]",
    "",
    "  --platform both|bilibili|douyin   要导出的平台（默认 both）",
    "  --match <关键词>                  只导出标题含该关键词的收藏夹，可重复",
    "  --profile <名称>                  Chrome 配置目录（默认 Default）",
    "  --out <目录>                      输出目录（默认 ./favorites-export）",
    "  --pace <毫秒>                     每次请求的间隔（默认 2000，越小越容易被风控）",
    "  --max-folders <N>                 只抓前 N 个收藏夹（调试用）",
    "  --fresh                           忽略断点，重头抓",
    "  --headed                          显示浏览器窗口（抖音被风控时的兜底）",
    "  --quiet                           只输出机器可读结果",
    "",
    "退出码：0 成功 / 2 前置失败 / 3 风控放弃 / 4 页面改版"
  ].join("\n");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { console.log(usage()); return EXIT.OK; }

  const outDir = path.resolve(opts.out);
  fs.mkdirSync(outDir, { recursive: true });
  const log = opts.quiet ? () => {} : (msg) => console.log(msg);

  if (!opts.quiet) {
    log("[提示] 本工具会读取本机浏览器的登录态（只读、仅驻留内存、不落盘），并用独立的临时 profile 启动无头浏览器，不会影响你正在使用的窗口。");
    log("[提示] 请确保该浏览器已登录目标平台，且运行期间不要退出登录。");
    if (opts.pace < 1000) log("[警告] --pace 小于 1000ms 容易触发平台风控，建议 2000 以上。");
    log("[提示] 大收藏夹耗时较长；每完成一个收藏夹都会落盘，可随时中断，重跑时会跳过已完成部分。");
    if (opts.platform !== "bilibili") log("[提示] 抖音导出依赖页面结构与中文界面，若平台改版会以退出码 4 报错，请勿盲目重试。");
  }
  const platforms = {};
  const wanted = opts.platform === "both" ? ["bilibili", "douyin"] : [opts.platform];

  for (const name of wanted) {
    log("");
    log("=== 导出 " + name + " ===");
    if (name === "bilibili") {
      platforms.bilibili = await exportBilibili({ profile: opts.profile, outDir, match: opts.match, pace: opts.pace, maxFolders: opts.maxFolders, fresh: opts.fresh, headed: opts.headed, quiet: opts.quiet, log });
    } else if (name === "douyin") {
      platforms.douyin = await exportDouyin({ profile: opts.profile, outDir, match: opts.match, headed: opts.headed, maxFolders: opts.maxFolders, fresh: opts.fresh, quiet: opts.quiet, log });
    } else {
      throw new ExportError("不支持的平台：" + name + "（可选 bilibili / douyin / both）", EXIT.PRECHECK);
    }
  }

  return finish(outDir, platforms, opts, log);
}

function finish(outDir, platforms, opts, log) {
  const totals = Object.values(platforms).reduce((acc, p) => ({
    folders: acc.folders + p.folders,
    videos: acc.videos + p.videos,
    complete: acc.complete + p.complete,
    gaps: acc.gaps + p.gaps.length
  }), { folders: 0, videos: 0, complete: 0, gaps: 0 });

  let merged = null;
  try {
    merged = mergeExports(outDir);
  } catch (e) {
    merged = null;
  }

  const summary = {
    ok: true,
    generated_at: new Date().toISOString(),
    out_dir: outDir,
    options: { profile: opts.profile, match: opts.match, fresh: opts.fresh },
    platforms,
    totals,
    merged: merged ? { file: merged.file, counts: merged.counts } : null
  };
  const file = path.join(outDir, "summary.json");
  fs.writeFileSync(file, JSON.stringify(summary, null, 1), "utf8");

  log("");
  log("完成：共 " + totals.folders + " 个收藏夹 / " + totals.videos + " 条视频，完全对齐 " + totals.complete + " 个，缺口 " + totals.gaps + " 个");
  log("结果目录：" + outDir);
  log("机器可读摘要：" + file);
  console.log(JSON.stringify({ ok: true, out_dir: outDir, summary: file, totals }));
  return EXIT.OK;
}

main()
  .then((code) => { process.exitCode = code; })
  .catch((err) => {
    const code = err instanceof ExportError ? err.exitCode : 1;
    console.error("导出失败：" + (err && err.message ? err.message : String(err)));
    if (code === EXIT.PRECHECK) {
      console.error("[处理建议] 这是环境/登录问题，重试无意义：按上面的报错修好环境后再跑。");
    } else if (code === EXIT.RATE_LIMIT) {
      console.error("[处理建议] 平台限流：请等待 30 分钟以上再跑，并考虑加大 --pace 或缩小 --match 范围。已抓到的数据在输出目录里，重跑会续上。");
    } else if (code === EXIT.DOM_CHANGED) {
      console.error("[处理建议] 目标平台页面已改版，本 skill 需要更新选择器；请不要反复重试，可先用 --headed 观察页面变化。");
    }
    process.exitCode = code;
  });
