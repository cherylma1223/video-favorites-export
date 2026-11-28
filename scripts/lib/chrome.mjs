import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { PrecheckError } from "./errors.mjs";

// 支持 Chrome / Chromium / Edge；可用 CHROME_BIN、CHROME_PROFILE_ROOT 覆盖
function binCandidates() {
  if (process.platform === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
    ];
  }
  if (process.platform === "win32") {
    return [
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
    ];
  }
  return [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/microsoft-edge"
  ];
}

function dataRootCandidates() {
  const home = os.homedir();
  if (process.platform === "darwin") {
    const base = path.join(home, "Library", "Application Support");
    return [path.join(base, "Google", "Chrome"), path.join(base, "Chromium"), path.join(base, "Microsoft Edge")];
  }
  if (process.platform === "win32") {
    const base = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    return [
      path.join(base, "Google", "Chrome", "User Data"),
      path.join(base, "Chromium", "User Data"),
      path.join(base, "Microsoft", "Edge", "User Data")
    ];
  }
  return [
    path.join(home, ".config", "google-chrome"),
    path.join(home, ".config", "chromium"),
    path.join(home, ".config", "microsoft-edge"),
    path.join(home, "snap", "chromium", "common", "chromium"),
    path.join(home, ".var", "app", "org.chromium.Chromium", "config", "chromium")
  ];
}

export function chromeBin() {
  if (process.env.CHROME_BIN) {
    if (!fs.existsSync(process.env.CHROME_BIN)) {
      throw new PrecheckError("CHROME_BIN 指向的文件不存在：" + process.env.CHROME_BIN);
    }
    return process.env.CHROME_BIN;
  }
  const hit = binCandidates().find((p) => fs.existsSync(p));
  if (!hit) {
    throw new PrecheckError("没有找到 Chrome / Chromium / Edge。请安装其一，或用环境变量 CHROME_BIN 指定可执行文件路径");
  }
  return hit;
}

export function chromeDataRoot() {
  if (process.env.CHROME_PROFILE_ROOT) {
    if (!fs.existsSync(process.env.CHROME_PROFILE_ROOT)) {
      throw new PrecheckError("CHROME_PROFILE_ROOT 指向的目录不存在：" + process.env.CHROME_PROFILE_ROOT);
    }
    return process.env.CHROME_PROFILE_ROOT;
  }
  const hit = dataRootCandidates().find((p) => fs.existsSync(path.join(p, "Local State")));
  if (!hit) {
    throw new PrecheckError("没有找到浏览器配置目录（Local State）。请确认已用 Chrome/Chromium/Edge 登录过，或用 CHROME_PROFILE_ROOT 指定");
  }
  return hit;
}

export function chromeMajorVersion() {
  try {
    const v = fs.readFileSync(path.join(chromeDataRoot(), "Last Version"), "utf8").trim();
    return v || "131";
  } catch (e) { return "131"; }
}

export function userAgent() {
  const major = chromeMajorVersion();
  const platform = process.platform === "darwin"
    ? "Macintosh; Intel Mac OS X 10_15_7"
    : process.platform === "win32" ? "Windows NT 10.0; Win64; x64" : "X11; Linux x86_64";
  return "Mozilla/5.0 (" + platform + ") AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" + major + " Safari/537.36";
}

export function profilePaths(profile) {
  const root = chromeDataRoot();
  const dir = path.join(root, profile);
  const cookies = path.join(dir, "Cookies");
  const localState = path.join(root, "Local State");
  if (!fs.existsSync(localState)) {
    throw new PrecheckError("浏览器配置根目录不完整（缺 Local State）：" + root);
  }
  if (!fs.existsSync(cookies)) {
    const names = fs.readdirSync(root).filter((n) => fs.existsSync(path.join(root, n, "Cookies")));
    const hint = names.length ? "；可用 profile：" + names.join(", ") : "";
    throw new PrecheckError("找不到 profile「" + profile + "」的 Cookie 库" + hint);
  }
  return { root, dir, cookies, localState };
}

// Windows 上 Chrome 运行时 Cookies 会被占用（EBUSY），重试并给出可操作提示
function copyWithRetry(src, dest, attempts = 3) {
  for (let i = 1; i <= attempts; i++) {
    try {
      fs.copyFileSync(src, dest);
      return;
    } catch (e) {
      const busy = e && (e.code === "EBUSY" || e.code === "EPERM" || e.code === "EACCES");
      if (!busy || i === attempts) {
        throw new PrecheckError("无法读取浏览器 Cookie 文件（" + (e.code || "未知错误") + "）。请完全退出 Chrome / Chromium / Edge 后重试。" + " | " + src);
      }
    }
  }
}

function makeTempProfile(profile) {
  const { cookies, localState } = profilePaths(profile);
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "fav-export-"));
  const tempProfileDir = path.join(tempRoot, profile);
  fs.mkdirSync(tempProfileDir, { recursive: true });
  copyWithRetry(localState, path.join(tempRoot, "Local State"));
  copyWithRetry(cookies, path.join(tempProfileDir, "Cookies"));
  return tempRoot;
}

export function hasDisplay() {
  if (process.platform === "darwin" || process.platform === "win32") return true;
  return Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
}

export async function waitForCdp(port, attempts = 150) {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch("http://127.0.0.1:" + port + "/json/version");
      if (res.ok) return await res.json();
    } catch (e) {}
    await delay(100);
  }
  throw new PrecheckError("浏览器调试端口未就绪（端口 " + port + "）。可能被防火墙/杀软拦截，或浏览器被安全策略禁止自动化");
}

export async function launchChrome({ profile = "Default", headed = false } = {}) {
  if (headed && !hasDisplay()) {
    throw new PrecheckError("当前环境没有图形界面（无 DISPLAY），无法使用 --headed；请去掉该参数，或改用有桌面的机器");
  }
  const bin = chromeBin();
  const tempRoot = makeTempProfile(profile);
  const port = 20000 + Math.floor(Math.random() * 9000);
  const args = [
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-blink-features=AutomationControlled",
    "--window-size=1440,900",
    "--remote-debugging-port=" + port,
    "--user-data-dir=" + tempRoot,
    "--profile-directory=" + profile
  ];
  if (!headed) args.unshift("--headless=new", "--disable-gpu");
  args.push("about:blank");

  const child = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (c) => { stderr += c.toString(); });
  child.on("error", (e) => { stderr += String(e && e.message); });

  try {
    await waitForCdp(port);
  } catch (e) {
    try { child.kill("SIGKILL"); } catch (x) {}
    try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch (x) {}
    throw new PrecheckError(e.message + (stderr ? " | " + stderr.slice(-300) : ""));
  }

  return {
    port,
    child,
    async close() {
      try { child.kill("SIGKILL"); } catch (e) {}
      await delay(300);
      try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch (e) {}
    }
  };
}
