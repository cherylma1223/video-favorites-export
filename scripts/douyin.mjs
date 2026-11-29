import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { launchChrome, userAgent } from "./lib/chrome.mjs";
import { newPage, connect, evaluate } from "./lib/cdp.mjs";
import { DomChangedError, PrecheckError } from "./lib/errors.mjs";
import { createReporter, fmtDuration, fmtBar } from "./lib/progress.mjs";

const FAV_URL = "https://www.douyin.com/user/self?from_tab_name=main&showSubTab=favorite_folder&showTab=favorite_collection";

const CLICK_FAV_TAB = [
  "(function(){",
  "  const el = Array.from(document.querySelectorAll(\".semi-tabs-tab\"))",
  "    .find(n => (n.textContent || \"\").trim() === \"收藏\");",
  "  if (!el) return \"no-tab\";",
  "  el.dispatchEvent(new MouseEvent(\"click\", { bubbles: true, view: window }));",
  "  return \"ok\";",
  "})()"
].join("\n");

function findCardExpr(title) {
  return [
    "(function(){",
    "  const want = " + JSON.stringify(title) + ";",
    "  const nodes = Array.from(document.querySelectorAll(\"div\"))",
    "    .filter(n => (n.textContent || \"\").trim().indexOf(want) === 0 && (n.textContent || \"\").indexOf(\"共\") > -1);",
    "  const el = nodes.sort((a, b) => a.textContent.length - b.textContent.length)[0];",
    "  if (el) {",
    "    el.scrollIntoView({ block: \"center\" });",
    "    el.dispatchEvent(new MouseEvent(\"click\", { bubbles: true, view: window }));",
    "    return \"clicked\";",
    "  }",
    "  // 没找到就按屏滚动，等虚拟列表渲染",
    "  for (const d of document.querySelectorAll(\"div\")) {",
    "    if (d.scrollHeight > d.clientHeight + 150 && d.clientHeight > 300) d.scrollTop += 700;",
    "  }",
    "  return \"none\";",
    "})()"
  ].join("\n");
}

function readProgress(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return {}; }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 1), "utf8");
}

