import { gradeSample, summarize, pickBest } from "../lib/compare-core.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const f2 = (v) => (v == null ? "-" : v.toFixed(2));
const pc = (v) => (v == null ? "-" : Math.round(v * 100) + "%");

const PROVIDERS = [
  { id: "deepseek", name: "DeepSeek", url: "https://api.deepseek.com", model: "deepseek-flash" },
  { id: "openai", name: "OpenAI", url: "https://api.openai.com/v1", model: "" },
  { id: "qwen", name: "通义千问·北京（新地址）", url: "https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1", model: "" },
  { id: "qwen-old", name: "通义千问·北京（旧地址）", url: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "" },
  { id: "qwen-sg", name: "通义千问·新加坡", url: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", model: "" },
  { id: "qwen-us", name: "通义千问·美国", url: "https://dashscope-us.aliyuncs.com/compatible-mode/v1", model: "" },
  { id: "qwen-hk", name: "通义千问·香港", url: "https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1", model: "" },
  { id: "zhipu", name: "智谱 GLM", url: "https://open.bigmodel.cn/api/paas/v4", model: "" },
  { id: "moonshot", name: "Kimi·国内站", url: "https://api.moonshot.cn/v1", model: "" },
  { id: "moonshot-ai", name: "Kimi·国际站", url: "https://api.moonshot.ai/v1", model: "" },
  { id: "doubao", name: "豆包（火山方舟）", url: "https://ark.cn-beijing.volces.com/api/v3", model: "" },
  { id: "gemini", name: "Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai", model: "" },
  { id: "siliconflow", name: "硅基流动·国内站", url: "https://api.siliconflow.cn/v1", model: "" },
  { id: "siliconflow-com", name: "硅基流动·国际站", url: "https://api.siliconflow.com/v1", model: "" },
  { id: "openrouter", name: "OpenRouter", url: "https://openrouter.ai/api/v1", model: "" },
  { id: "ollama", name: "本地 Ollama", url: "http://localhost:11434/v1", model: "" },
  { id: "custom", name: "其他", url: "", model: "" }
];
const normUrl = (u) => String(u || "").trim().replace(/\/+$/, "").toLowerCase();
const provOf = (url) => (PROVIDERS.find((p) => p.url && normUrl(p.url) === normUrl(url)) || PROVIDERS[PROVIDERS.length - 1]).id;

const TEMPLATE = (wide) => `
${wide
  ? `<header><div class="logo">⚖</div><div><h1>模型对比</h1><p>拿你自己批过的卷子，让几个 AI 各批一遍，看谁的分数最接近你。</p></div></header>`
  : `<div class="card"><div class="lbl">模型对比 <small>拿你批过的卷子，让几个 AI 各批一遍，看谁最接近你</small></div>
      <div class="btns"><button type="button" class="mini" data-r="pop">↗ 在大窗口打开</button></div></div>`}
<div class="card"><h3>① 比哪道题</h3><div data-r="qinfo"></div></div>
<div class="card">
  <h3>② 样本卷子 <small>放手写图片，每份填上“你打的分”</small></h3>
  <div class="btns">
    <button type="button" class="mini primary" data-r="addImg">＋ 添加手写图片</button>
    <input data-r="fileIn" type="file" accept="image/*" multiple hidden />
  </div>
  <div class="samples" data-r="samples"></div>
  <div class="help" data-r="sampHint"></div>
  <div class="help">样本只在这里临时保存，关掉就没了（手写图片很占地方，也涉及学生信息）。建议 20 份左右，满分、半对、零分、字迹难认的都放一些。</div>
</div>
<div class="card">
  <h3>③ 要比哪几个模型</h3>
  <div data-r="models"></div>
  <div class="btns"><button type="button" class="mini" data-r="addModel">＋ 再加一个模型</button></div>
  <div class="help">手写图片需要“能看图”的模型，不能看图的会显示失败。第一行默认是设置页里的主模型。地址和 Key 只存在这台电脑的浏览器里。</div>
</div>
<div class="card">
  <h3>④ 开始比</h3>
  <div class="btns"><button type="button" class="primary" data-r="run">开始对比</button><button type="button" class="mini" data-r="stop" hidden>停止</button></div>
  <div class="help" data-r="est"></div>
  <div class="prog"><div data-r="bar"></div></div>
  <div class="help" data-r="msg"></div>
</div>
<div class="card" data-r="resCard" hidden>
  <h3>结果</h3>
  <div data-r="verdict"></div>
  <div data-r="summary"></div>
  <details><summary>每一份的明细</summary><div class="scroll" data-r="detail"></div></details>
  <div class="btns"><button type="button" class="mini" data-r="csv">导出 CSV</button></div>
</div>`;

export function mount(root) {
  const wide = root.classList.contains("wide");
  root.innerHTML = TEMPLATE(wide);
  const $ = (n) => root.querySelector(`[data-r="${n}"]`);
  const S = { prof: null, q: null, pid: "", redact: true, samples: [], models: [], results: null, running: false, cancel: false, uid: 1 };

  // ---------- 题目（直接读侧边栏里存的方案；你一改就会同步）----------
  async function loadProfile() {
    const o = await chrome.storage.local.get(["profiles", "active", "redact"]);
    S.redact = o.redact !== false;
    const profs = o.profiles || {};
    S.pid = profs[o.active] ? o.active : Object.keys(profs)[0] || "";
    S.prof = profs[S.pid] || null;
    S.q = S.prof ? { type: S.prof.type, maxScore: Number(S.prof.maxScore), step: Number(S.prof.step) || 0.5, stem: "", referenceAnswer: S.prof.referenceAnswer || "", rubric: S.prof.rubric || "" } : null;
    renderQ(); renderEst();
  }
  function renderQ() {
    const p = S.prof, q = S.q;
    const hasTab = !!document.querySelector('[data-tab="answer"]');
    const go = hasTab ? ` <button type="button" class="mini" data-r="goAnswer">去「① 答案」页</button>` : "";
    if (!p) { $("qinfo").innerHTML = `<div class="q">还没有题目方案。请先填好标准答案和满分。${go}</div>`; return; }
    const warn = [];
    if (!(q.maxScore > 0)) warn.push("满分没填好");
    if (!q.referenceAnswer.trim()) warn.push("标准答案还是空的");
    $("qinfo").innerHTML = `<b>${esc(p.name)}</b> · 满分 ${q.maxScore || "?"} · 标准答案 ${q.referenceAnswer.length} 字 · 细则 ${q.rubric.length} 字
      ${warn.length ? `<div class="q">${warn.join("，")}。${go}</div>` : ""}
      <div class="help">比的是当前选中的方案；在「① 答案」页切换方案，这里会跟着变。</div>`;
  }
  $("qinfo").addEventListener("click", (e) => { if (e.target.dataset.r === "goAnswer") document.querySelector('[data-tab="answer"]')?.click(); });
  const pop = $("pop");
  if (pop) pop.onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL("compare/compare.html") });
  chrome.storage.onChanged.addListener((ch) => { if (ch.profiles || ch.active || ch.redact) loadProfile(); });
  window.addEventListener("cmp-show", loadProfile);

  // ---------- 样本 ----------
  async function toDataUrl(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url; await img.decode();
      const k = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL("image/jpeg", 0.88);
    } finally { URL.revokeObjectURL(url); }
  }
  function hint() {
    const n = S.samples.length, filled = S.samples.filter((s) => typeof s.teacher === "number").length;
    $("sampHint").textContent = n ? `共 ${n} 份，其中 ${filled} 份填了你的分${filled < n ? "（没填的只让模型批一遍，不参与比较）" : ""}。${filled < 10 ? "至少 10 份，结论才有点参考价值。" : ""}` : "还没有样本。";
  }
  function renderSamples() {
    $("samples").innerHTML = S.samples.map((s, i) => `<div class="samp" data-i="${i}">
      <div class="row"><span class="tag">${s.kind === "image" ? "手写" : "文字"}</span><span>#${i + 1}</span><button class="x mini" data-act="del" type="button">删</button></div>
      ${s.kind === "image" ? `<img class="thumb" src="${s.dataUrl}">` : `<div class="txt">${esc(s.text)}</div>`}
      <div class="row">你打 <input type="number" step="0.5" min="0" data-f="teacher" value="${s.teacher ?? ""}" placeholder="?"> 分</div></div>`).join("");
    hint(); renderEst();
  }
  $("samples").addEventListener("input", (e) => {
    const d = e.target.closest(".samp"); if (!d || e.target.dataset.f !== "teacher") return;
    const v = e.target.value; S.samples[+d.dataset.i].teacher = v === "" ? null : Number(v); hint();
  });
  $("samples").addEventListener("click", (e) => {
    const b = e.target.closest("[data-act=del]"); if (!b) return;
    S.samples.splice(+b.closest(".samp").dataset.i, 1); renderSamples();
  });
  $("addImg").onclick = () => $("fileIn").click();
  $("fileIn").onchange = async (e) => {
    for (const f of e.target.files) {
      try { S.samples.push({ id: S.uid++, kind: "image", dataUrl: await toDataUrl(f), teacher: null }); }
      catch { $("msg").textContent = "有一张图读不出来：" + f.name; }
    }
    e.target.value = ""; renderSamples();
  };

  // ---------- 模型 ----------
  async function loadModels() {
    const o = await chrome.storage.local.get(["baseUrl", "apiKey", "model", "cmpModels"]);
    S.models = Array.isArray(o.cmpModels) && o.cmpModels.length ? o.cmpModels : [
      o.baseUrl || o.model
        ? { on: true, prov: provOf(o.baseUrl), baseUrl: o.baseUrl || "", apiKey: o.apiKey || "", model: o.model || "" }
        : { on: true, prov: "deepseek", baseUrl: PROVIDERS[0].url, apiKey: o.apiKey || "", model: PROVIDERS[0].model },
      { on: true, prov: "qwen", baseUrl: PROVIDERS[2].url, apiKey: "", model: "" }
    ];
    renderModels();
  }
  function renderModels() {
    $("models").innerHTML = S.models.map((m, i) => `<div class="mrow" data-i="${i}">
      <div class="top"><label class="chk"><input type="checkbox" data-f="on" ${m.on ? "checked" : ""}>参与</label>
        <select data-f="prov">${PROVIDERS.map((p) => `<option value="${p.id}" ${p.id === m.prov ? "selected" : ""}>${p.name}</option>`).join("")}</select>
        <button data-act="del" type="button" class="mini">删</button></div>
      <input data-f="baseUrl" type="text" placeholder="接口地址" value="${esc(m.baseUrl)}">
      <input data-f="apiKey" type="password" autocomplete="off" placeholder="API Key" value="${esc(m.apiKey)}">
      <div class="mn"><input data-f="model" type="text" list="cmpml${i}" placeholder="模型名" value="${esc(m.model)}"><button data-act="list" type="button" class="mini">列表</button></div>
      <datalist id="cmpml${i}">${(m.list || []).map((x) => `<option value="${esc(x)}"></option>`).join("")}</datalist></div>`).join("");
    renderEst();
  }
  const saveModels = () => chrome.storage.local.set({ cmpModels: S.models.map(({ list, ...r }) => r) });
  $("models").addEventListener("input", (e) => {
    const r = e.target.closest(".mrow"); if (!r || !e.target.dataset.f) return;
    const m = S.models[+r.dataset.i], f = e.target.dataset.f;
    m[f] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
    if (f === "baseUrl") m.prov = provOf(m.baseUrl);
    renderEst();
  });
  $("models").addEventListener("change", (e) => {
    const r = e.target.closest(".mrow"); if (!r || e.target.dataset.f !== "prov") return;
    const m = S.models[+r.dataset.i], p = PROVIDERS.find((x) => x.id === e.target.value);
    m.prov = p.id; if (p.id !== "custom") { m.baseUrl = p.url; if (p.model) m.model = p.model; m.list = []; }
    renderModels();
  });
  $("models").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-act]"); if (!b) return;
    const i = +b.closest(".mrow").dataset.i, m = S.models[i];
    if (b.dataset.act === "del") { S.models.splice(i, 1); renderModels(); return; }
    if (!m.baseUrl) return ($("msg").textContent = "请先填接口地址。");
    try {
      const u = new URL(m.baseUrl), origin = `${u.protocol}//${u.hostname}/*`;
      if (!(await chrome.permissions.contains({ origins: [origin] })) && !(await chrome.permissions.request({ origins: [origin] }))) throw new Error("没有获得访问这个网站的授权");
      const resp = await fetch(m.baseUrl.replace(/\/+$/, "") + "/models", { headers: m.apiKey ? { Authorization: "Bearer " + m.apiKey } : {} });
      if (!resp.ok) throw new Error("接口返回 " + resp.status + "（可能这家不提供列表，请手动输入模型名）");
      const d = await resp.json(); const arr = Array.isArray(d) ? d : d.data || d.models || [];
      m.list = [...new Set(arr.map((x) => String(x.id || x.name || x).replace(/^models\//, "")))].filter((id) => !/embed|rerank|whisper|tts|moderation|dall-e|speech/i.test(id)).sort();
      renderModels(); $("msg").textContent = `找到 ${m.list.length} 个模型，点“模型名”输入框选。`;
    } catch (err) { $("msg").textContent = "获取失败：" + err.message; }
  });
  $("addModel").onclick = () => { S.models.push({ on: true, prov: "custom", baseUrl: "", apiKey: "", model: "" }); renderModels(); };

  const active = () => S.models.filter((m) => m.on && m.baseUrl && m.apiKey && m.model);
  const callsOf = (ms) => ms.length * S.samples.reduce((a, s) => a + (s.kind === "image" ? 2 : 1), 0);
  function renderEst() {
    const ms = active();
    $("est").textContent = S.samples.length && ms.length ? `${ms.length} 个模型 × ${S.samples.length} 份样本，约调用 ${callsOf(ms)} 次（费用以各家后台为准）。` : "";
  }

  // ---------- 运行 ----------
  $("stop").onclick = () => { S.cancel = true; $("msg").textContent = "正在停止…"; };
  $("run").onclick = async () => {
    if (S.running) return;
    const ms = active();
    if (!S.q || !(S.q.maxScore > 0) || !S.q.referenceAnswer.trim()) return ($("msg").textContent = "题目没设好：请先填好标准答案和满分。");
    if (!S.samples.length) return ($("msg").textContent = "请先添加样本卷子。");
    if (ms.length < 2) return ($("msg").textContent = "至少要勾选 2 个填全了（地址、Key、模型名）的模型才能比。");
    try {
      const origins = [...new Set(ms.map((m) => { const u = new URL(m.baseUrl); return `${u.protocol}//${u.hostname}/*`; }))];
      if (!(await chrome.permissions.contains({ origins })) && !(await chrome.permissions.request({ origins }))) return ($("msg").textContent = "没有获得访问这些接口网站的授权，没法比。");
    } catch { return ($("msg").textContent = "有接口地址格式不对。"); }
    saveModels();
    S.running = true; S.cancel = false; $("run").disabled = true; $("stop").hidden = false; $("resCard").hidden = true;
    const snap = S.samples.slice();
    const results = ms.map(() => snap.map(() => null));
    const tasks = []; ms.forEach((m, j) => snap.forEach((s, i) => tasks.push([j, i])));
    let done = 0, next = 0;
    const upd = () => { $("bar").style.width = Math.round((done / tasks.length) * 100) + "%"; $("msg").textContent = `进行中 ${done} / ${tasks.length}…`; };
    upd();
    const worker = async () => {
      while (next < tasks.length && !S.cancel) {
        const [j, i] = tasks[next++];
        results[j][i] = await gradeSample(ms[j], snap[i], S.q, { redact: S.redact });
        done++; upd();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    S.running = false; $("run").disabled = false; $("stop").hidden = true;
    $("msg").textContent = S.cancel ? `已停止（完成了 ${done} / ${tasks.length}），下面是跑完的部分。` : "跑完了。";
    S.results = { ms: ms.map(({ apiKey, list, ...r }) => r), results, snap, q: S.q };
    renderResults();
  };

  // ---------- 结果 ----------
  function renderResults() {
    const { ms, results, snap, q } = S.results;
    const rows = summarize(ms, snap, results, q);
    const nCmp = snap.filter((s) => typeof s.teacher === "number").length;
    const { best, note } = pickBest(rows, nCmp);
    $("resCard").hidden = false;
    $("verdict").innerHTML = `<div class="verdict">${best
      ? `按这 ${nCmp} 份样本，<b>${esc(best.name)}</b> 最接近你：平均差 <b>${f2(best.mad)}</b> 分，${pc(best.within1)} 的卷子差在 1 分以内。${note ? "<br>" + esc(note) : ""}`
      : esc(note)}<div class="help">这只是这一批样本的结果，换一批卷子可能不一样。</div></div>`;
    const sorted = rows.slice().sort((a, b) => (a.mad ?? 99) - (b.mad ?? 99));
    $("summary").innerHTML = sorted.map((r) => `<div class="mcard ${best && r.j === best.j ? "best" : ""}">
      <div class="mh"><b>${esc(r.name)}</b>${best && r.j === best.j ? ' <span class="tag ok">最接近你</span>' : ""}${r.eligible ? "" : ' <span class="tag warn">不计入排名</span>'}</div>
      <div class="mbig">${f2(r.mad)}<small> 分（平均和你差）</small></div>
      <div class="kv"><span>差≤1分</span><b>${pc(r.within1)}</b><span>完全一致</span><b>${pc(r.exact)}</b>
        <span>偏高/偏低</span><b>${r.bias == null ? "-" : (r.bias > 0 ? "偏高 " : r.bias < 0 ? "偏低 " : "") + f2(Math.abs(r.bias))}</b><span>失败</span><b>${r.fail}</b>
        <span>看不清标记</span><b>${r.marks}</b><span>平均耗时</span><b>${r.sec == null ? "-" : r.sec.toFixed(1) + " 秒"}</b>
        <span>tokens</span><b>${r.tok}</b><span>费用</span><b>${r.cost == null ? "只有 DeepSeek 算得出" : r.cost.toFixed(3) + " 元"}</b></div>
      ${r.fail && r.firstErr ? `<div class="help q">失败原因：${esc(r.firstErr)}</div>` : ""}</div>`).join("") +
      `<div class="help">“不计入排名”：失败超过三成，或没有可比的卷子。“看不清标记”是模型读手写时标了【?】的次数，越多说明它越没把握。</div>`;
    const head = `<tr><th>#</th><th>样本</th><th>你</th>${ms.map((m) => `<th>${esc(m.model)}</th>`).join("")}</tr>`;
    const body = snap.map((s, i) => `<tr><td>${i + 1}</td><td>${s.kind === "image" ? `<img class="thumb" src="${s.dataUrl}">` : esc(s.text.slice(0, 30))}</td><td><b>${s.teacher ?? "-"}</b></td>` +
      ms.map((m, j) => {
        const r = results[j][i]; if (!r) return "<td>-</td>";
        if (!r.ok) return `<td><span class="d2">失败</span><div class="help">${esc(r.error)}</div></td>`;
        const d = typeof s.teacher === "number" ? r.score - s.teacher : null;
        const cls = d == null ? "" : Math.abs(d) < 0.01 ? "d0" : Math.abs(d) <= 1 ? "d1" : "d2";
        return `<td><span class="${cls}">${r.score}</span>${d == null || Math.abs(d) < 0.01 ? "" : ` <span class="help">(${d > 0 ? "+" : ""}${d})</span>`}` +
          (r.tr ? `<details><summary>读到的字</summary>${esc(r.tr).replace(/【\?】/g, '<b class="q">【?】</b>')}</details>` : "") + `</td>`;
      }).join("") + `</tr>`).join("");
    $("detail").innerHTML = `<table class="rt">${head}${body}</table><div class="help">绿 = 和你一样；黄 = 差 1 分以内；红 = 差得多。手写样本点“读到的字”，能看到模型把字读成了什么。</div>`;
    root.scrollIntoView?.({ block: "nearest" });
    $("resCard").scrollIntoView?.({ behavior: "smooth", block: "start" });
  }
  $("csv").onclick = () => {
    const { ms, results, snap } = S.results;
    const rows = [["序号", "类型", "你的分", ...ms.map((m) => m.model)]];
    snap.forEach((s, i) => rows.push([i + 1, s.kind === "image" ? "手写图片" : "文字", s.teacher ?? "", ...ms.map((m, j) => { const r = results[j][i]; return !r ? "" : r.ok ? r.score : "失败"; })]));
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" })); a.download = "模型对比.csv"; a.click(); URL.revokeObjectURL(a.href);
  };

  loadProfile(); loadModels(); renderSamples();
}

const __root = document.getElementById("cmpRoot");
if (__root) mount(__root);
