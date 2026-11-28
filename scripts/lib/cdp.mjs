import { PrecheckError } from "./errors.mjs";

export async function newPage(port, url = "about:blank") {
  const res = await fetch("http://127.0.0.1:" + port + "/json/new?" + encodeURIComponent(url), { method: "PUT" });
  if (!res.ok) throw new PrecheckError("无法创建浏览器标签页：HTTP " + res.status);
  return res.json();
}

export function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  const waiters = new Map();
  const listeners = [];
  let seq = 0;
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener("open", () => resolve());
    ws.addEventListener("error", () => reject(new PrecheckError("浏览器调试通道连接失败")));
  });
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && waiters.has(msg.id)) {
      const w = waiters.get(msg.id);
      waiters.delete(msg.id);
      if (msg.error) w.reject(new Error(msg.error.message || "CDP 调用失败"));
      else w.resolve(msg.result);
    } else if (msg.method) {
      for (const fn of listeners) { try { fn(msg); } catch (e) {} }
    }
  });
  return {
    ready,
    on(fn) { listeners.push(fn); },
    send(method, params) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        waiters.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params: params || {} }));
      });
    },
    close() { try { ws.close(); } catch (e) {} }
  };
}

export async function evaluate(session, expression) {
  const res = await session.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) {
    throw new Error("页面脚本异常：" + JSON.stringify(res.exceptionDetails).slice(0, 300));
  }
  return res.result ? res.result.value : undefined;
}

// 只读：从临时 profile 解出 Cookie，仅驻留内存，绝不落盘/打印
export async function readCookies(session, domainNeedle) {
  const res = await session.send("Network.getAllCookies");
  const all = res.cookies || [];
  return all.filter((c) => String(c.domain || "").includes(domainNeedle));
}

export function cookieHeader(cookies) {
  return cookies.map((c) => c.name + "=" + c.value).join("; ");
}
