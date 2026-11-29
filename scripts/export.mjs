#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import readline from "node:readline/promises";
import { PLATFORMS, ALL_IDS, resolvePlatforms } from "./platforms.mjs";
import { mergeExports } from "./merge.mjs";
import { ExportError, EXIT } from "./lib/errors.mjs";

function splitList(value) {
  return String(value || "").split(/[,\s、|]+/).filter(Boolean);
}

function parseArgs(argv) {
  const opts = {
    platformArgs: [],
    match: [],
    profile: "Default",
    out: "favorites-export",
    fresh: false,
    maxFolders: 0,
    headed: false,
    quiet: false,
    pace: 2000,
    listPlatforms: false,
    dryRun: false
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--platform") opts.platformArgs.push(...splitList(argv[++i]));
    else if (a === "--all") opts.platformArgs.push("all");
    else if (a === "--list-platforms") opts.listPlatforms = true;
    else if (a === "--dry-run") opts.dryRun = true;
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
    "用法：node export.mjs --platform <平台> [选项]",
    "",
    "  --platform <id,...>   要导出的平台，可多选（可选：" + ALL_IDS.join(" / ") + "，或 all）",
    "                        例：--platform douyin,bilibili",
    "  --all                 导出全部平台",
    "  --list-platforms      列出可用平台（JSON），供上层程序发现",
    "  --match <关键词>      只导出标题含该关键词的收藏夹，可重复",
    "  --profile <名称>      Chrome 配置目录（默认 Default）",
    "  --out <目录>          输出目录（默认 ./favorites-export）",
    "  --pace <毫秒>         每次请求的间隔（默认 2000）",
    "  --max-folders <N>     只抓前 N 个收藏夹（调试用）",
    "  --fresh               忽略断点，重头抓",
    "  --headed              显示浏览器窗口（抖音被风控时的兜底）",
    "  --quiet               只输出机器可读结果",
    "",
    "不给 --platform 且运行在终端时，会交互式让你选（可多选）。",
    "退出码：0 成功 / 2 前置失败 / 3 风控放弃 / 4 页面改版"
  ].join("\n");
}

