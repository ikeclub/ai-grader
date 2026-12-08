// 调用 OpenAI 兼容接口（/chat/completions），带超时和重试。返回 { text, usage }
function normUsage(u) {
  u = u || {};
  const total = Number(u.prompt_tokens) || 0;
  const hit = Number(u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens) || 0;
  const miss = u.prompt_cache_miss_tokens != null ? Number(u.prompt_cache_miss_tokens) || 0 : Math.max(0, total - hit);
  return { hit, miss, out: Number(u.completion_tokens) || 0 }; // 输出里已包含"思考"产生的 token（也是要收费的）
}

// ---- 各家的"思考开关"写法不一样：按接口域名自动对号入座（off=关，on=开，其他=不指定） ----
export function thinkParams(base, mode) {
  if (mode !== "off" && mode !== "on") return {};
  const on = mode === "on";
  let h = "";
  try { h = new URL(base).hostname.toLowerCase(); } catch { return {}; }
  if (/deepseek/.test(h) || /bigmodel\.cn$/.test(h) || /(^|\.)z\.ai$/.test(h) || /volces\.com$/.test(h)) return { thinking: { type: on ? "enabled" : "disabled" } };
  if (/(aliyuncs\.com|qianwenaiapi\.com)$/.test(h)) return { enable_thinking: on };
  return {};
}
// 用户在设置页写的"额外请求参数"（JSON），写错了就当没写
export function parseExtra(s) {
  if (!s) return {};
  try { const o = JSON.parse(s); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; } catch { return {}; }
}

export async function callModel(settings, messages) {
  const base = String(settings.baseUrl || "").replace(/\/+$/, "");
  if (!base || !settings.apiKey || !settings.model) {
    throw new Error("请先在设置页填写接口地址、API Key 和模型名");
  }
  const body = {
    model: settings.model,
    temperature: Number(settings.temperature ?? 0),
    messages
  };
  if (settings.jsonMode !== false) body.response_format = { type: "json_object" };
  // 思考模式：设置页选的，按接口域名翻译成各家的写法。有的新模型强制思考、不认这个开关，会在下面自动去掉再试
  const autoKeys = [];
  for (const [k, v] of Object.entries(thinkParams(base, settings.thinkingMode))) { body[k] = v; autoKeys.push(k); }
  // 额外请求参数：用户自己写的，优先级最高（同名的盖过上面自动加的）
  for (const [k, v] of Object.entries(parseExtra(settings.extraBody))) {
    if (k === "model" || k === "messages") continue;
    body[k] = v;
    const i = autoKeys.indexOf(k); if (i >= 0) autoKeys.splice(i, 1);
  }
  let droppedThink = false;

  const maxRetry = 2;
  let lastErr;
  for (let i = 0; i <= maxRetry; i++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), (settings.timeoutSec || 60) * 1000);
    try {
      const resp = await fetch(`${base}/chat/completions`, {
        method: "POST",
        signal: ctrl.signal,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${settings.apiKey}` },
        body: JSON.stringify(body)
      });
      if (!resp.ok) {
        const t = await resp.text();
        const err = new Error(`接口错误 ${resp.status}: ${t.slice(0, 200)}`);
        err.retry = resp.status === 429 || resp.status >= 500;
        // 有些服务商不认 response_format（JSON 模式）：去掉它，马上再试一次（提示词里本来就要求只输出 JSON）
        if (resp.status === 400 && body.response_format && /response_format|json_object|json_schema/i.test(t)) { delete body.response_format; err.retry = true; err.instant = true; }
        else if (resp.status === 400 && autoKeys.length && !droppedThink) { autoKeys.forEach((k) => delete body[k]); droppedThink = true; err.retry = true; err.instant = true; }
        throw err;
      }
      const data = await resp.json();
      return { text: data.choices?.[0]?.message?.content ?? "", usage: normUsage(data.usage) };
    } catch (e) {
      lastErr = e.name === "AbortError" ? new Error("请求超时") : e;
      const retryable = e.name === "AbortError" || e.retry || e instanceof TypeError;
      if (!retryable || i === maxRetry) break;
      if (!e.instant) await new Promise((r) => setTimeout(r, 800 * 2 ** i));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}
