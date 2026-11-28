#!/usr/bin/env node
// 离线自检：不联网、不启动浏览器，验证合并逻辑、退出码与文件结构
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mergeExports } from "./merge.mjs";
import { resolvePlatforms, ALL_IDS } from "./platforms.mjs";
import { EXIT, PrecheckError, RateLimitError, DomChangedError } from "./lib/errors.mjs";

let failures = 0;
function check(name, condition, detail) {
  if (condition) { console.log("  ok   " + name); return; }
  failures += 1;
  console.log("  FAIL " + name + (detail ? " — " + detail : ""));
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fav-selftest-"));
const write = (name, value) => fs.writeFileSync(path.join(dir, name), JSON.stringify(value), "utf8");

write("bilibili.json", {
  platform: "bilibili",
  account: { mid: 1, name: "tester" },
  folders: [{ folder_id: "a", folder_title: "示例收藏夹A", folder_count: 2, videos: [
    { item_id: "BV1", title: "示例视频1", url: "https://www.bilibili.com/video/BV1", author: "u1", duration: 60, saved_time: 1, created_time: 1, description: "" },
    { item_id: "BV2", title: "示例视频2", url: "https://www.bilibili.com/video/BV2", author: "u2", duration: 90, saved_time: 2, created_time: 2, description: "" }
  ] }]
});
write("douyin.json", {
  platform: "douyin",
  folders: [{ folder_id: "b", folder_title: "示例收藏夹B", folder_count: 2, videos: [
    { item_id: "DV1", title: "示例视频3", url: "https://www.douyin.com/video/DV1", author: "u3", duration: null, saved_time: null, created_time: 3, description: "" },
    { item_id: "BV1", title: "重名但不同平台", url: "https://www.douyin.com/video/BV1", author: "u4", duration: null, saved_time: null, created_time: 4, description: "" }
  ] }]
});

console.log("合并逻辑");
const merged = mergeExports(dir);
check("总条数为 4（跨平台同名不合并）", merged.counts.total === 4, JSON.stringify(merged.counts));
check("B站 2 条", merged.counts.bilibili === 2);
check("抖音 2 条", merged.counts.douyin === 2);
check("merged.json 落盘", fs.existsSync(merged.file));
const items = JSON.parse(fs.readFileSync(merged.file, "utf8")).items;
check("字段齐全", ["platform", "folder_id", "item_id", "url", "title"].every((k) => k in items[0]));

console.log("退出码契约");
check("前置失败 = 2", new PrecheckError("x").exitCode === EXIT.PRECHECK);
check("风控 = 3", new RateLimitError("x").exitCode === EXIT.RATE_LIMIT);
check("改版 = 4", new DomChangedError("x").exitCode === EXIT.DOM_CHANGED);

console.log("skill 结构");
const root = path.resolve(import.meta.dirname, "..");
const skill = fs.readFileSync(path.join(root, "SKILL.md"), "utf8");
check("SKILL.md 有 name", /^name:\s*[a-z0-9-]+/m.test(skill));
check("SKILL.md 有 description", /^description:/m.test(skill));
check("references 存在", fs.existsSync(path.join(root, "references", "output-schema.md")));

console.log("平台选择");
check("all 解析出全部平台", resolvePlatforms(["all"]).length === ALL_IDS.length);
check("重复项去重", resolvePlatforms(["douyin", "douyin"]).length === 1);
check("保持用户顺序", resolvePlatforms(["douyin", "bilibili"])[0].id === "douyin");
check("未知平台报错", (() => { try { resolvePlatforms(["nope"]); return false; } catch (e) { return e.exitCode === EXIT.PRECHECK; } })());

fs.rmSync(dir, { recursive: true, force: true });
console.log(failures === 0 ? "\nselftest: 全部通过" : "\nselftest: " + failures + " 项失败");
process.exitCode = failures === 0 ? 0 : 1;
