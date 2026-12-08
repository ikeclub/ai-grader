// 版本比较：只比较数字段，忽略 v 前缀和 -beta 之类的后缀。
export function compareVersions(a, b) {
  const norm = (s) => String(s || "").replace(/^v/i, "").split(/[.+-]/).filter((x) => /^\d+$/.test(x)).slice(0, 4).map(Number);
  const x = norm(a), y = norm(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

// 商店安装：让浏览器自己查更新（侧载/解压安装通常返回 no_update）。
export function storeUpdateCheck() {
  return new Promise((resolve) => {
    try {
      if (!chrome.runtime.requestUpdateCheck) return resolve({ ok: false, status: "unavailable" });
      chrome.runtime.requestUpdateCheck((status, details) => {
        resolve({ ok: true, status: status || "", version: details?.version || "" });
      });
    } catch {
      resolve({ ok: false, status: "error" });
    }
  });
}

// 自建更新源：一个静态 JSON，格式见 README。
export async function fetchRemoteUpdate(url) {
  const u = String(url || "").trim();
  if (!/^https?:\/\//i.test(u)) return { ok: false, reason: "没有配置更新检查地址" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(u + (u.includes("?") ? "&" : "?") + "t=" + Date.now(), {
      cache: "no-store",
      signal: ctrl.signal
    });
    if (!res.ok) return { ok: false, reason: "更新地址返回 HTTP " + res.status };
    const j = await res.json();
    if (!j || !j.version) return { ok: false, reason: "更新文件里没有 version 字段" };
    return {
      ok: true,
      latest: String(j.version),
      url: String(j.url || ""),
      notes: String(j.notes || ""),
      minVersion: String(j.minVersion || "")
    };
  } catch (e) {
    return { ok: false, reason: "检查更新失败：" + (e.message || e) };
  } finally {
    clearTimeout(timer);
  }
}
