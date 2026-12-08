// 免费版：不再校验激活码、份数或到期时间；保留机器码/时间字段只是为了诊断和兼容旧数据。
// 说明：这里仍然保留验签函数，供旧激活码/历史数据做只读校验；licenseStatus 永远返回全功能免费版。
import { LICENSE_PUB } from "./license-pub.js";

const PREFIX = "AIG1-";
const DAY = 86400000;

// 兼容旧代码：免费版功能全开，保留 BASIC_FEATURES 这个名字只是避免旧引用报错。
export const BASIC_FEATURES = Object.freeze({
  autoRun: true, autoSubmit: true, learn: true, report: true,
  exportCsv: true, multiProfile: true, siteRules: true, doubleCheck: true, adaptiveRubric: true
});
export const PRO_FEATURES = Object.freeze({
  autoRun: true, autoSubmit: true, learn: true, report: true,
  exportCsv: true, multiProfile: true, siteRules: true, doubleCheck: true, adaptiveRubric: true
});

const enc = new TextEncoder();

const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (h) => Uint8Array.from(h.match(/../g) || [], (x) => parseInt(x, 16));
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

// “今天”是第几天（按本地日期算）
export function localDay(ms) { const d = new Date(ms); return Math.floor((ms - d.getTimezoneOffset() * 60000) / DAY); }
export function dayToDate(day) { return new Date(day * DAY).toISOString().slice(0, 10); }

// ---- 机器码：16 位十六进制 + 2 位校验，显示成 XXXX-XXXX-XXXX-XXXX-CC ----
const check = (bytes) => bytes.reduce((a, b) => (a * 31 + b) & 255, 7);
export function fmtMachine(idHex) {
  const c = check(unhex(idHex)).toString(16).padStart(2, "0");
  const s = (idHex + c).toUpperCase();
  return s.slice(0, 4) + "-" + s.slice(4, 8) + "-" + s.slice(8, 12) + "-" + s.slice(12, 16) + "-" + s.slice(16, 18);
}
export function parseMachine(text) {
  const h = String(text || "").toLowerCase().replace(/[^0-9a-f]/g, "");
  if (h.length !== 18) return null;
  const id = h.slice(0, 16);
  return check(unhex(id)) === parseInt(h.slice(16), 16) ? id : null;
}

// 旧激活码只读验签，保留给“复制版本信息”/旧数据诊断，不再参与授权判断。
export async function verifyCode(code, machineHex, pub = LICENSE_PUB) {
  const s = String(code || "").replace(/\s+/g, "");
  if (!s.startsWith(PREFIX)) return { ok: false, reason: "激活码格式不对。" };
  let raw;
  try { raw = unb64u(s.slice(PREFIX.length)); } catch { return { ok: false, reason: "激活码里有不认识的字符。" }; }
  if (raw.length !== 81) return { ok: false, reason: "激活码长度不对。" };
  const payload = raw.slice(0, 17), sig = raw.slice(17);
  let good = false;
  try {
    const key = await crypto.subtle.importKey("jwk", pub, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    good = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sig, new Uint8Array([...enc.encode("AIG1|"), ...payload]));
  } catch { good = false; }
  if (!good) return { ok: false, reason: "激活码无效。" };
  if (payload[0] !== 1) return { ok: false, reason: "激活码版本不匹配。" };
  if (hex(payload.slice(1, 9)) !== machineHex) return { ok: false, reason: "激活码不是给这台电脑的。" };
  return { ok: true, exp: u32(payload, 9), quota: u32(payload, 13) };
}

// ---- 本机状态（只存在你的浏览器里）----
const KEY = "lic";
async function load() {
  const o = (await chrome.storage.local.get(KEY))[KEY] || {};
  let dirty = false;
  if (!o.mid) { o.mid = hex(crypto.getRandomValues(new Uint8Array(8))); dirty = true; }
  if (o.timeFloor === undefined) { o.timeFloor = 0; dirty = true; }
  if (o.timeSource === undefined) { o.timeSource = "local"; dirty = true; }
  if (o.timeCheckedAt === undefined) { o.timeCheckedAt = 0; dirty = true; }
  if (o.timeSkew === undefined) { o.timeSkew = 0; dirty = true; }
  if (o.timeAnomaly === undefined) { o.timeAnomaly = false; dirty = true; }
  if (dirty) await chrome.storage.local.set({ [KEY]: o });
  return o;
}
const save = (o) => chrome.storage.local.set({ [KEY]: o });

// 记录“可信时间”下限，防止系统时间被往回调导致日志/更新时间错乱。
export async function noteServerTime(ms, source = "server") {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < Date.UTC(2024, 0, 1) || n > Date.UTC(2035, 0, 1)) {
    return { ok: false, error: "服务器时间不合理，已忽略" };
  }
  const o = await load();
  const local = Date.now();
  if (Math.abs(n - local) > 7 * DAY) return { ok: false, error: "服务器时间与本机偏差过大，已忽略" };
  o.timeAnomaly = local + 5 * 60 * 1000 < (o.timeFloor || 0);
  o.timeFloor = Math.max(o.timeFloor || 0, n, local);
  o.timeCheckedAt = local;
  o.timeSkew = n - local;
  o.timeSource = source || "server";
  await save(o);
  return { ok: true, timeFloor: o.timeFloor, skew: o.timeSkew, anomaly: o.timeAnomaly };
}

// 现在能用什么？免费版：永久全功能，不检查激活码/份数/到期。
export async function licenseStatus() {
  const o = await load();
  return {
    machine: fmtMachine(o.mid),
    allowed: true,
    mode: "free",
    edition: "free",
    free: true,
    left: null,
    quota: null,
    used: 0,
    features: { ...PRO_FEATURES },
    reason: "免费版：全功能开放，不需要激活；模型费由你付给模型服务商。",
    time: {
      source: o.timeSource || "local",
      checkedAt: o.timeCheckedAt || 0,
      skew: o.timeSkew || 0,
      floor: o.timeFloor || 0,
      anomaly: !!o.timeAnomaly
    }
  };
}

// 保留接口：免费版不计份数，只更新 lastSeen，便于诊断。
export async function licenseConsume() {
  const o = await load();
  o.lastSeen = Math.max(Date.now(), o.lastSeen || 0, o.timeFloor || 0);
  await save(o);
}

// 兼容旧设置页/旧消息：不再要求激活码，直接返回免费版状态。
export async function licenseActivate() {
  return { ok: true, free: true, status: await licenseStatus() };
}