async function askPlatforms() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log("请选择要导出的平台（可多选，用逗号分隔；直接回车取消）：");
    PLATFORMS.forEach((p, i) => console.log("  " + (i + 1) + ") " + p.label));
    const answer = (await rl.question("> ")).trim();
    if (!answer) throw new ExportError("未选择平台，已取消", EXIT.PRECHECK);
    const ids = [];
    for (const token of answer.split(/[,\s、]+/).filter(Boolean)) {
      if (/^(all|全部)$/i.test(token)) { ids.push("all"); continue; }
      const index = Number(token);
      if (Number.isInteger(index) && index >= 1 && index <= PLATFORMS.length) {
        ids.push(PLATFORMS[index - 1].id);
        continue;
      }
      ids.push(token);
    }
    return resolvePlatforms(ids);
  } finally {
    rl.close();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.listPlatforms) {
    console.log(JSON.stringify(PLATFORMS.map((p) => ({ id: p.id, label: p.label })), null, 1));
    return EXIT.OK;
  }
  if (opts.help) { console.log(usage()); return EXIT.OK; }

  let selected;
  if (opts.platformArgs.length) {
    selected = resolvePlatforms(opts.platformArgs);
  } else if (process.stdin.isTTY) {
    selected = await askPlatforms();
  } else {
    throw new ExportError(
      "没有指定要导出的平台。如果你是替用户执行，请先询问用户要导出哪些平台（可多选），再传 --platform；不要自行决定。可用平台：" + ALL_IDS.join(" / ") + "，例：--platform douyin,bilibili（也可运行 --list-platforms 查看）",
      EXIT.PRECHECK
    );
  }

  const outDir = path.resolve(opts.out);
  fs.mkdirSync(outDir, { recursive: true });
  const log = opts.quiet ? () => {} : (msg) => console.log(msg);

  if (!opts.quiet) {
    log("[提示] 本工具会读取本机浏览器的登录态（只读、仅驻留内存、不落盘），并用独立的临时 profile 启动无头浏览器，不会影响你正在使用的窗口。");
    log("[提示] 请确保该浏览器已登录目标平台，且运行期间不要退出登录。");
    log("[提示] 本次导出平台：" + selected.map((p) => p.label).join(" + "));
    if (opts.pace < 1000) log("[警告] --pace 小于 1000ms 容易触发平台风控，建议 2000 以上。");
    log("[提示] 大收藏夹耗时较长；每完成一个收藏夹都会落盘，可随时中断，重跑时会跳过已完成部分。");
    if (selected.some((p) => p.id === "douyin")) log("[提示] 抖音导出依赖页面结构与中文界面，若平台改版会以退出码 4 报错，请勿盲目重试。");
  }

  const platforms = {};
  for (const platform of selected) {
    log("");
    log("=== 导出 " + platform.label + " ===");
    platforms[platform.id] = await platform.run({
      profile: opts.profile,
      outDir,
      match: opts.match,
      pace: opts.pace,
      maxFolders: opts.maxFolders,
      fresh: opts.fresh,
      headed: opts.headed,
      dryRun: opts.dryRun,
      quiet: opts.quiet,
      log
    });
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
  if (!opts.dryRun) {
    try {
      merged = mergeExports(outDir);
    } catch (e) {
      merged = null;
    }
  }

  const summary = {
    ok: true,
    dry_run: Boolean(opts.dryRun),
    generated_at: new Date().toISOString(),
    out_dir: outDir,
    options: { profile: opts.profile, match: opts.match, fresh: opts.fresh, platforms: Object.keys(platforms) },
    platforms,
    totals,
    merged: merged ? { file: merged.file, counts: merged.counts } : null
  };
  const file = path.join(outDir, "summary.json");
  fs.writeFileSync(file, JSON.stringify(summary, null, 1), "utf8");

  log("");
  if (opts.dryRun) {
    for (const [id, p] of Object.entries(platforms)) {
      log("[" + id + "] 将导出 " + p.folders + " 个收藏夹 / 约 " + p.videos + " 条");
      for (const f of (p.planned || []).slice(0, 20)) log("    - " + f.folder_title + "（" + f.folder_count + "）");
      if ((p.planned || []).length > 20) log("    … 其余 " + (p.planned.length - 20) + " 个");
    }
    log("预演结束：未抓取任何视频。去掉 --dry-run 即开始真实导出。");
  } else {
  log("完成：共 " + totals.folders + " 个收藏夹 / " + totals.videos + " 条视频，完全对齐 " + totals.complete + " 个，缺口 " + totals.gaps + " 个");
  log("结果目录：" + outDir);
  log("机器可读摘要：" + file);
  }
  console.log(JSON.stringify({ ok: true, out_dir: outDir, summary: file, totals }));
  return EXIT.OK;
}

main()
  .then((code) => { process.exitCode = code; })
  .catch((err) => {
    const code = err instanceof ExportError ? err.exitCode : 1;
    console.error("导出失败：" + (err && err.message ? err.message : String(err)));
    if (code === EXIT.PRECHECK) {
      console.error("[处理建议] 这是参数/环境/登录问题，重试无意义：按上面的报错处理好后再跑。");
    } else if (code === EXIT.RATE_LIMIT) {
      console.error("[处理建议] 平台限流：请等待 30 分钟以上再跑，并考虑加大 --pace 或缩小 --match 范围。已抓到的数据在输出目录里，重跑会续上。");
    } else if (code === EXIT.DOM_CHANGED) {
      console.error("[处理建议] 目标平台页面已改版，本 skill 需要更新选择器；请不要反复重试，可先用 --headed 观察页面变化。");
    }
    process.exitCode = code;
  });
