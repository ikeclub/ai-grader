// 用模型接口的 HTTP Date 响应头做“可信时间”下限。
// 只读响应头，不发 API Key，不消耗 token；接口不支持 HEAD 时回退到根地址。
const TIMEOUT = 8000;

export async function fetchServerTime(settings = {}) {
  const base = String(settings.baseUrl || "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base)) return { ok: false, reason: "还没有配置模型接口地址" };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    for (const url of [base + "/models", base]) {
      try {
        const res = await fetch(url, { method: "HEAD", cache: "no-store", signal: ctrl.signal });
        const date = res.headers.get("date");
        if (!date) continue;
        const ms = Date.parse(date);
        if (!Number.isFinite(ms)) continue;
        return { ok: true, ms, source: new URL(base).host };
      } catch {
        // 换下一个地址
      }
    }
    return { ok: false, reason: "模型接口没有返回服务器时间（Date 响应头）" };
  } finally {
    clearTimeout(timer);
  }
}
