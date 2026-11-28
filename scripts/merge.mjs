#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

function read(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return null; }
}

// 把 B站/抖音两份导出合成一张跨平台表；按 platform + folder_id + item_id 去重
export function mergeExports(outDir) {
  const items = [];
  const seen = new Set();
  for (const platform of ["bilibili", "douyin"]) {
    const data = read(path.join(outDir, platform + ".json"));
    if (!data) continue;
    for (const folder of data.folders || []) {
      for (const v of folder.videos || []) {
        const key = platform + "|" + folder.folder_id + "|" + v.item_id;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({
          platform,
          folder_id: folder.folder_id,
          folder_title: folder.folder_title,
          item_id: v.item_id,
          url: v.url,
          title: v.title,
          author: v.author,
          duration: v.duration,
          saved_time: v.saved_time,
          created_time: v.created_time,
          description: v.description || ""
        });
      }
    }
  }
  const payload = {
    generated_at: new Date().toISOString(),
    counts: {
      total: items.length,
      bilibili: items.filter((i) => i.platform === "bilibili").length,
      douyin: items.filter((i) => i.platform === "douyin").length
    },
    items
  };
  const file = path.join(outDir, "merged.json");
  fs.writeFileSync(file, JSON.stringify(payload, null, 1), "utf8");
  return { file, counts: payload.counts };
}

if (process.argv[1] && process.argv[1].endsWith("merge.mjs")) {
  const outDir = path.resolve(process.argv[2] || "favorites-export");
  const result = mergeExports(outDir);
  console.log(JSON.stringify({ ok: true, merged: result.file, counts: result.counts }));
}
