import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { launchChrome, userAgent } from "./lib/chrome.mjs";
import { newPage, connect, readCookies, cookieHeader } from "./lib/cdp.mjs";
import { PrecheckError, RateLimitError } from "./lib/errors.mjs";
import { createReporter, fmtDuration, fmtBar } from "./lib/progress.mjs";

const API = "https://api.bilibili.com";
const MIXIN_TAB = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52];

// B 站 wbi 签名：接口对无签名请求会返回 412 风控页
function mixinKey(imgKey, subKey) {
  const raw = imgKey + subKey;
  let out = "";
  for (const i of MIXIN_TAB) out += raw[i];
  return out.slice(0, 32);
}

function wbiSign(params, key) {
  const wts = Math.floor(Date.now() / 1000);
  const all = Object.assign({}, params, { wts });
  const query = Object.keys(all).sort()
    .map((k) => encodeURIComponent(k) + "=" + encodeURIComponent(String(all[k]).replace(/[!()*?{}%]/g, "")))
    .join("&");
  const wRid = crypto.createHash("md5").update(query + key).digest("hex");
  return query + "&w_rid=" + wRid;
}

async function httpJson(url, ctx, attempts = 4) {
  let last = null;
  for (let a = 1; a <= attempts; a++) {
    try {
      const res = await fetch(url, {
        headers: {
          Cookie: ctx.cookie,
          "User-Agent": ctx.ua,
          Referer: "https://space.bilibili.com/",
          Accept: "application/json, text/plain, */*"
        }
      });
      const ct = res.headers.get("content-type") || "";
      const body = await res.text();
      if (!res.ok || !ct.includes("json")) {
        throw new Error("HTTP " + res.status + " ct=" + ct + " body=" + body.slice(0, 80).replace(/\s+/g, " "));
      }
      const payload = JSON.parse(body);
      if (payload.code !== 0) throw new Error("API " + payload.code + " " + (payload.message || "") + " @" + url.split("?")[0]);
      if (ctx.pace) await delay(ctx.pace + Math.floor(Math.random() * 300));
      return payload.data;
    } catch (e) {
      last = e;
      if (a === attempts) break;
      const banned = String(e.message).includes("412");
      if (ctx.log) ctx.log("  retry " + a + ": " + e.message.slice(0, 90));
      await delay(banned ? 300000 : 3000 * a);
    }
  }
  if (String(last.message).includes("412")) {
    throw new RateLimitError("B站风控拒绝（-412），重试 " + attempts + " 次仍失败；建议 30 分钟后再跑");
  }
  throw last;
}

function readProgress(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return {}; }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 1), "utf8");
}