export async function exportDouyin({ profile = "Default", outDir, match = [], headed = false, maxFolders = 0, fresh = false, quiet = false, dryRun = false, log = () => {} }) {
  const reporter = createReporter({ enabled: !quiet });
  const t0 = Date.now();
  const progressFile = path.join(outDir, "progress.json");
  const outFile = path.join(outDir, "douyin.json");
  const progress = fresh ? {} : readProgress(progressFile);
  const done = progress.douyin || {};

  const state = { folders: [], videos: new Map(), queue: [], reachedEnd: new Set(), visited: new Set() };
  // 续跑：上次已完成（或已抓过）的收藏夹结果，最后要并回输出
  const prior = new Map();
  try {
    const prev = JSON.parse(fs.readFileSync(outFile, "utf8"));
    for (const f of prev.folders || []) prior.set(String(f.folder_id), f);
  } catch (e) {}
  const chrome = await launchChrome({ profile, headed });
  let session = null;

  const drain = async (verbose) => {
    while (state.queue.length) {
      const item = state.queue.shift();
      try {
        const body = await session.send("Network.getResponseBody", { requestId: item.requestId });
        const json = JSON.parse(body.body);
        if (json.status_code !== 0) continue;
        if (item.url.includes("collects/list")) {
          for (const f of json.collects_list || []) {
            state.folders.push({
              folder_id: String(f.collects_id_str || f.collects_id || ""),
              folder_title: f.collects_name || "",
              folder_count: Number(f.total_number || 0)
            });
          }
        } else {
          const url = new URL(item.url);
          const folderId = url.searchParams.get("collects_id") || "";
          if (json.has_more === 0 || json.has_more === false) state.reachedEnd.add(folderId);
          for (const a of json.aweme_list || []) {
            if (!a.aweme_id) continue;
            state.videos.set(a.aweme_id, {
              folder_id: folderId,
              item_id: a.aweme_id,
              title: a.desc || "",
              url: "https://www.douyin.com/video/" + a.aweme_id,
              author: a.author ? a.author.nickname : null,
              duration: null,
              saved_time: null,
              created_time: a.create_time || null,
              description: ""
            });
          }
          if (verbose) reporter.event("  分页 +" + (json.aweme_list || []).length + " has_more=" + json.has_more);
        }
      } catch (e) {}
    }
  };

  // 滚轮必须打在「列表容器」的真实坐标上，否则虚拟列表不会预取下一页
  const wheel = async () => {
    let point = { x: 700, y: 500 };
    try {
      const raw = await evaluate(session, [
        "(function(){",
        "  const boxes = Array.from(document.querySelectorAll(\"div\"))",
        "    .filter(e => e.scrollHeight > e.clientHeight + 200 && e.clientHeight > 300)",
        "    .sort((a, b) => b.clientHeight - a.clientHeight);",
        "  const el = boxes[0];",
        "  if (!el) return JSON.stringify({ x: 700, y: 500 });",
        "  const r = el.getBoundingClientRect();",
        "  return JSON.stringify({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) });",
        "})()"
      ].join("\n"));
      point = JSON.parse(raw);
    } catch (e) {}
    await session.send("Input.dispatchMouseEvent", {
      type: "mouseWheel", x: point.x, y: point.y, deltaX: 0, deltaY: 900, pointerType: "mouse"
    });
  };

  const save = () => {
    const byFolder = new Map();
    for (const v of state.videos.values()) {
      if (!byFolder.has(v.folder_id)) byFolder.set(v.folder_id, []);
      byFolder.get(v.folder_id).push(v);
    }
    const meta = new Map();
    for (const f of state.folders) meta.set(f.folder_id, f);
    const folders = [...meta.entries()]
      .filter(([id]) => state.visited.has(id) && byFolder.has(id))
      .map(([id, f]) => ({ folder_id: f.folder_id, folder_title: f.folder_title, folder_count: f.folder_count, videos: byFolder.get(id) }));
    // 并回续跑保留的夹（本次没打开的那些）
    for (const [id, f] of prior) {
      if (!state.visited.has(id)) folders.push(f);
    }
    const filtered = match.length ? folders.filter((f) => match.some((m) => f.folder_title.includes(m))) : folders;
    writeJson(outFile, { platform: "douyin", exported_at: new Date().toISOString(), folders: filtered });
    return filtered;
  };

  try {
    const page = await newPage(chrome.port);
    session = connect(page.webSocketDebuggerUrl);
    await session.ready;
    await session.send("Page.enable");
    await session.send("Network.enable");
    await session.send("Network.setUserAgentOverride", { userAgent: userAgent(), acceptLanguage: "zh-CN,zh;q=0.9", platform: "MacIntel" });
    await session.send("Page.addScriptToEvaluateOnNewDocument", {
      source: "Object.defineProperty(navigator, \"webdriver\", { get: () => undefined });"
    });
    session.on((m) => {
      if (m.method !== "Network.responseReceived") return;
      const u = m.params.response.url;
      if (u.includes("collects/list") || u.includes("collects/video/list")) {
        state.queue.push({ requestId: m.params.requestId, url: u });
      }
    });

    let foldersLoaded = false;
    for (let attempt = 1; attempt <= 3 && !foldersLoaded; attempt++) {
      try {
        state.folders = [];
        state.queue.length = 0;
        await session.send("Page.navigate", { url: FAV_URL });
        // SPA 渲染时机不定、点击也可能早于 hydration：轮询点「收藏」并排空网络响应，
        // 直到 collects/list 返回收藏夹（最长 45 秒），而不是固定等 9 秒只点一次
        let clicked = false;
        for (let i = 0; i < 30 && state.folders.length === 0; i++) {
          await delay(1500);
          try {
            const r = await evaluate(session, CLICK_FAV_TAB);
            if (r === "ok") clicked = true;
          } catch (e) {}
          await drain(false);
        }
        if (!clicked) {
          const diag = await evaluate(session, "JSON.stringify({ title: document.title, login: document.body.innerText.indexOf(" + String.fromCharCode(39) + "登录" + String.fromCharCode(39) + ") > -1 })").catch(() => "{}");
          throw new PrecheckError("找不到「收藏」标签页（页面诊断 " + diag + "）");
        }
        await delay(5000);
        for (let i = 0; i < 6; i++) { await wheel(); await delay(2200); await drain(false); }
        const uniq = new Map();
        for (const f of state.folders) uniq.set(f.folder_id, f);
        state.folders = [...uniq.values()];
        if (!state.folders.length) {
          throw new DomChangedError("没有捕获到抖音收藏夹列表接口（collects/list），页面可能改版或登录态失效");
        }
        foldersLoaded = true;
      } catch (e) {
        const transient = e instanceof DomChangedError || String(e.message || "").includes("「收藏」标签页");
        if (!transient || attempt === 3) {
          if (transient) {
            throw new PrecheckError("连续 3 次打不开抖音收藏页：账号可能未登录，或抖音对自动化做了风控。请手动打开 douyin.com 确认能正常进入收藏页，隔几分钟再试。");
          }
          throw e;
        }
        reporter.event("[重试] 第 " + attempt + " 次未就绪（" + String(e.message || "").slice(0, 60) + "），60 秒后重试");
        await delay(60000);
      }
    }
    reporter.event("抖音收藏夹共 " + state.folders.length + " 个");

    let targets = state.folders.filter((f) => f.folder_id);
    reporter.event("收藏夹示例：" + state.folders.slice(0, 5).map((f) => f.folder_title).join(" / "));
    if (match.length) targets = targets.filter((f) => match.some((m) => f.folder_title.includes(m)));
    if (maxFolders > 0) targets = targets.slice(0, maxFolders);
    if (dryRun) {
      const planned = targets.map((f) => ({ folder_title: f.folder_title, folder_count: f.folder_count }));
      return { platform: "douyin", folders: planned.length, videos: planned.reduce((n, f) => n + f.folder_count, 0), complete: 0, gaps: [], dry_run: true, planned, file: null };
    }
    reporter.event("待抓 " + targets.length + " 个");
    let totalItems = 0;
    let doneItems = 0;
    for (const f of targets) {
      totalItems += f.folder_count;
      const rc = Number(done[f.folder_id] || 0);
      if (rc > 0 && rc >= f.folder_count) doneItems += rc;
    }

    let first = true;
    for (let ti = 0; ti < targets.length; ti++) {
      const folder = targets[ti];
      const tFolder = Date.now();
      const saved = [...state.videos.values()].filter((v) => v.folder_id === folder.folder_id).length;
      const resumeCount = Number(done[folder.folder_id] || 0);
      if (resumeCount > 0 && resumeCount >= folder.folder_count) {
        reporter.event("跳过（已完成）" + folder.folder_title + " " + resumeCount + "/" + folder.folder_count);
        continue;
      }
      if (resumeCount > 0 && resumeCount < folder.folder_count && fresh === false) {
        reporter.event("重抓（上次 " + resumeCount + "/" + folder.folder_count + "）" + folder.folder_title);
      }

      if (!first) {
        await session.send("Page.navigate", { url: FAV_URL });
        await delay(8000);
        await evaluate(session, CLICK_FAV_TAB);
        await delay(4000);
      }
      first = false;
      reporter.event("[" + (ti + 1) + "/" + targets.length + "] " + folder.folder_title + "（标称 " + folder.folder_count + "）");

      let opened = "none";
      for (let i = 0; i < 14 && opened === "none"; i++) {
        opened = await evaluate(session, findCardExpr(folder.folder_title));
        if (opened === "none") await delay(1200);
      }
      if (opened === "none") {
        reporter.event("  找不到卡片，跳过");
        continue;
      }
      await delay(3000);
      await drain(false);

      let stale = 0;
      let prev = -1;
      for (let round = 0; round < 60; round++) {
        await wheel();
        await delay(300);
        await wheel();
        await delay(1800);
        await drain(true);
        const mine = [...state.videos.values()].filter((v) => v.folder_id === folder.folder_id).length;
        if (round % 3 === 0) reporter.status(fmtBar(doneItems + mine, totalItems) + " · [" + (ti + 1) + "/" + targets.length + "] " + folder.folder_title + " · 第 " + (round + 1) + " 轮 · " + fmtDuration(Date.now() - tFolder));
        if (state.reachedEnd.has(folder.folder_id)) { reporter.event("  到底（has_more=0）"); break; }
        if (mine === prev) {
          stale += 1;
          if (stale >= 6) { reporter.event("  放弃（连续 6 轮无新增）"); break; }
        } else {
          stale = 0;
          prev = mine;
        }
      }
      state.visited.add(folder.folder_id);
      const got = [...state.videos.values()].filter((v) => v.folder_id === folder.folder_id).length;
      done[folder.folder_id] = got;
      progress.douyin = done;
      writeJson(progressFile, progress);
      const foldersOut = save();
      void foldersOut;
      reporter.event(fmtBar(doneItems + got, totalItems) + " · [" + (ti + 1) + "/" + targets.length + "] " + folder.folder_title + " 完成 " + got + "/" + folder.folder_count + " · " + fmtDuration(Date.now() - tFolder));
      doneItems += got;
    }

    const folders = save();
    const videos = folders.reduce((n, f) => n + f.videos.length, 0);
    const gaps = folders
      .filter((f) => f.videos.length < f.folder_count)
      .map((f) => ({ folder: f.folder_title, expected: f.folder_count, got: f.videos.length, reason: "deleted_or_private" }));
    return {
      platform: "douyin",
      folders: folders.length,
      videos,
      complete: folders.filter((f) => f.videos.length >= f.folder_count).length,
      gaps,
      file: outFile
    };
  } finally {
    if (session) session.close();
    await chrome.close();
  }
}
