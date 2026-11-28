#!/usr/bin/env node
import fs from "node:fs";
import process from "node:process";
import { chromeBin, chromeDataRoot, profilePaths } from "./lib/chrome.mjs";
import { ExportError, EXIT } from "./lib/errors.mjs";

function main() {
  const profile = process.argv[2] || "Default";
  const report = { ok: true, node: process.version, platform: process.platform, chrome: null, profile, data_root: null, issues: [] };
  try {
    report.chrome = chromeBin();
  } catch (e) {
    report.ok = false;
    report.issues.push(String(e.message));
  }
  try {
    report.data_root = chromeDataRoot();
    const paths = profilePaths(profile);
    report.cookie_db = paths.cookies;
  } catch (e) {
    report.ok = false;
    report.issues.push(String(e.message));
  }
  const major = Number(String(process.version).replace("v", "").split(".")[0]);
  if (major < 22) {
    report.ok = false;
    report.issues.push("需要 Node.js >= 22（内置 fetch/WebSocket 才能零依赖运行），当前 " + process.version);
  }
  console.log(JSON.stringify(report, null, 1));
  return report.ok ? EXIT.OK : EXIT.PRECHECK;
}

try {
  process.exitCode = main();
} catch (e) {
  console.error(String(e && e.message));
  process.exitCode = e instanceof ExportError ? e.exitCode : 1;
}
