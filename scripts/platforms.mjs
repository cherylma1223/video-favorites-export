import { exportBilibili } from "./bilibili.mjs";
import { exportDouyin } from "./douyin.mjs";
import { ExportError, EXIT } from "./lib/errors.mjs";

// 平台注册表：新增平台（如小红书）只需在这里加一项 + 实现 exportXhs
export const PLATFORMS = [
  { id: "bilibili", label: "B站（哔哩哔哩）", run: exportBilibili },
  { id: "douyin", label: "抖音", run: exportDouyin }
];

export const ALL_IDS = PLATFORMS.map((p) => p.id);

const ALIASES = { all: ALL_IDS, both: ALL_IDS };

export function resolvePlatforms(ids) {
  const picked = [];
  for (const raw of ids) {
    const key = String(raw || "").trim().toLowerCase();
    if (!key) continue;
    const expanded = ALIASES[key] || [key];
    for (const id of expanded) {
      const hit = PLATFORMS.find((p) => p.id === id);
      if (!hit) {
        throw new ExportError("未知平台：" + raw + "；可选 " + ALL_IDS.join(" / "), EXIT.PRECHECK);
      }
      if (!picked.includes(hit)) picked.push(hit);
    }
  }
  if (!picked.length) throw new ExportError("没有选择任何平台", EXIT.PRECHECK);
  return picked;
}