export async function exportBilibili({ profile = "Default", outDir, match = [], pace = 2000, maxFolders = 0, fresh = false, headed = false, quiet = false, dryRun = false, log = () => {} }) {
  const reporter = createReporter({ enabled: !quiet });
  const t0 = Date.now();
  const ua = userAgent();
  const progressFile = path.join(outDir, "progress.json");
  const outFile = path.join(outDir, "bilibili.json");

  // 1) 只读取出登录 Cookie，随即关闭浏览器（B 站全程走 HTTP + 签名）
  const chrome = await launchChrome({ profile, headed });
  let cookies = [];
  try {
    const page = await newPage(chrome.port);
    const session = connect(page.webSocketDebuggerUrl);
    await session.ready;
    await session.send("Network.enable");
    cookies = await readCookies(session, "bilibili.com");
    session.close();
  } finally {
    await chrome.close();
  }
  if (!cookies.some((c) => c.name === "SESSDATA")) {
    throw new PrecheckError("Chrome 里没有 B 站登录态（缺 SESSDATA）。请先在浏览器登录 bilibili.com 后重试");
  }

  const ctx = { cookie: cookieHeader(cookies), ua, pace, log: reporter.event };
  const nav = await httpJson(API + "/x/web-interface/nav", ctx);
  if (!nav || !nav.mid) throw new PrecheckError("B 站登录态已失效（nav 未返回 mid），请重新登录");
  log("B站账号：" + nav.uname + "（mid " + nav.mid + "）");

  const imgKey = String(nav.wbi_img.img_url).split("/").pop().split(".")[0];
  const subKey = String(nav.wbi_img.sub_url).split("/").pop().split(".")[0];
  const key = mixinKey(imgKey, subKey);

  const folderData = await httpJson(API + "/x/v3/fav/folder/created/list-all?up_mid=" + nav.mid, ctx);
  let folders = Array.isArray(folderData) ? folderData : (folderData && folderData.list) || [];
  if (match.length) folders = folders.filter((f) => match.some((m) => String(f.title || "").includes(m)));
  if (maxFolders > 0) folders = folders.slice(0, maxFolders);
  log("匹配到 " + folders.length + " 个收藏夹");
  if (dryRun) {
    const planned = folders.map((f) => ({ folder_title: f.title, folder_count: Number(f.media_count || 0) }));
    return { platform: "bilibili", account: { mid: nav.mid, name: nav.uname }, folders: planned.length, videos: planned.reduce((n, f) => n + f.folder_count, 0), complete: 0, gaps: [], dry_run: true, planned, file: null };
  }

  const progress = fresh ? {} : readProgress(progressFile);
  const done = progress.bilibili || {};
  // 总进度按标称条数加权；续跑已完成的夹直接计入
  let totalItems = 0;
  let doneItems = 0;
  for (const f of folders) {
    const exp = Number(f.media_count || 0);
    totalItems += exp;
    const al = Number(done[String(f.id)] || 0);
    if (al > 0 && al >= exp) doneItems += al;
  }
  const result = { platform: "bilibili", account: { mid: nav.mid, name: nav.uname }, exported_at: new Date().toISOString(), folders: [] };
  // 续跑：把上次已完成的收藏夹原样并回，避免输出被"本次跳过"清空
  let previous = { folders: [] };
  try { previous = JSON.parse(fs.readFileSync(outFile, "utf8")); } catch (e) {}
  const previousById = new Map((previous.folders || []).map((f) => [String(f.folder_id), f]));

  for (let fi = 0; fi < folders.length; fi++) {
    const folder = folders[fi];
    const tFolder = Date.now();
    const expected = Number(folder.media_count || 0);
    const already = Number(done[String(folder.id)] || 0);
    if (already > 0 && already >= expected) {
      const prev = previousById.get(String(folder.id));
      if (prev) result.folders.push(prev);
      reporter.event("[" + (fi + 1) + "/" + folders.length + "] " + folder.title + " 已有 " + already + "/" + expected + "，跳过");
      continue;
    }

    const videos = [];
    let pn = 1;
    while (true) {
      const params = { media_id: folder.id, pn, ps: 20, platform: "web", order: "mtime", type: 0, tid: 0 };
      const data = await httpJson(API + "/x/v3/fav/resource/list?" + wbiSign(params, key), ctx);
      const medias = data && data.medias ? data.medias : [];
      reporter.status(fmtBar(doneItems + videos.length, totalItems) + " · [" + (fi + 1) + "/" + folders.length + "] " + folder.title + " · 第 " + pn + " 页 · " + fmtDuration(Date.now() - tFolder));
      if (!medias.length) break;
      for (const m of medias) {
        videos.push({
          item_id: m.bvid || String(m.id || ""),
          title: m.title || "",
          url: m.bvid ? "https://www.bilibili.com/video/" + m.bvid : (m.link || ""),
          author: m.upper ? m.upper.name : null,
          duration: m.duration || null,
          saved_time: m.fav_time || null,
          created_time: m.pubtime || null,
          description: String(m.intro || "").replace(/[\r\n]+/g, " ").trim()
        });
      }
      if (videos.length >= expected) break;
      pn += 1;
    }

    result.folders.push({ folder_id: String(folder.id), folder_title: folder.title, folder_count: expected, videos });
    done[String(folder.id)] = videos.length;
    progress.bilibili = done;
    writeJson(progressFile, progress);
    writeJson(outFile, result);
    reporter.event(fmtBar(doneItems + videos.length, totalItems) + " · [" + (fi + 1) + "/" + folders.length + "] " + folder.title + " 完成 " + videos.length + "/" + expected + " · " + fmtDuration(Date.now() - tFolder));
    doneItems += videos.length;
  }

  const videos = result.folders.reduce((n, f) => n + f.videos.length, 0);
  const gaps = result.folders
    .filter((f) => f.videos.length < f.folder_count)
    .map((f) => ({ folder: f.folder_title, expected: f.folder_count, got: f.videos.length, reason: "unavailable_or_private" }));
  return {
    platform: "bilibili",
    account: result.account,
    folders: result.folders.length,
    videos,
    complete: result.folders.filter((f) => f.videos.length >= f.folder_count).length,
    gaps,
    file: outFile
  };
}
