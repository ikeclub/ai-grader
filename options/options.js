const DEFAULTS = {
  baseUrl: "https://api.openai.com/v1", apiKey: "", model: "",
  visionBaseUrl: "", visionApiKey: "", visionModel: "",
  temperature: 0, jsonMode: true, redact: true, threshold: 0.7, imgThreshold: 0.8, unclearPause: 3, extraBody: "", timeoutSec: 60, thinkingMode: "off", updateUrl: ""
};
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const textIds = ["baseUrl", "apiKey", "model", "visionBaseUrl", "visionApiKey", "visionModel", "thinkingMode", "extraBody", "updateUrl"];
const numIds = ["temperature", "imgThreshold", "unclearPause", "timeoutSec"];
const boolIds = ["jsonMode", "redact"];

const show = (t, kind) => { const m = $("msg"); m.textContent = t; m.className = kind || ""; };
function readForm() {
  const s = {};
  textIds.forEach((k) => (s[k] = $(k).value.trim()));
  numIds.forEach((k) => (s[k] = Number($(k).value)));
  boolIds.forEach((k) => (s[k] = $(k).checked));
  return s;
}
// 浏览器只允许插件访问用户同意过的网站。这里申请接口地址的域名（不带端口，端口写进去会被浏览器拒绝）
// 直接 request，不要先 await contains：await 会丢掉“用户点击”手势，导致权限弹窗不出现。
async function grant(urls) {
  const origins = [...new Set(urls.filter(Boolean).map((u) => { const x = new URL(u); return `${x.protocol}//${x.hostname}/*`; }))];
  if (!origins.length) return true;
  return chrome.permissions.request({ origins });
}

(async () => {
  const s = { ...DEFAULTS, ...(await chrome.storage.local.get(DEFAULTS)) };
  textIds.concat(numIds).forEach((k) => ($(k).value = s[k]));
  boolIds.forEach((k) => ($(k).checked = s[k]));
  if (s.visionBaseUrl || s.visionApiKey || s.visionModel) document.querySelector("details.card").open = true;
  syncProvider(); syncThinking(); showVersion();
})();

function showVersion() {
  const v = chrome.runtime.getManifest().version;
  $("verNo").textContent = "v" + v;
  $("verFull").textContent = v;
}

$("clearData").onclick = async () => {
  if (!confirm("清除本机保存的全部数据？包括标准答案、记录、学习例子、API Key 和机器码。此操作不能撤销。")) return;
  await chrome.storage.local.clear();
  alert("已清除。页面将重新加载。");
  location.reload();
};

$("toggleKey").onclick = () => {
  const k = $("apiKey");
  k.type = k.type === "password" ? "text" : "password";
  $("toggleKey").textContent = k.type === "password" ? "显示" : "隐藏";
};

