// 轻量进度输出：TTY 原地刷新，非 TTY（日志/管道）按行输出，避免刷屏
const isTty = Boolean(process.stdout.isTTY);

export function fmtDuration(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return total + "s";
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m < 60) return m + "m" + String(s).padStart(2, "0") + "s";
  return Math.floor(m / 60) + "h" + String(m % 60).padStart(2, "0") + "m";
}

// 按条数加权的总进度：  43% [=====-----]
export function fmtBar(done, total, width = 10) {
  const ratio = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  const filled = Math.round(ratio * width);
  const pct = String(Math.round(ratio * 100)).padStart(3);
  return pct + "% [" + "=".repeat(filled) + "-".repeat(Math.max(0, width - filled)) + "]";
}

export function createReporter({ enabled = true } = {}) {
  let lastStatus = "";
  let open = false;
  const clear = () => {
    if (open && isTty) process.stdout.write("\r\u001b[K");
    open = false;
  };
  return {
    // 进行中的实时状态：TTY 下覆盖同一行，非 TTY 下同内容只打一次
    status(text) {
      if (!enabled) return;
      if (!isTty) {
        if (text === lastStatus) return;
        lastStatus = text;
        process.stdout.write(text + "\n");
        return;
      }
      process.stdout.write("\r\u001b[K" + text);
      open = true;
    },
    // 里程碑（一个收藏夹完成等）：确保独占一行
    event(text) {
      if (!enabled) return;
      clear();
      process.stdout.write(text + "\n");
    },
    clear,
  };
}
