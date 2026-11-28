# 输出字段契约（v1）

所有平台共用同一套字段，方便下游直接合并、入库。

## bilibili.json / douyin.json

```json
{
  "platform": "bilibili",
  "account": { "mid": 123, "name": "某用户" },            // 仅 B站有
  "exported_at": "2026-11-21T12:00:00.000Z",
  "folders": [
    {
      "folder_id": "1722447901",
      "folder_title": "示例收藏夹A",
      "folder_count": 32,
      "videos": [
        {
          "item_id": "BV1dG4y1h769",
          "title": "示例视频标题",
          "url": "https://www.bilibili.com/video/BV1dG4y1h769",
          "author": "示例作者",
          "duration": 262,
          "saved_time": 1662033079,
          "created_time": 1660717977,
          "description": "..."
        }
      ]
    }
  ]
}
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `folder_id` | string | 平台侧收藏夹 id（统一转字符串，避免大整数精度丢失） |
| `folder_title` | string | 收藏夹名 |
| `folder_count` | number | 平台标称条数，**可能大于实际可抓条数**（含已删除/私密视频） |
| `item_id` | string | B站 = BV 号（无 BV 时退化为 aid）；抖音 = aweme_id |
| `title` | string | 视频标题（抖音为文案） |
| `url` | string | 可直接打开的链接 |
| `author` | string \| null | 作者昵称 |
| `duration` | number \| null | 时长（秒）；抖音接口不提供，为 null |
| `saved_time` | number \| null | 收藏时间（Unix 秒）；抖音部分为 null |
| `created_time` | number \| null | 发布时间（Unix 秒） |
| `description` | string | 简介 / 描述；抖音为空串 |

## merged.json

```json
{
  "generated_at": "...",
  "counts": { "total": 6444, "bilibili": 2694, "douyin": 3750 },
  "items": [
    { "platform": "bilibili", "folder_id": "...", "folder_title": "...", "item_id": "...", "url": "...", "title": "...", "author": "...", "duration": 262, "saved_time": 1662033079, "created_time": 1660717977, "description": "..." }
  ]
}
```

去重键：`platform + folder_id + item_id`（同一视频出现在多个收藏夹会保留多行，与平台语义一致）。

## summary.json

```json
{
  "ok": true,
  "generated_at": "...",
  "out_dir": "/abs/path",
  "options": { "profile": "Default", "match": ["关键词"], "fresh": false },
  "platforms": {
    "bilibili": { "platform": "bilibili", "account": {...}, "folders": 33, "videos": 2686, "complete": 33, "gaps": [], "file": "..." },
    "douyin": {
      "platform": "douyin", "folders": 42, "videos": 3490, "complete": 34,
      "gaps": [ { "folder": "示例收藏夹B", "expected": 463, "got": 415, "reason": "deleted_or_private" } ]
    }
  },
  "totals": { "folders": 75, "videos": 6176, "complete": 67, "gaps": 1 },
  "merged": { "file": "...", "counts": { "total": 6176, "bilibili": 2686, "douyin": 3490 } }
}
```

### gaps.reason 取值

| 值 | 含义 | 是否可补 |
|---|---|---|
| `unavailable_or_private` | B站：稿件已删除 / 私有 / 分区限制 | 否 |
| `deleted_or_private` | 抖音：视频已删除 / 私密 | 否 |

## 下游消费建议

1. 先读 `summary.json`，`totals.gaps` 为已知损耗，别当失败
2. 入自己的库时用 `merged.json`，并以 `platform + item_id` 做幂等键
3. 增量同步：保留上次结果，用 `summary.json.options` 复现同一批参数即可