// ---------- 服务商预设（都是 OpenAI 兼容接口）。地址以各家官方文档为准，填错了点“测试连接”会告诉你 ----------
const PROVIDERS = [
  { id: "deepseek", name: "DeepSeek", url: "https://api.deepseek.com", model: "deepseek-flash", timeout: 90, tip: "要评手写图片，请选 deepseek-flash（只有它能看图）" },
  { id: "openai", name: "OpenAI", url: "https://api.openai.com/v1", model: "gpt-4o-mini", timeout: 60, tip: "gpt-4o 系列能看图" },
  { id: "qwen", name: "通义千问·北京（新地址）", url: "https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1", model: "qwen-plus", timeout: 60, tip: "国内账号选这个。Key 和地域必须对应：北京的 Key 不能用在新加坡地址上（反过来也一样），对不上会报 401。看图请用名字里带 vl 的模型。" },
  { id: "qwen-old", name: "通义千问·北京（旧地址）", url: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus", timeout: 60, tip: "老的共用地址，阿里云说还能用，但推荐迁移。新开的账号如果用这个报 401，请换上面的“新地址”。" },
  { id: "qwen-sg", name: "通义千问·新加坡（国际站）", url: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", model: "qwen-plus", timeout: 60, tip: "在阿里云国际站申请的 Key 用这个。Key 和地域必须对应，对不上会报 401" },
  { id: "qwen-us", name: "通义千问·美国", url: "https://dashscope-us.aliyuncs.com/compatible-mode/v1", model: "", timeout: 60, tip: "Key 和地域必须对应，对不上会报 401" },
  { id: "qwen-hk", name: "通义千问·香港", url: "https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1", model: "", timeout: 60, tip: "Key 和地域必须对应，对不上会报 401" },
  { id: "zhipu", name: "智谱 GLM", url: "https://open.bigmodel.cn/api/paas/v4", model: "", timeout: 60, tip: "看图请用名字里带 v 的模型。有些新模型强制思考、关不掉，会自动忽略思考开关" },
  { id: "moonshot", name: "Kimi·国内站", url: "https://api.moonshot.cn/v1", model: "", timeout: 60, tip: "国内站和国际站的 Key 不通用，对不上会报 401" },
  { id: "moonshot-ai", name: "Kimi·国际站", url: "https://api.moonshot.ai/v1", model: "", timeout: 60, tip: "国内站和国际站的 Key 不通用，对不上会报 401" },
  { id: "doubao", name: "豆包（火山方舟）", url: "https://ark.cn-beijing.volces.com/api/v3", model: "", timeout: 60, tip: "火山方舟的模型名常常要填“接入点 ID”（ep- 开头），列表里没有时请手动填" },
  { id: "gemini", name: "Google Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai", model: "", timeout: 60, tip: "Gemini 系列都能看图" },
  { id: "siliconflow", name: "硅基流动·国内站", url: "https://api.siliconflow.cn/v1", model: "", timeout: 60, tip: "一个 Key 能用很多开源模型；看图请选带 VL 的。国内站和国际站 Key 不通用" },
  { id: "siliconflow-com", name: "硅基流动·国际站", url: "https://api.siliconflow.com/v1", model: "", timeout: 60, tip: "国内站和国际站 Key 不通用" },
  { id: "openrouter", name: "OpenRouter", url: "https://openrouter.ai/api/v1", model: "", timeout: 60, tip: "一个 Key 能用国外大多数模型" },
  { id: "ollama", name: "本地 Ollama", url: "http://localhost:11434/v1", model: "", timeout: 120, tip: "不用 Key，随便填一个字符即可；需要先设置 OLLAMA_ORIGINS" },
  { id: "custom", name: "其他（自己填地址）", url: "", model: "", timeout: 60, tip: "任何 OpenAI 兼容的接口都行" }
];
const normUrl = (u) => String(u || "").trim().replace(/\/+$/, "").toLowerCase();
$("provider").innerHTML = PROVIDERS.map((p) => `<option value="${p.id}">${p.name}</option>`).join("");
function syncProvider() {
  const u = normUrl($("baseUrl").value);
  const hit = PROVIDERS.find((p) => p.url && normUrl(p.url) === u);
  $("provider").value = hit ? hit.id : "custom";
  $("modelHelp").textContent = hit && hit.tip ? hit.tip : "点右边“获取模型列表”，从里面挑一个；也可以手动输入模型名";
}
$("provider").onchange = () => {
  const p = PROVIDERS.find((x) => x.id === $("provider").value);
  if (!p) return;
  if (p.id !== "custom") {
    $("baseUrl").value = p.url;
    if (p.model) $("model").value = p.model; else if (!$("model").value || $("model").dataset.auto) { $("model").value = ""; }
    $("timeoutSec").value = p.timeout;
    $("jsonMode").checked = true;
    $("modelList").innerHTML = "";
  }
  syncProvider(); syncThinking();
  show(p.id === "custom" ? "请自己填接口地址。" : "已填好接口地址。请填 API Key，再点“获取模型列表”挑模型，最后点保存。", "ok");
};
// ---------- 思考模式：按当前接口自动显示 / 换说明（写法和 lib/api.js 里的 thinkParams 保持一致） ----------
function detectThink(url) {
  let h = ""; try { h = new URL(url).hostname.toLowerCase(); } catch { return null; }
  if (/deepseek/.test(h)) return "DeepSeek";
  if (/(aliyuncs\.com|qianwenaiapi\.com)$/.test(h)) return "通义千问";
  if (/bigmodel\.cn$|(^|\.)z\.ai$/.test(h)) return "智谱 GLM";
  if (/volces\.com$/.test(h)) return "豆包";
  return null;
}
function thinkParams(base, mode) {
  if (mode !== "off" && mode !== "on") return {};
  const on = mode === "on"; let h = ""; try { h = new URL(base).hostname.toLowerCase(); } catch { return {}; }
  if (/deepseek/.test(h) || /bigmodel\.cn$/.test(h) || /(^|\.)z\.ai$/.test(h) || /volces\.com$/.test(h)) return { thinking: { type: on ? "enabled" : "disabled" } };
  if (/(aliyuncs\.com|qianwenaiapi\.com)$/.test(h)) return { enable_thinking: on };
  return {};
}
function parseExtra(s) { if (!s) return {}; try { const o = JSON.parse(s); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; } catch { return {}; } }
function syncThinking() {
  const name = detectThink($("baseUrl").value.trim());
  const sel = $("thinkingMode");
  $("thinkName").textContent = name ? `（当前：${name}）` : "";
  sel.disabled = !name;
  $("thinkHelp").textContent = name
    ? "有些新模型强制思考、关不掉，这种情况会自动忽略这个开关，不影响使用。"
    : "这一家没有统一的思考开关，所以这里用不了。想控制的话，在下面“额外请求参数”里按这家的文档写（点开下面的示例看看）。";
}
$("baseUrl").addEventListener("input", () => { syncProvider(); syncThinking(); });

// ---------- 获取模型列表：GET {接口地址}/models ----------
async function fetchModels(base, key, listEl, btn) {
  if (!base) return show("请先填接口地址。", "bad");
  btn.disabled = true; show("正在获取模型列表…");
  try {
    if (!(await grant([base]))) throw new Error("没有获得访问该接口网站的授权");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    const resp = await fetch(base.replace(/\/+$/, "") + "/models", { signal: ctrl.signal, headers: key ? { Authorization: "Bearer " + key } : {} }).finally(() => clearTimeout(timer));
    if (!resp.ok) {
      const hint = { 401: "API Key 不对或已失效；也可能 Key 和地址对不上（国内站/国际站、不同地域的 Key 不通用）", 403: "这个 Key 没有权限", 404: "这家服务商没有提供模型列表，请手动输入模型名" }[resp.status] || "接口返回了错误";
      throw new Error(`${hint}（${resp.status}）`);
    }
    const d = await resp.json();
    const arr = Array.isArray(d) ? d : Array.isArray(d.data) ? d.data : Array.isArray(d.models) ? d.models : [];
    const ids = [...new Set(arr.map((x) => String(x.id || x.name || x).replace(/^models\//, "")).filter(Boolean))]
      .filter((id) => !/embed|rerank|whisper|tts|moderation|dall-e|image-gen|bge-|speech/i.test(id))
      .sort();
    if (!ids.length) throw new Error("没读到模型，请手动输入模型名");
    // 模型 id 来自服务端响应，必须完整转义，不能只转义双引号
    listEl.innerHTML = ids.map((id) => `<option value="${esc(id)}"></option>`).join("");
    show(`找到 ${ids.length} 个模型。点“模型”输入框，会弹出列表（也可以先清空输入框再点）。`, "ok");
  } catch (e) {
    const m = e.name === "AbortError" ? "连接超时" : e instanceof TypeError ? "连不上：地址写错了、网络不通，或本地服务没启动" : e.message;
    show("获取失败：" + m, "bad");
  } finally { btn.disabled = false; }
}
$("fetchModels").onclick = () => fetchModels($("baseUrl").value.trim(), $("apiKey").value.trim(), $("modelList"), $("fetchModels"));
$("fetchVision").onclick = () => fetchModels($("visionBaseUrl").value.trim() || $("baseUrl").value.trim(), $("visionApiKey").value.trim() || $("apiKey").value.trim(), $("visionList"), $("fetchVision"));
// 输入框里已经有内容时，浏览器只会显示匹配的项；双击清空，方便看全部
["model", "visionModel"].forEach((id) => $(id).addEventListener("dblclick", () => { $(id).value = ""; }));

$("save").onclick = async () => {
  const s = readForm();
  if (s.extraBody) {
    let ok = false; try { const o = JSON.parse(s.extraBody); ok = o && typeof o === "object" && !Array.isArray(o); } catch {}
    if (!ok) return show("“额外请求参数”不是正确的 JSON（要像 {\"enable_thinking\": false} 这样，用英文双引号）。", "bad");
  }
  try {
    // 只申请用户自己填的模型接口域名
    if (!(await grant([s.baseUrl, s.visionBaseUrl, s.updateUrl]))) return show("没有获得访问该地址的授权，调用会失败。", "bad");
  } catch { return show("地址格式不对。", "bad"); }
  await chrome.storage.local.set(s);
  show("已保存 ✓", "ok");
};

$("test").onclick = async () => {
  const s = readForm();
  const btn = $("test");
  if (!s.baseUrl || !s.apiKey || !s.model) return show("请先填好接口地址、API Key 和模型名。", "bad");
  btn.disabled = true; show("正在连接…");
  try {
    if (!(await grant([s.baseUrl]))) throw new Error("没有获得访问该接口网站的授权");
    const body = { model: s.model, temperature: 0, max_tokens: 16, messages: [{ role: "user", content: "请只回复：OK" }] };
    const auto = thinkParams(s.baseUrl, s.thinkingMode);
    Object.assign(body, auto);
    for (const [k, v] of Object.entries(parseExtra(s.extraBody))) if (k !== "model" && k !== "messages") { body[k] = v; delete auto[k]; }
    const t0 = performance.now();
    const post = async (b) => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 30000);
      return fetch(s.baseUrl.replace(/\/+$/, "") + "/chat/completions", {
        method: "POST", signal: ctrl.signal,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + s.apiKey },
        body: JSON.stringify(b)
      }).finally(() => clearTimeout(timer));
    };
    let resp = await post(body), ignored = false;
    if (resp.status === 400 && Object.keys(auto).length) { Object.keys(auto).forEach((k) => delete body[k]); ignored = true; resp = await post(body); }
    const ms = Math.round(performance.now() - t0);
    if (!resp.ok) {
      const hint = { 401: "API Key 不对或已失效；也可能 Key 和地址对不上（国内站/国际站、不同地域的 Key 不通用）", 402: "账户余额不足", 404: "接口地址或模型名不对", 429: "请求太频繁或额度用完" }[resp.status] || "接口返回了错误";
      let detail = ""; try { detail = (await resp.text()).slice(0, 120); } catch {}
      throw new Error(`${hint}（${resp.status}）${detail ? " " + detail : ""}`);
    }
    const d = await resp.json();
    const txt = (d.choices?.[0]?.message?.content || "").trim().slice(0, 30);
    show(`连接成功 ✓（${ms} 毫秒）${txt ? "，模型回复：" + txt : ""}${ignored ? "。这个模型不认“思考开关”，已自动忽略" : ""}`, "ok");
  } catch (e) {
    const m = e.name === "AbortError" ? "连接超时" : e instanceof TypeError ? "连不上：地址写错了、网络不通，或本地服务没启动（Ollama 需要设置 OLLAMA_ORIGINS）" : e.message;
    show("连接失败：" + m, "bad");
  } finally { btn.disabled = false; }
};

// ================= 免费版 =================
// 不再显示激活/试用；保留 licenseStatus 只用于“复制版本信息”里带机器码，方便排查。
const licSend = (m) => chrome.runtime.sendMessage(m);

$("copyVer").onclick = async () => {
  const m = $("verMsg");
  m.textContent = ""; m.className = "help";
  try {
    const r = await licSend({ type: "licenseStatus" });
    const s = r && r.status;
    const text = [
      "AI 阅卷助手 v" + chrome.runtime.getManifest().version + "（免费版）",
      "开发：艾克的Ai工坊",
      "授权：免费使用，无需激活码",
      s && s.machine ? "机器码：" + s.machine : "",
      "浏览器：" + navigator.userAgent
    ].filter(Boolean).join("\n");
    await navigator.clipboard.writeText(text);
    m.textContent = "已复制 ✓";
    m.className = "help ok";
    setTimeout(() => { if (m.textContent === "已复制 ✓") m.textContent = ""; }, 1800);
  } catch (e) {
    m.textContent = "复制失败，请手动截图版本信息。";
    m.className = "help bad";
  }
};

