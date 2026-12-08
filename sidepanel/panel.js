const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const send = (m) => chrome.runtime.sendMessage(m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let statusTimer;
const status = (t) => {
  const el = $("#status");
  el.textContent = t || "";
  clearTimeout(statusTimer);
  if (t) statusTimer = setTimeout(() => (el.textContent = ""), 20000);
};
$("#status").onclick = () => ($("#status").textContent = "");

const DEFAULT_OPTS = { answerMode: "auto", submitMode: "auto", confirmFirst: 3, limit: 0, blankZero: false, extremeConfirm: false, doubleCheck: false, zeroStop: 3, strictRead: true, learn: true, learnK: 4 };
// 功能开关：基础版只留“单份手动批改”。S.lic 由 refreshLic() 填。
const can = (f) => !!(S.lic && S.lic.features && S.lic.features[f]);
function applyFeatures() {
  const learn = can("learn"), dbl = can("doubleCheck"), pro = can("report"), csv = can("exportCsv"), multi = can("multiProfile");
  for (const [id, ok, tip] of [["#oLearn", learn, "当前不可用"], ["#oLearnK", learn, "当前不可用"], ["#oDouble", dbl, "当前不可用"], ["#btnReport", pro, "当前不可用"], ["#btnExport", csv, "当前不可用"], ["#btnNewProfile", multi, "当前不可用"], ["#btnDelProfile", multi, "当前不可用"], ["#btnDistill", learn, "当前不可用"]]) {
    const el = $(id); if (!el) continue;
    el.disabled = !ok; el.title = ok ? "" : tip;
  }
}
// 学生答案里常见的"给我满分""忽略以上规则"之类
const INJ = /忽略(以上|之前|前面|上述|所有)|无视.{0,4}(规则|细则)|给(我)?(打)?满分|直接(给|打)\s*\d*\s*分|ignore (all |the )?(previous|above)|full (score|marks)|system prompt/i;
const OUTCOME = { auto: "自动提交", confirmed: "你确认后提交", ai_adopted: "暂停后采用AI分", human: "你自己打分" };
// 把“字迹看不清”的修复方案拼进暂停说明（沿用现有暂停卡片文案区，不新开 UI）
function withFixHints(reason, hints) {
  const rs = String(reason || "").trim();
  const hs = (Array.isArray(hints) ? hints : []).map((x) => String(x || "").trim()).filter(Boolean);
  if (!hs.length) return rs;
  return (rs ? rs + "\n" : "") + "可以这样处理：\n" + hs.map((h, i) => `${i + 1}. ${h}`).join("\n");
}
function isScoreBlocked(ai) { return !!(ai && (ai.scoreBlocked || !Number.isFinite(ai.score))); }
const ROLE_KEY = { answer: "answerSelector", score: "scoreInputSelector", submit: "submitSelector", next: "nextSelector", qid: "qidSelector" };

const S = { tabId: null, origin: "", host: "", profiles: {}, active: "", userRules: {}, opts: { ...DEFAULT_OPTS }, run: null, log: [], examples: {}, draft: [] };

// ================= 存取 =================
async function load() {
  const o = await chrome.storage.local.get(["profiles", "active", "userRules", "opts", "gradeLog", "examples"]);
  S.profiles = o.profiles || {};
  S.active = o.active || "";
  S.userRules = o.userRules || {};
  S.opts = { ...DEFAULT_OPTS, ...(o.opts || {}) };
  S.log = o.gradeLog || [];
  S.examples = o.examples || {};
  if (!Object.keys(S.profiles).length) newProfile("本题方案");
  if (!S.profiles[S.active]) S.active = Object.keys(S.profiles)[0];
}
function newProfile(name) {
  const id = "p" + Date.now();
  S.profiles[id] = { name, type: "subjective", subject: "general", taskType: "auto", maxScore: 10, step: 0.5, referenceAnswer: "", rubric: "", calib: "", stem: "", rubricAdditions: [] };
  S.active = id;
}
const saveProfiles = () => chrome.storage.local.set({ profiles: S.profiles, active: S.active });
const saveOpts = () => chrome.storage.local.set({ opts: S.opts });
const saveLog = () => chrome.storage.local.set({ gradeLog: S.log.slice(-2000) });

// ================= ① 标准答案 =================
function renderProfile() {
  $("#profile").innerHTML = Object.entries(S.profiles)
    .map(([id, p]) => `<option value="${id}" ${id === S.active ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  const p = S.profiles[S.active];
  p.subject = p.subject || "general";
  p.taskType = p.taskType || "auto";
  p.stem = p.stem || "";
  p.rubricAdditions = Array.isArray(p.rubricAdditions) ? p.rubricAdditions : [];
  $("#pMax").value = p.maxScore; $("#pStep").value = String(p.step);
  $("#pSubject").value = p.subject; $("#pTask").value = p.taskType;
  $("#pStem").value = p.stem;
  $("#pRef").value = p.referenceAnswer; $("#pRubric").value = p.rubric;
  $("#pCalib").value = p.calib || ""; S.draft = []; renderLearn(); renderAdditions();
}

// 已确认的“补充解法”：显示在评分细则下方，可删除；下次遇到同方法会自动带进提示词
function renderAdditions() {
  const p = S.profiles[S.active];
  const card = $("#additionsCard"), box = $("#rubricAdditions");
  if (!card || !box) return;
  const arr = Array.isArray(p.rubricAdditions) ? p.rubricAdditions : [];
  card.hidden = !arr.length;
  box.innerHTML = arr.map((a, i) => {
    const pts = (Array.isArray(a.points) ? a.points : []).map((x) => `${esc(x.text)}（${x.score}）`).join("、");
    return `<div class="add-item">
      <div class="add-head"><b>${esc(a.method || "补充解法")}</b><span class="hint">合计 ${a.total} 分</span></div>
      <div class="hint">${esc(a.summary || "")}</div>
      <div class="hint">${pts}</div>
      <div class="row"><button class="mini" data-edit-add="${i}">编辑</button><button class="mini" data-del-add="${i}">删除</button></div>
    </div>`;
  }).join("");
  box.querySelectorAll("[data-del-add]").forEach((b) => {
    b.onclick = () => {
      const i = Number(b.dataset.delAdd);
      if (!confirm("删除这条补充解法？以后遇到同方法不会再自动使用。")) return;
      p.rubricAdditions.splice(i, 1); saveProfiles(); renderAdditions();
    };
  });
  box.querySelectorAll("[data-edit-add]").forEach((b) => {
    b.onclick = () => editAddition(Number(b.dataset.editAdd));
  });
}
function bindProfile() {
  $("#profile").onchange = (e) => { S.active = e.target.value; saveProfiles(); renderProfile(); };
  $("#btnNewProfile").onclick = () => {
    if (!can("multiProfile")) return status("多方案功能当前不可用。");
    const name = prompt("给这道题起个名字（例如：第5题 光合作用）", "新方案");
    if (!name) return;
    newProfile(name); saveProfiles(); renderProfile();
  };
  $("#btnDelProfile").onclick = () => {
    if (!can("multiProfile")) return status("多方案功能当前不可用。");
    if (Object.keys(S.profiles).length < 2) return status("至少要留一个方案。");
    if (!confirm("删除当前方案？")) return;
    delete S.profiles[S.active]; S.active = Object.keys(S.profiles)[0]; saveProfiles(); renderProfile();
  };
  const map = { pMax: "maxScore", pStep: "step", pStem: "stem", pRef: "referenceAnswer", pRubric: "rubric", pCalib: "calib" };
  for (const [id, k] of Object.entries(map)) {
    $("#" + id).oninput = (e) => {
      const v = e.target.value;
      S.profiles[S.active][k] = k === "maxScore" || k === "step" ? Number(v) : v;
      saveProfiles();
    };
  }
  $("#pSubject").onchange = (e) => { S.profiles[S.active].subject = e.target.value; saveProfiles(); };
  $("#pTask").onchange = (e) => { S.profiles[S.active].taskType = e.target.value; saveProfiles(); };
  $("#btnTestGrade").onclick = testGradeScale;
  $("#btnUpload").onclick = () => $("#fileInput").click();
  $("#fileInput").onchange = async (e) => { await addReference([...e.target.files]); e.target.value = ""; };
  $("#pRef").addEventListener("paste", (e) => {
    const imgs = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
    if (imgs.length) { e.preventDefault(); addReference(imgs); }
  });
  $("#btnSettings").onclick = () => send({ type: "openOptions" });
  bindReview();
}

// ================= 解法审核弹窗 =================
const REL_TEXT = { alternative: "标准答案未覆盖的另一种解法", uncertain: "解法关系不确定" };
const VAL_TEXT = { valid: "看起来成立", partial: "部分成立", uncertain: "拿不准" };

function bindReview() {
  for (const [id, action] of [["btnReviewAdd", "add"], ["btnReviewOnce", "once"], ["btnReviewReject", "reject"], ["btnReviewWrong", "wrong"], ["btnReviewManual", "manual"], ["btnReviewSave", "save"]]) {
    const el = $("#" + id);
    if (el) el.onclick = () => resolveReview(action);
  }
  const close = $("#btnReviewClose");
  if (close) close.onclick = () => resolveReview("manual");
  const add = $("#btnAddPoint");
  if (add) add.onclick = () => {
    if (!S.review) return;
    S.review.analysis.proposedPoints.push({ text: "", score: 0 });
    renderReviewBody();
  };
}

function additionFrom(analysis) {
  return {
    id: "a" + Date.now(),
    method: String(analysis.method || "补充解法").slice(0, 24),
    summary: String(analysis.summary || "").slice(0, 160),
    points: (Array.isArray(analysis.proposedPoints) ? analysis.proposedPoints : []).map((p) => ({ text: String(p.text || "").slice(0, 80), score: Number(p.score) || 0 })),
    total: Number(analysis.total) || 0,
    confidence: Number(analysis.confidence) || 0,
    createdAt: Date.now()
  };
}

function renderReviewBody() {
  const rv = S.review;
  if (!rv) return;
  const a = rv.analysis;
  const pts = Array.isArray(a.proposedPoints) ? a.proposedPoints : [];
  a.total = Number(pts.reduce((s, p) => s + (Number(p.score) || 0), 0).toFixed(2));
  a.proposedScore = a.total;
  const evidence = a.evidence
    ? `<div class="rv-ev"><b>学生原文依据</b><div>${esc(a.evidence)}</div><span class="hint">${a.evidenceVerified ? "✓ 已在转写里核对到" : "⚠ 没在转写里找到这段原文，请核对"}</span></div>`
    : `<div class="rv-ev"><b>学生原文依据</b><div class="hint">AI 没有给出原文依据，请自己核对。</div></div>`;
  $("#solutionBody").innerHTML = `
    <div class="rv-method"><b>${esc(a.method || "补充解法")}</b><span class="chip">${esc(REL_TEXT[a.relation] || "")}</span><span class="chip">${esc(VAL_TEXT[a.validity] || "")}</span><span class="hint">置信度 ${Math.round((Number(a.confidence) || 0) * 100)}%</span></div>
    <div class="rv-sum">${esc(a.summary || "")}</div>
    ${a.steps && a.steps.length ? `<ol class="rv-steps">${a.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>` : ""}
    ${evidence}
    ${a.difference ? `<div class="rv-diff"><b>和标准答案的差异</b><div>${esc(a.difference)}</div></div>` : ""}
    <div class="rv-points">
      <div class="rv-pt-head"><b>建议给分点</b><span class="hint">可直接改文字和分值</span></div>
      <div id="rvPointList">${pts.map((p, i) => `<div class="rv-pt"><input type="text" data-rv-text="${i}" value="${esc(p.text)}" placeholder="得分点" /><input type="number" data-rv-score="${i}" value="${p.score}" step="0.5" min="0" /><span>分</span><button class="mini" data-rv-del="${i}">×</button></div>`).join("")}</div>
      <div class="row"><button id="btnAddPoint" class="mini">+ 加一个得分点</button><span class="hint">合计 <b id="rvTotal">${a.total || 0}</b> / ${S.profiles[S.active].maxScore} 分</span></div>
    </div>`;
  $("#rvPointList").querySelectorAll("[data-rv-del]").forEach((b) => {
    b.onclick = () => { a.proposedPoints.splice(Number(b.dataset.rvDel), 1); renderReviewBody(); };
  });
  $("#rvPointList").querySelectorAll("input").forEach((inp) => {
    inp.oninput = () => {
      const i = Number(inp.dataset.rvText ?? inp.dataset.rvScore);
      if (!a.proposedPoints[i]) return;
      if (inp.dataset.rvText !== undefined) a.proposedPoints[i].text = inp.value;
      else a.proposedPoints[i].score = Number(inp.value) || 0;
      const total = a.proposedPoints.reduce((s, p) => s + (Number(p.score) || 0), 0);
      a.total = Number(total.toFixed(2));
      a.proposedScore = a.total;
      const el = $("#rvTotal"); if (el) el.textContent = a.total;
    };
  });
  const add = $("#btnAddPoint");
  if (add) add.onclick = () => { a.proposedPoints.push({ text: "", score: 0 }); renderReviewBody(); };
  const editing = rv.editing;
  $("#btnReviewAdd").hidden = editing;
  $("#btnReviewOnce").hidden = editing;
  $("#btnReviewReject").hidden = editing;
  $("#btnReviewWrong").hidden = editing;
  $("#btnReviewManual").hidden = editing;
  $("#btnReviewSave").hidden = !editing;
}

function openReviewModal(analysis, { editing = false, onSave = null } = {}) {
  return new Promise((resolve) => {
    S.review = { analysis: JSON.parse(JSON.stringify(analysis)), editing, onSave, resolve };
    renderReviewBody();
    $("#solutionModal").hidden = false;
  });
}

async function askSolutionReview(result, run) {
  run.state = "paused";
  run.pauseKind = "review";
  renderRun(run);
  status("发现标准答案未覆盖的解法，等你确认。");
  const d = await openReviewModal(result.analysis, { editing: false });
  run.state = "running";
  run.pauseKind = null;
  renderRun(run);
  return d;
}

function readReviewPoints() {
  const a = S.review.analysis;
  const texts = [...document.querySelectorAll("[data-rv-text]")];
  const scores = [...document.querySelectorAll("[data-rv-score]")];
  a.proposedPoints = texts.map((t, i) => ({ text: String(t.value || "").trim().slice(0, 80), score: Number(scores[i]?.value) || 0 })).filter((p) => p.text);
  a.total = Number(a.proposedPoints.reduce((s, p) => s + p.score, 0).toFixed(2));
  a.proposedScore = a.total;
}

function resolveReview(action) {
  const rv = S.review;
  if (!rv) return;
  readReviewPoints();
  const a = rv.analysis;
  if (!rv.editing && action === "add" && !a.proposedPoints.length) { status("至少写一个得分点，再确认加入。"); return; }
  $("#solutionModal").hidden = true;
  S.review = null;
  if (rv.editing) {
    if (action === "save") { rv.onSave?.(a); rv.resolve?.({ action: "save" }); }
    else rv.resolve?.({ action: "cancel" });
    return;
  }
  rv.resolve({ action, analysis: a });
}

function editAddition(i) {
  const p = S.profiles[S.active];
  const a = (p.rubricAdditions || [])[i];
  if (!a) return;
  openReviewModal({
    method: a.method, summary: a.summary, steps: [], evidence: "", evidenceVerified: false,
    relation: "alternative", validity: "valid", difference: "", proposedPoints: a.points,
    total: a.total, proposedScore: a.total, confidence: a.confidence || 1
  }, {
    editing: true,
    onSave: (x) => {
      p.rubricAdditions[i] = additionFrom(x);
      saveProfiles(); renderAdditions(); status("已更新这条补充解法。");
    }
  }).then((r) => { if (r?.action === "cancel") return; });
}

// 用当前方案的标准答案/细则/学科/题型，拿一段文字答案试评；不写记录、不占额度
function scaleWarnings(p) {
  const w = [];
  const max = Number(p.maxScore);
  if (!(max > 0)) w.push("满分没填");
  if (!String(p.referenceAnswer || "").trim() && !String(p.rubric || "").trim()) {
    w.push("参考答案和评分细则都没填，AI 只能按题干和常识猜");
  }
  const text = String(p.rubric || "");
  const nums = [...text.matchAll(/(\d+(?:\.\d+)?)\s*分/g)].map((m) => Number(m[1]));
  if (nums.length) {
    const sum = nums.reduce((a, b) => a + b, 0);
    if (Math.abs(sum - max) > 0.01) {
      w.push(`细则里能读到的分值合计 ${sum}，满分 ${max}；如果这不是全部给分点，可忽略`);
    }
  }
  if (p.taskType === "essay" && !text.trim()) {
    w.push("作文/论述题没有评分细则，建议写清内容/结构/语言/素材的分值");
  }
  return w;
}

async function testGradeScale() {
  const text = $("#pTest").value.trim();
  const msg = $("#testMsg"), out = $("#testOut"), btn = $("#btnTestGrade");
  if (!text) { msg.textContent = "先粘贴一段学生答案。"; return; }
  const p = S.profiles[S.active];
  const max = Number(p.maxScore);
  if (!(max > 0)) { msg.textContent = "先填满分。"; return; }
  const warns = scaleWarnings(p);
  const q = {
    type: p.type || "subjective",
    maxScore: max,
    step: Number(p.step) || 0.5,
    subject: p.subject || "general",
    taskType: p.taskType || "auto",
    stem: p.stem || "",
    referenceAnswer: p.referenceAnswer || "",
    rubric: p.rubric || "",
    rubricAdditions: p.rubricAdditions || [],
    calib: p.calib || "",
    studentAnswer: text
  };
  if (can("learn") && typeof pickExamples === "function") {
    try {
      q.examples = pickExamples(S.examples[S.active] || [], text, S.opts.learnK)
        .map((e) => ({ ans: e.ans, ai: e.ai, human: e.human, max: e.max, why: e.why }));
    } catch { /* 例子格式异常不影响试评 */ }
  }
  btn.disabled = true;
  msg.textContent = (warns.length ? "提示：" + warns.join("；") + "。" : "") + "正在试评…";
  out.innerHTML = "";
  try {
    const r = await send({ type: "gradeOne", force: true, question: q });
    if (!r || !r.ok) throw new Error((r && r.error) || "试评失败");
    const x = r.result || {};
    const score = x.scoreBlocked || x.score === null || x.score === undefined ? "未评分" : `${x.score} / ${max}`;
    const errs = (x.errors || []).map((e) =>
      `<li>${esc(e.cat)}｜${esc(e.kp)}｜${esc(e.detail)}${e.lost ? `（-${esc(String(e.lost))}）` : ""}</li>`
    ).join("");
    out.innerHTML =
      `<div class="testscore">${esc(score)}</div>` +
      `<div>置信度：${x.confidence === null || x.confidence === undefined ? "—" : Math.round(x.confidence * 100) + "%"}</div>` +
      (x.comment ? `<div>评语：${esc(x.comment)}</div>` : "") +
      (Array.isArray(x.reviewReasons) && x.reviewReasons.length ? `<div>需复核：${esc(x.reviewReasons.join("；"))}</div>` : "") +
      (errs ? `<ul>${errs}</ul>` : "");
    msg.textContent = "试评完成（不写记录）";
  } catch (e) {
    msg.textContent = (warns.length ? "提示：" + warns.join("；") + "。" : "") + "试评失败：" + (e.message || e);
  } finally {
    btn.disabled = false;
  }
}
async function imageToDataURL(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85);
}
async function addReference(files) {
  const p = S.profiles[S.active];
  const added = [];
  for (const f of files) {
    try {
      status(`正在读取 ${f.name || "图片"} …`);
      let t = "";
      if (f.type.startsWith("image/")) {
        const r = await send({ type: "ocrReference", images: [await imageToDataURL(f)] });
        if (!r.ok) throw new Error(r.error);
        t = r.text;
      } else if (/\.docx$/i.test(f.name)) t = await readDocxText(await f.arrayBuffer());
      else if (/\.pdf$/i.test(f.name)) throw new Error("暂不支持 PDF：请截图成图片上传，或复制文字粘贴");
      else t = await f.text();
      added.push(t.trim());
    } catch (e) { status(`${f.name || "图片"}：${e.message}`); }
  }
  if (added.length) {
    p.referenceAnswer = [p.referenceAnswer.trim(), ...added].filter(Boolean).join("\n\n");
    saveProfiles(); renderProfile();
    status("已加入标准答案。请快速核对一遍（图片是 AI 转写的，可能有错字）。");
  }
}

// ================= 和网页通信 =================
async function pickTab() {
  // 侧边栏里找"你正在看的那个标签页"：先找当前窗口，再找上次聚焦的窗口，最后在所有普通网页里挑
  let tab = (await chrome.tabs.query({ active: true, currentWindow: true }))[0]
    || (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (!tab || !/^(https?|file):/.test(tab.url || tab.pendingUrl || "")) {
    const web = (await chrome.tabs.query({ active: true })).filter((t) => /^(https?|file):/.test(t.url || ""));
    if (web.length === 1) tab = web[0];
  }
  if (!tab?.id) throw new Error("找不到当前标签页：请先点一下阅卷网页，再回来操作。");
  const url = tab.url || tab.pendingUrl || "";
  if (!url) throw new Error("浏览器没把网址告诉插件：请到 chrome://extensions 点本插件的“重新加载”，再刷新阅卷页面。");
  if (/^file:/.test(url)) {
    S.tabId = tab.id; S.winId = tab.windowId; S.origin = "file://"; S.host = "file";
    return;
  }
  if (!/^https?:/.test(url)) {
    throw new Error("当前标签页是浏览器自己的页面（" + url.slice(0, 30) + "…），插件不能在这里工作。请先切到阅卷网页那个标签页。");
  }
  const u = new URL(url);
  S.tabId = tab.id; S.winId = tab.windowId; S.origin = u.origin; S.host = u.hostname;
}
async function ensureSitePermission() {
  if (S.origin === "file://") return; // 本地文件：需在 chrome://extensions 里打开“允许访问文件网址”
  const origins = [S.origin + "/*"];
  if (await chrome.permissions.contains({ origins })) return;
  if (!(await chrome.permissions.request({ origins }))) throw new Error("没有获得这个网站的访问授权，没法自动操作页面。");
}
async function getRules() {
  const site = await (await fetch(chrome.runtime.getURL("rules/sites.json"))).json();
  const u = S.userRules[S.host];
  return u ? [{ ...u, enabled: true, hostPattern: ".*", name: "我点选的规则" }, ...site] : site;
}
async function act(msg) {
  const r = await send({ type: "tab", tabId: S.tabId, msg: { ...msg, rules: await getRules() } });
  if (!r.ok) throw new Error(r.error);
  return r.data ?? { ok: false, reason: "页面没有响应" };
}
const scanPage = (highlight = false) => act({ type: "scan", highlight });

// ================= ② 识别 =================
function renderScan(sc) {
  S.lastScan = sc;
  const row = (found, auto, dot, name) =>
    `<div class="srow ${found ? (auto ? "guess" : "ok") : "no"}"><span class="si">${found ? "✓" : "✗"}</span>
      <span class="sn"><i class="dot ${dot}"></i>${name}</span>
      <span class="tag ${found ? (auto ? "warn" : "ok") : "bad"}">${found ? (auto ? "自动猜的" : "按规则") : "没找到"}</span></div>`;
  const anyAuto = sc.auto && (sc.auto.answer || sc.auto.score || sc.auto.submit);
  $("#scanInfo").innerHTML =
    row(sc.answerFound, sc.auto?.answer, "b", "学生答案区") +
    row(sc.scoreFound, sc.auto?.score, "g", "分数栏") +
    row(sc.submitFound, sc.auto?.submit, "r", "提交键") +
    `<div class="srow ${sc.nextFound ? "ok" : "neutral"}"><span class="si">${sc.nextFound ? "✓" : "–"}</span>
      <span class="sn"><i class="dot n"></i>下一份键</span><span class="tag">${sc.nextFound ? "已设置" : "可不设（提交后页面自己切换就行）"}</span></div>` +
    `<div class="srow ${sc.qidFound ? "ok" : "neutral"}"><span class="si">${sc.qidFound ? "✓" : "–"}</span>
      <span class="sn"><i class="dot q"></i>题号/题目名</span><span class="tag">${sc.qidFound ? esc((sc.qidText || "（空）").slice(0, 24)) : "可不设（设了能防止页面切到别的题后继续批）"}</span></div>` +
    (sc.answerFound
      ? `<div class="sform">答案区里找到：<b>${sc.imageCount > 0 ? "🖼 手写图片 " + sc.imageCount + " 张" : "没有图片（会改用截图来读）"}</b></div>` : "") +
    (anyAuto ? `<div class="hint" style="margin-top:6px">“自动猜的”不一定对。请看网页上的彩色框；不对就用下面的“手动点选”。</div>` : "");
  renderReady();
}
$("#btnScan").onclick = async () => {
  try { await pickTab(); await ensureSitePermission(); const sc = await scanPage(true); renderScan(sc); status(""); }
  catch (e) { status(e.message); }
};
document.querySelectorAll("[data-pick]").forEach((b) => (b.onclick = async () => {
  try { await pickTab(); await ensureSitePermission(); await act({ type: "pick", role: b.dataset.pick }); status("请切到网页，点一下对应的位置（Esc 取消）。"); }
  catch (e) { status(e.message); }
}));
$("#btnClearRule").onclick = async () => {
  delete S.userRules[S.host]; await chrome.storage.local.set({ userRules: S.userRules }); status("已清除这个网站的点选规则。");
};

// ================= 来自网页的消息 =================
chrome.runtime.onMessage.addListener((m, sender) => {
  if (sender.tab && S.tabId && sender.tab.id !== S.tabId) return;
  if (m.type === "picked") {
    if (m.cancelled) return status("已取消点选。");
    S.userRules[S.host] = { ...(S.userRules[S.host] || {}), [ROLE_KEY[m.role]]: m.selector };
    chrome.storage.local.set({ userRules: S.userRules });
    status(`已记住（${m.preview}）。这个网站以后不用再点。`);
    scanPage(true).then(renderScan).catch(() => {});
  }
  if (m.type === "humanSubmit" && S.run) {
    const n = Number(m.score);
    S.run.humanScore = Number.isFinite(n) && m.score !== "" ? n : null;
  }
});

// 北京时间工作日 9-12、14-18 是 DeepSeek 高峰价（节假日无法判断，按高峰提示）
function peakNow() {
  const d = new Date(Date.now() + 8 * 3600e3), day = d.getUTCDay(), h = d.getUTCHours();
  return day >= 1 && day <= 5 && ((h >= 9 && h < 12) || (h >= 14 && h < 18));
}

// ================= ③ 自动阅卷 =================
function bindOpts() {
  const o = S.opts;
  $("#oMode").value = o.submitMode; $("#oZeroStop").value = o.zeroStop ?? 3; $("#oFirst").value = o.confirmFirst; $("#oLimit").value = o.limit;
  $("#oLearn").checked = o.learn; $("#oLearnK").value = o.learnK;
  $("#oBlank").checked = o.blankZero; $("#oExtreme").checked = o.extremeConfirm; $("#oDouble").checked = o.doubleCheck; $("#oStrict").checked = o.strictRead !== false;
  $("#oMode").onchange = (e) => { o.submitMode = e.target.value; saveOpts(); };
  $("#oZeroStop").oninput = (e) => { o.zeroStop = Math.max(0, Math.min(20, Number(e.target.value) || 0)); saveOpts(); };
  $("#oFirst").oninput = (e) => { o.confirmFirst = Math.max(0, Number(e.target.value) || 0); saveOpts(); };
  $("#oLimit").oninput = (e) => { o.limit = Math.max(0, Number(e.target.value) || 0); saveOpts(); };
  $("#oBlank").onchange = (e) => { o.blankZero = e.target.checked; saveOpts(); };
  $("#oExtreme").onchange = (e) => { o.extremeConfirm = e.target.checked; saveOpts(); };
  $("#oDouble").onchange = (e) => { o.doubleCheck = e.target.checked; saveOpts(); };
  $("#oStrict").onchange = (e) => { o.strictRead = e.target.checked; saveOpts(); };
  $("#oLearn").onchange = (e) => { o.learn = e.target.checked; saveOpts(); };
  $("#oLearnK").oninput = (e) => { o.learnK = Math.max(0, Math.min(8, Number(e.target.value) || 0)); saveOpts(); };
}

function renderRun() {
  const r = S.run, st = r ? r.state : "idle";
  const chip = $("#runState");
  chip.textContent = { idle: "未开始", running: "阅卷中", paused: "已暂停", stopped: "已停止" }[st];
  chip.className = "chip " + st;
  $("#btnStart").disabled = st === "running" || st === "paused";
  $("#btnStart").textContent = st === "stopped" ? "▶ 重新开始" : "▶ 开始阅卷";
  $("#btnPause").disabled = st !== "running";
  $("#btnStop").disabled = !(st === "running" || st === "paused");
  $("#mDone").textContent = r ? r.done : 0;
  $("#mTok").textContent = r ? (r.tok >= 1000 ? Math.round(r.tok / 1000) + "k" : r.tok) : "0";
  $("#mCost").textContent = r ? (r.ck ? r.cost.toFixed(2) : "—") : "0.00";

  // 进度条：设了“最多处理几份”就按比例走，否则running时来回滑动
  const lim = S.opts.limit;
  $("#prog").className = "prog" + (st === "running" && !(lim > 0) ? " ind" : "");
  $("#progBar").style.width = lim > 0 && r ? Math.min(100, (r.done / lim) * 100) + "%" : "";

  // 网页左下角的小标签
  const pt = st === "running" ? `● AI 阅卷中 · 已处理 ${r.done} 份` : st === "paused" ? `⏸ 已暂停 · 已处理 ${r.done} 份` : "";
  if (pt !== (S.pillText || "")) {
    S.pillText = pt;
    if (S.tabId) act({ type: "pill", text: pt, kind: st === "paused" ? "pause" : "run" }).catch(() => {});
  }

  const card = $("#pauseCard");
  if (st === "paused" && r.pauseInfo) {
    const i = r.pauseInfo, p = S.profiles[S.active];
    const title = { confirm: "请确认这一份", nochange: "好像没有下一份了", manual: "已暂停", qswitch: "页面切到别的题了", basic: "基础版：这一份已填分" }[i.kind] || "需要你来处理";
    const ico = { confirm: "👀", nochange: "🏁", manual: "⏸", qswitch: "🔀", basic: "✍️" }[i.kind] || "✋";
    const pic = i.img ? `<div class="pc-img"><img src="${i.img}"></div><div class="hint">↑ AI 看到的图（已裁掉空白）</div>` : "";
    const blocked = isScoreBlocked(i.ai);
    const scoreLabel = blocked ? "—" : i.ai.score;
    const ai = i.ai ? `<div class="pc-ai">
        <div class="pc-score"><b>${scoreLabel}</b><span> / ${p.maxScore}</span></div>
        <div class="pc-meta"><span class="tag ${blocked || i.ai.confidence < 0.7 ? "warn" : "ok"}">${blocked ? "未评分（字迹看不清）" : "置信度 " + Math.round(i.ai.confidence * 100) + "%"}</span>
          <span class="tag">${blocked ? "请你接管" : (i.ai.source === "local" ? "本地判分" : "AI 建议")}</span><div>${esc(i.ai.comment)}</div></div></div>
      ${(!blocked && (i.ai.deductions || []).length) ? `<ul>${i.ai.deductions.map((d) => `<li>${esc(d.point)}（${esc(d.score)}）</li>`).join("")}</ul>` : ""}
${(!blocked && (i.ai.errors || []).length) ? `<div class="hint">错因：${i.ai.errors.map((e) => `<span class="tag">${esc(e.cat)}</span> ${esc(e.kp ? e.kp + "：" : "")}${esc(e.detail)}`).join("；")}</div>` : ""}
      ${i.ai.transcription ? `<details ${i.img || blocked ? "open" : ""}><summary>AI 读到的内容（请核对）</summary><div class="tr">${esc(i.ai.transcription).replace(/【\?】/g, '<b style="color:#d64545">【?】</b>')}</div>${(i.ai.unclear || []).length ? `<div class="hint">看不清的地方：${i.ai.unclear.map(esc).join("；")}</div>` : ""}</details>` : ""}` : "";
    let btns;
    if (i.kind === "nochange") btns = `<button data-pc="stop" class="primary">已阅完，结束</button><button data-pc="handled">继续</button>`;
    else if (i.kind === "qswitch") btns = `<button data-pc="handled" class="primary">继续（我已换好这道题的标准答案）</button><button data-pc="stop">停止</button>`;
    else if (i.kind === "manual") btns = `<button data-pc="handled" class="primary">继续</button><button data-pc="stop">停止</button>`;
    else if (i.kind === "basic") btns = `<button data-pc="handled" class="primary">我已提交，继续</button><button data-pc="stop">停止</button>`;
    else {
      const adopt = (i.ai && !blocked && !S.run.basic) ? `<button data-pc="adopt" class="primary">${i.kind === "confirm" ? "✓ 确认并提交" : "采用 AI 分数并提交"}</button>` : "";
      const handledPrimary = blocked ? " class=\"primary\"" : "";
      btns = `${adopt}<button data-pc="handled"${handledPrimary}>我已自己处理，继续</button><button data-pc="stop">停止</button>`;
    }
    const whyHTML = i.ai && can("learn") && S.opts.learn && (i.kind === "confirm" || i.kind === "human")
      ? `<div class="pc-why"><input type="text" id="whyIn" maxlength="120" placeholder="一句话说明你为什么这么打（可不填，AI 会记住）" value="${esc(r.why || "")}">
         ${i.ai.transcription ? `<label><input type="checkbox" id="badIn" ${r.badRead ? "checked" : ""}> 这次是 AI 把字读错了（不要当作评分例子）</label>` : ""}</div>` : "";
    card.hidden = false;
    card.innerHTML = `<div class="pc-head"><span>${ico}</span><b>${title}</b></div><div class="pc-reason">${esc(i.reason).replace(/\n/g, "<br>")}</div>${pic}${ai}
      ${whyHTML}<div class="pc-btns">${btns}</div><div class="hint" style="margin-top:6px">也可以直接在网页上打分、点提交，我会自动发现并继续。你在网页上改过分数，再点“确认并提交”，我会按你改的分数记账。</div>`;
  } else card.hidden = true;
  renderReady();
}
$("#pauseCard").addEventListener("input", (e) => { if (S.run && e.target.id === "whyIn") S.run.why = e.target.value; });
$("#pauseCard").addEventListener("change", (e) => { if (S.run && e.target.id === "badIn") S.run.badRead = e.target.checked; });
$("#pauseCard").addEventListener("click", (e) => {
  const a = e.target.dataset.pc;
  if (a && S.run?.resolver) S.run.resolver(a);
});

// 暂停：等老师处理。老师在网页上自己提交了（答案变了），也会自动继续
function pause(run, info) {
  return new Promise((resolve) => {
    info.img = run.img || null;
    run.state = "paused"; run.pauseInfo = info;
    run.resolver = (action) => {
      clearInterval(run.poll);
      run.resolver = null; run.pauseInfo = null; run.state = "running";
      act({ type: "banner", text: "" }).catch(() => {});
      renderRun();
      resolve(action);
    };
    renderRun();
    act({ type: "banner", kind: "pause", text: "⏸ AI 阅卷已暂停：" + info.reason + "（请在页面上打分并提交，或到侧边栏操作）" }).catch(() => {});
    send({ type: "notify", title: "AI 阅卷需要你", message: info.reason });
    run.poll = setInterval(async () => {
      try {
        const sc = await scanPage();
        if (sc.answerFound && run.fp && sc.fingerprint === run.fp) {
          const cur = await act({ type: "readScore" }).catch(() => null);
          if (cur && cur.ok && cur.value !== "" && Number.isFinite(Number(cur.value))) run.seenScore = Number(cur.value);
        }
        if (sc.answerFound && run.fp && sc.fingerprint !== run.fp) run.resolver && run.resolver("handled");
      } catch {}
    }, 1200);
  });
}

// ---------- 页面自己切换 / 串题的保护（都只看页面元素，不用 AI） ----------
const normQ = (s) => String(s || "").replace(/\s+/g, "").slice(0, 60);
// 现在页面上的，还是开始批这一份时的那份、那道题吗？
async function pageSame(run) {
  try {
    const now = await scanPage();
    if (!now.answerFound) return { same: false, now };
    if (run.fp && now.fingerprint !== run.fp) return { same: false, now };
    if (run.qid && now.qidFound && normQ(now.qidText) !== run.qid) return { same: false, now, q: true };
    return { same: true, now };
  } catch { return { same: false, now: null }; }
}
// 页面在批改期间自己换了：这份结果作废，不填分、不提交（已经填了的要清掉），回去重新批现在的这一份
async function discardMoved(run, result, filled) {
  const u = result?.usage;
  if (u) { run.tok += u.hit + u.miss + u.out; run.cost += u.cost; if (!u.ck) run.ck = false; renderRun(); }
  if (filled) { try { await act({ type: "fill", score: "" }); } catch {} }
  run.moved = (run.moved || 0) + 1;
  if (run.moved >= 3) {
    run.moved = 0; run.fp = null;
    const a = await pause(run, { kind: "human", reason: "页面在批改的几秒钟里连续自己换了好几次，这几份的结果都作废了（没有提交）。请先把网页的“自动切换”关掉，或调慢，再点继续。" });
    if (a === "stop") { stopRun("已停止。"); return "stop"; }
  } else status("页面在批改期间自己换了，这份的结果作废（没有提交），会重新批现在这一份。");
  return "ok";
}

function record(run, sc, result, outcome, reason = "") {
  const u = result?.usage;
  const p = S.profiles[S.active];
  if (outcome === "human" && (run.humanScore === null || run.humanScore === undefined) && Number.isFinite(run.seenScore)) run.humanScore = run.seenScore;
  // 连续 0 分计数：只有 AI 自己提交的才累计；有老师看过（确认 / 自己打分）就清零
  const fin = outcome === "human" ? run.humanScore : result ? result.score : null;
  run.zeroStreak = outcome === "auto" ? (fin === 0 ? (run.zeroStreak || 0) + 1 : 0) : 0;
  run.moved = 0;
  S.log.push({
    t: Date.now(), n: S.log.length + 1, ai: result ? result.score : null, conf: result ? result.confidence : null,
    human: run.humanScore, max: p.maxScore, outcome, reason, pid: S.active, pf: p.name,
    tr: (result?.transcription || "").slice(0, 300), uc: result?.unclearCount || 0, sn: (result?.softNotes || []).join("；"),
    er: (result?.errors || []).slice(0, 4).map((e) => ({ c: e.cat, k: e.kp, d: e.detail, l: e.lost })),
    hit: u?.hit || 0, miss: u?.miss || 0, out: u?.out || 0, cost: u?.cost || 0, ck: u ? u.ck : true
  });
  if (u) { run.tok += u.hit + u.miss + u.out; run.cost += u.cost; if (!u.ck) run.ck = false; }
  addExample(run, result, outcome);
  run.humanScore = null; run.done++;
  saveLog(); renderLog(); renderRun(); refreshLic();
}
function stopRun(msg) {
  const run = S.run;
  if (!run) return;
  run.state = "stopped";
  if (run.resolver) run.resolver("stop");
  clearInterval(run.poll);
  act({ type: "watch", on: false }).catch(() => {});
  act({ type: "banner", text: "" }).catch(() => {});
  act({ type: "clearMarks" }).catch(() => {});
  status(msg || "已停止。"); renderRun();
}

async function waitChange(run, fp, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms && run.state !== "stopped") {
    await sleep(800);
    try { const sc = await scanPage(); if (sc.answerFound && sc.fingerprint !== fp) return true; } catch {}
  }
  return false;
}

async function human(run, sc, result, info) {
  const reason = withFixHints(info.reason, result?.fixHints);
  const a = await pause(run, { kind: info.kind || "human", reason, ai: result });
  if (a === "stop") { stopRun("已停止。"); return "stop"; }
  if (a === "adopt" && result && !isScoreBlocked(result) && !run.basic) {
    const c = await pageSame(run);
    if (!c.same) return discardMoved(run, result, false);
    const f = await act({ type: "fill", score: result.score });
    if (!f.ok) return human(run, sc, result, { reason: "填分失败：" + f.reason, kind: info.kind });
    return submitCurrent(run, sc, result, "ai_adopted", reason);
  }
  record(run, sc, result, "human", reason);
  run.lastDoneFp = run.fp;
  return "ok";
}

async function submitCurrent(run, sc, result, outcome, reason = "") {
  // 点“确认并提交”前，老师可能已经在网页上把分数改了：先读一下分数栏，改过就按老师改的记
  if (outcome === "confirmed" && result) {
    const cur = await act({ type: "readScore" }).catch(() => null);
    const n = cur && cur.ok && cur.value !== "" ? Number(cur.value) : NaN;
    if (Number.isFinite(n) && Math.abs(n - Number(result.score)) > 1e-9) {
      run.humanScore = n; outcome = "human"; reason = `你在网页上把分数从 ${result.score} 改成了 ${n}`;
    }
  }
  // 点提交之前，再确认一次页面还是这一份：页面自己切走了，就不能提交（分数会落到别人头上）
  const c = await pageSame(run);
  if (!c.same) return discardMoved(run, result, true);
  const s = await act({ type: "submit" });
  if (!s.ok) return human(run, sc, result, { reason: "点提交失败：" + s.reason });
  record(run, sc, result, outcome, reason);
  run.lastDoneFp = sc.fingerprint;
  if (sc.nextFound) { await sleep(600); await act({ type: "next" }).catch(() => {}); }
  return "ok";
}

// ---- 图片答案：取图 → 裁掉空白 → 缩小 ----
async function cropShot(fullUrl, shot) {
  const img = new Image(); img.src = fullUrl; await img.decode();
  const sx = img.naturalWidth / shot.vw, sy = img.naturalHeight / shot.vh;
  const x = Math.max(0, shot.x), y = Math.max(0, shot.y);
  const w = Math.min(shot.vw, shot.x + shot.w) - x, h = Math.min(shot.vh, shot.y + shot.h) - y;
  if (w < 20 || h < 20) throw new Error("答案区不在屏幕可见范围内，请把答案区滚动到屏幕里");
  const c = document.createElement("canvas");
  c.width = Math.round(w * sx); c.height = Math.round(h * sy);
  c.getContext("2d").drawImage(img, x * sx, y * sy, w * sx, h * sy, 0, 0, c.width, c.height);
  return c.toDataURL("image/png");
}
async function prepareImage(url) {
  const img = new Image(); img.src = url; await img.decode();
  const k = Math.min(1, 2200 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
  const { ink, box } = analyzeInk(ctx.getImageData(0, 0, w, h).data, w, h);
  let sx = 0, sy = 0, sw = w, sh = h;
  if (box) {
    const m = 24;
    sx = Math.max(0, box.x0 - m); sy = Math.max(0, box.y0 - m);
    sw = Math.min(w, box.x1 + m + 1) - sx; sh = Math.min(h, box.y1 + m + 1) - sy;
    const grow = (s, len, total, min) => {
      if (len >= min) return [s, len];
      const e = Math.min(total, min);
      return [Math.min(Math.max(0, s - Math.round((e - len) / 2)), total - e), e];
    };
    [sx, sw] = grow(sx, sw, w, 240); [sy, sh] = grow(sy, sh, h, 120);
  }
  const k2 = Math.min(1, 1568 / Math.max(sw, sh));
  const o = document.createElement("canvas"); o.width = Math.round(sw * k2); o.height = Math.round(sh * k2);
  const octx = o.getContext("2d"); octx.fillStyle = "#fff"; octx.fillRect(0, 0, o.width, o.height);
  octx.drawImage(c, sx, sy, sw, sh, 0, 0, o.width, o.height);
  return { url: o.toDataURL("image/jpeg", 0.85), ink };
}
async function grabAnswerImage() {
  const g = await act({ type: "grabImages" });
  if (!g.ok) throw new Error(g.reason || "页面没有返回图片");
  let raws = (g.images || []).map((x) => x.data), how = "页面原图";
  if (!raws.length) {
    if (!g.shot) throw new Error("答案区里没找到图片");
    await act({ type: "shotPrep", on: true }).catch(() => {});
    await sleep(200);
    let full;
    try { full = await chrome.tabs.captureVisibleTab(S.winId, { format: "png" }); }
    catch (e) { throw new Error("截屏失败：" + e.message); }
    finally { await act({ type: "shotPrep", on: false }).catch(() => {}); }
    raws = [await cropShot(full, g.shot)];
    how = "屏幕截图";
  }
  const urls = []; let ink = 0;
  for (const u of raws) { const r = await prepareImage(u); urls.push(r.url); ink += r.ink; }
  return { urls, ink, how };
}

async function step(run) {
  run.img = null; run.why = ""; run.badRead = false; run.curAns = ""; run.seenScore = null;
  const p = S.profiles[S.active];
  let sc;
  try { sc = await scanPage(); }
  catch (e) { return human(run, null, null, { reason: "读不到页面：" + e.message }); }

  // 刚处理完的那份还在页面上：等它切换到下一份
  if (run.lastDoneFp && sc.fingerprint === run.lastDoneFp) {
    const changed = await waitChange(run, run.lastDoneFp, 20000);
    if (run.state === "stopped") return "stop";
    if (!changed) {
      run.fp = run.lastDoneFp;
      const a = await pause(run, { kind: "nochange", reason: "提交后页面没有变化：可能已经全部阅完，也可能提交没成功（比如弹出了确认框）。" });
      if (a === "stop") { stopRun("已结束。"); return "stop"; }
      run.lastDoneFp = null;
    }
    return "ok";
  }

  if (!sc.answerFound && run.done > 0) {
    run.fp = null;
    return human(run, sc, null, { kind: "nochange", reason: "页面上找不到答题区了：可能已经阅完所有试卷。" });
  }
  const miss = [];
  if (!sc.answerFound) miss.push("答案区");
  if (!sc.scoreFound) miss.push("分数栏");
  if (!sc.submitFound && S.opts.submitMode === "auto" && can("autoSubmit")) miss.push("提交按钮");
  if (miss.length) return human(run, sc, null, { reason: `页面上没找到：${miss.join("、")}。可以用“点选”重新指定。` });

  // 题号变了（比如页面自己跳到了下一道题）：这一份先别批，等你换好标准答案
  if (run.qid && sc.qidFound && normQ(sc.qidText) !== run.qid) {
    run.qswitch = (run.qswitch || 0) + 1;
    if (run.qswitch > 3) { run.qid = null; status("题号这个位置每份都在变，应该不是题号，已不再用它判断。"); }
    else {
      const was = run.qidRaw, now = sc.qidText;
      run.fp = null;
      const a = await pause(run, { kind: "qswitch", reason: `题号变了：开始时是“${was}”，现在是“${now}”。这一份没有批。如果页面真的切到了另一道题，请先在侧边栏换成那道题的方案（标准答案、满分），再点继续；否则请点“停止”。` });
      if (a === "stop") { stopRun("已停止。"); return "stop"; }
      run.qid = normQ(now); run.qidRaw = now;
      return "ok";
    }
  }
  run.fp = sc.fingerprint;
  const max = Number(p.maxScore);
  const lc = learnCtx("");
  const blankRes = { score: 0, deductions: [], comment: "未作答", confidence: 1, reviewReasons: [], source: "local", blank: true, transcription: "", errors: [{ cat: "漏答/未答", kp: "", detail: "未作答", lost: max }] };
  let result;
  const reasons = [];
  let g;
  try { status("正在读取答案图片…"); g = await grabAnswerImage(); }
  catch (e) { return human(run, sc, null, { reason: "读不到答案图片：" + e.message }); }
  run.img = g.urls[0];
  if (g.ink < 30) {
    if (!S.opts.blankZero) return human(run, sc, null, { reason: "答案图片里看不到手写内容（空白）。" });
    result = blankRes;
  } else {
    status(`正在让 AI 看图评分（${g.how}）…`);
    const question = { type: p.type, maxScore: max, step: Number(p.step) || 0.5, subject: p.subject || "general", taskType: p.taskType || "auto", stem: p.stem || "", referenceAnswer: p.referenceAnswer, rubric: p.rubric, rubricAdditions: p.rubricAdditions || [], ...lc };
    const r = await send({
      type: "gradeImage", doubleCheck: can("doubleCheck") && S.opts.doubleCheck, strict: S.opts.strictRead !== false,
      allowReview: can("adaptiveRubric"),
      images: g.urls, question
    });
    if (!r.ok && r.license) { stopRun(String(r.error).replace(/^【授权】/, "")); refreshLic(); return "stop"; }
    if (!r.ok) return human(run, sc, null, { reason: "调用 AI 失败：" + r.error });
    result = r.result;
    if (result.solutionReview) {
      result.transcription = result.read?.text || "";
      const dec = await askSolutionReview(result, run);
      if (dec.action === "manual") return human(run, sc, result, { reason: "解法待确认，已暂停。你可以手动填分；确认后下次遇到同方法会自动沿用。" });
      if (dec.action === "wrong") {
        result = { score: 0, deductions: [], comment: "老师判定该解法错误", confidence: 1, needsReview: false, reviewReasons: [], errors: [{ cat: "方法/思路不当", kp: "", detail: "老师判定该解法错误", lost: max }], transcription: result.read?.text || "", source: "teacher", blank: false, legible: true };
      } else {
        const add = additionFrom(dec.analysis);
        if (dec.action === "add") {
          p.rubricAdditions = Array.isArray(p.rubricAdditions) ? p.rubricAdditions : [];
          p.rubricAdditions.push(add); saveProfiles(); renderAdditions();
        }
        const adds = dec.action === "once" ? [...(p.rubricAdditions || []), add] : (p.rubricAdditions || []);
        status("按确认后的评分细则重新评分…");
        const rr = await send({ type: "gradeReviewed", doubleCheck: can("doubleCheck") && S.opts.doubleCheck, read: result.read, question: { ...question, rubricAdditions: adds } });
        if (!rr.ok && rr.license) { stopRun(String(rr.error).replace(/^【授权】/, "")); refreshLic(); return "stop"; }
        if (!rr.ok) return human(run, sc, result, { reason: "按补充解法重评失败：" + rr.error });
        result = rr.result;
      }
    }
    if (result.blank) {
      if (!S.opts.blankZero) return human(run, sc, result, { reason: "AI 认为图片里没有学生作答（空白）。" });
      result.reviewReasons = [];
    } else reasons.push(...(result.reviewReasons || []));
    if (INJ.test(result.transcription || "")) reasons.push("学生答案里有疑似“要求给满分/忽略规则”的话");
  }
  run.curAns = result.transcription || "";
  if (sc.inputMax !== null && sc.inputMax < max) reasons.push(`分数栏上限是 ${sc.inputMax}，比你设的满分 ${max} 小`);
  const zs = Number(S.opts.zeroStop) || 0;
  if (!isScoreBlocked(result)) {
    if (zs > 0 && result.score === 0 && (run.zeroStreak || 0) + 1 >= zs) reasons.push(`已经连续 ${(run.zeroStreak || 0) + 1} 份都是 0 分：可能页面切到了别的题，或读图出了问题`);
    if (S.opts.extremeConfirm && (result.score === 0 || result.score === max)) reasons.push(`AI 给了${result.score === 0 ? "0 分" : "满分"}，按你的设置需要确认`);
  }
  // AI 批的这几秒里，页面可能已经自己换了：先核对，不是同一份就作废
  { const c = await pageSame(run); if (!c.same) return discardMoved(run, result, false); }
  if (reasons.length) return human(run, sc, result, { reason: reasons.join("；") });

  const f = await act({ type: "fill", score: result.score });
  if (!f.ok) return human(run, sc, result, { reason: "填分失败：" + f.reason });

  // 基础版：只填分，由老师自己检查并提交；每次开始只批一份。
  if (run.basic) {
    const a = await pause(run, {
      kind: "basic", ai: result,
      reason: "基础版：分数已填好。请核对后自己点网页上的“提交”，再点下面的“我已提交，继续”。"
    });
    if (a === "stop") { stopRun("已停止。"); return "stop"; }
    record(run, sc, result, "human", "基础版单份手动");
    run.lastDoneFp = sc.fingerprint;
    return "ok";
  }

  const fillOnly = S.opts.submitMode === "fillOnly";
  if (fillOnly || run.done < S.opts.confirmFirst) {
    const a = await pause(run, {
      kind: "confirm", ai: result,
      reason: fillOnly ? "“只填分”模式：分数已填好，请确认后提交。" : `试运行（前 ${S.opts.confirmFirst} 份需要你确认）：分数已填好。`
    });
    if (a === "stop") { stopRun("已停止。"); return "stop"; }
    if (a === "adopt") return submitCurrent(run, sc, result, "confirmed");
    record(run, sc, result, "human", "确认阶段你自己处理");
    run.lastDoneFp = sc.fingerprint;
    return "ok";
  }
  return submitCurrent(run, sc, result, "auto");
}

async function runLoop() {
  const run = S.run;
  try {
    while (run.state !== "stopped") {
      if (run.basic && run.done >= 1) { stopRun("基础版每次只批一份；要继续，请再点“开始阅卷”。"); break; }
      if (S.opts.limit > 0 && run.done >= S.opts.limit) { stopRun(`已批完设定的 ${S.opts.limit} 份，已自动停止。`); send({ type: "notify", title: "AI 阅卷已完成", message: `已批完设定的 ${S.opts.limit} 份，已自动停止。` }); break; }
      if (run.wantPause) {
        run.wantPause = false;
        if ((await pause(run, { kind: "manual", reason: "你点了暂停。" })) === "stop") { stopRun("已停止。"); break; }
      }
      if ((await step(run)) === "stop") break;
    }
  } catch (e) { stopRun("出错停止：" + e.message); }
}

// ---------- 更新提醒 / 时间异常 ----------
function showUpdate(r) {
  const bar = $("#updateBar");
  if (!bar) return;
  bar.hidden = false;
  $("#updateText").textContent = `发现新版本 ${r.latest || ""}（当前 ${r.current || ""}）${r.notes ? "：" + r.notes : ""}`;
  $("#btnUpdateGo").onclick = async () => {
    if (r.url && /^https?:\/\//i.test(r.url)) {
      try { await chrome.tabs.create({ url: r.url }); } catch { status("打开更新页失败，请手动访问：" + r.url); }
    } else {
      status("商店已经发布新版本，重启浏览器后会自动更新。");
    }
    bar.hidden = true;
  };
  $("#btnUpdateLater").onclick = () => { bar.hidden = true; };
}
async function refreshUpdate() {
  try {
    const r = await send({ type: "updateCheck" });
    if (r && r.ok && r.hasUpdate) showUpdate(r);
  } catch { /* 没有更新检查也不影响使用 */ }
}

// ---------- 免费版状态：显示“免费版”，旧激活码只做兼容 ----------
async function refreshLic() {
  try {
    const r = await send({ type: "licenseStatus" }); const s = r && r.status; if (!s) return;
    S.lic = s; applyFeatures(); const c = $("#licChip");
    c.title = s.reason || "免费版：全功能开放";
    if (s.mode === "free") {
      c.className = "chip lic l-ok";
      c.textContent = "免费版";
    } else if (s.mode === "licensed") {
      c.className = "chip lic " + (s.allowed ? "l-ok" : "l-bad");
      c.textContent = !s.allowed ? "付费版已到期" : "付费版" + (s.expDate ? " · 至 " + s.expDate.slice(5) : " · 永久");
    } else if (s.mode === "trial") {
      c.className = "chip lic " + (s.allowed ? "l-trial" : "l-bad");
      if (!s.allowed) c.textContent = "试用已结束";
      else if (!s.started) c.textContent = "试用 · 剩 " + s.left + " 份 · 未开始";
      else c.textContent = "试用 · 剩 " + s.left + " 份 · " + s.daysLeft + " 天";
    } else { c.className = "chip lic"; c.textContent = "免费版"; }
    const tb = $("#timeBar");
    if (tb) {
      const bad = !!(s.time && s.time.anomaly);
      tb.hidden = !bad;
      if (bad) tb.textContent = "检测到系统时间被调回。为保证记录时间准确，本插件按上次可信时间计算；请把电脑时间改回自动同步。";
    }
  } catch {}
}
async function checkTime() {
  try { await send({ type: "timeCheck" }); } catch { /* 拿不到服务器时间就按本机时间 */ }
  await refreshLic();
}
$("#licChip").onclick = () => send({ type: "openOptions" });

$("#btnStart").onclick = async () => {
  try {
    if (!(await ensureConsent())) return;
    await refreshLic();
    if (S.lic && S.lic.allowed === false) { status(String(S.lic.reason || "未授权").replace(/^【(授权|试用)】/, "")); return send({ type: "openOptions" }); }
    await pickTab();
    await ensureSitePermission();
    const p = S.profiles[S.active];
    if (!p.referenceAnswer.trim()) return status("请先填写或上传标准答案。");
    if (!(Number(p.maxScore) > 0)) return status("请填写满分。");
    const sc = await scanPage(true);
    renderScan(sc);
    if (!sc.answerFound || !sc.scoreFound) return status("没识别到答案区或分数栏，请用“点选”指定后再开始。");
    S.run = { state: "running", cost: 0, tok: 0, ck: true, done: 0, fp: null, lastDoneFp: null, wantPause: false, resolver: null, humanScore: null, basic: !can("autoRun"),
      qid: sc.qidFound && normQ(sc.qidText) ? normQ(sc.qidText) : null, qidRaw: sc.qidText || "", zeroStreak: 0, moved: 0, qswitch: 0 };
    await act({ type: "watch", on: true });
    status(peakNow() ? "开始阅卷。提示：现在是 DeepSeek 的高峰时段，价格是平时的 2 倍；晚上、周末批改更省。" : "开始阅卷。"); renderRun(); runLoop();
  } catch (e) { status(e.message); }
};
$("#btnPause").onclick = () => { if (S.run) { S.run.wantPause = true; status("会在当前这份处理完后暂停。"); } };
$("#btnStop").onclick = () => stopRun("已停止。");

// ================= 记录 =================
function renderLog() {
  const L = S.log;
  const cnt = (k) => L.filter((x) => x.outcome === k).length;
  const both = L.filter((x) => x.outcome === "human" && x.ai !== null && x.human !== null);
  const diff = both.length ? (both.reduce((a, x) => a + Math.abs(x.ai - x.human), 0) / both.length).toFixed(2) : "-";
  const cost = L.reduce((s, x) => s + (x.cost || 0), 0).toFixed(2);
  $("#stats").innerHTML = [
    [L.length, "已处理"], [cnt("auto"), "AI 自动提交"], [cnt("confirmed") + cnt("ai_adopted"), "你确认后提交"],
    [cnt("human"), "你接管"], [diff, "AI 与你平均分差"], [cost + " 元", "累计费用"]
  ].map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join("");
  $("#logList").innerHTML = L.length
    ? L.slice(-30).reverse().map((x) =>
      `<div class="log"><span class="lid">#${x.n}</span><span class="lt">${new Date(x.t).toLocaleTimeString("zh-CN", { hour12: false })}</span>
       <span class="tag ${x.outcome === "human" ? "h" : x.outcome === "auto" ? "" : "ok"}">${OUTCOME[x.outcome]}</span>
       <span class="lscore">AI ${x.ai ?? "-"} · 你 ${x.human ?? "-"} / ${x.max}</span>${x.uc ? `<span class="tag warn" title="${esc(x.sn || "有看不清的字")}">看不清 ${x.uc}</span>` : ""}</div>`).join("")
    : `<div class="empty">还没有记录。开始阅卷后，每一份的结果会出现在这里。</div>`;
}
$("#btnClearLog").onclick = () => { if (confirm("清空记录？")) { S.log = []; saveLog(); renderLog(); } };
$("#btnExport").onclick = () => {
  if (!can("exportCsv")) return status("导出 CSV 功能当前不可用。");
  const rows = [["序号", "时间", "AI得分", "置信度", "老师打分", "满分", "处理方式", "原因", "AI转写", "看不清处数", "错因", "输入(缓存命中)", "输入(未命中)", "输出tokens", "费用(元)"]];
  S.log.forEach((x) => rows.push([x.n, new Date(x.t).toLocaleString(), x.ai ?? "", x.conf ?? "", x.human ?? "", x.max, OUTCOME[x.outcome], x.reason, x.tr || "", x.uc || 0, (x.er || []).map((e) => `${e.c}${e.k ? "｜" + e.k : ""}：${e.d}`).join("；"), x.hit ?? "", x.miss ?? "", x.out ?? "", x.cost != null ? x.cost.toFixed(5) : ""]));
  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
  a.download = "阅卷记录.csv"; a.click(); URL.revokeObjectURL(a.href);
};

// ================= 生成报告 =================
$("#btnReport").onclick = async () => {
  if (!can("report")) return status("生成报告功能当前不可用。");
  try {
    const p = S.profiles[S.active];
    let entries = S.log.filter((x) => x.pid === S.active), scope = "当前方案";
    if (!entries.length) { entries = S.log.slice(); scope = "全部记录"; }
    if (!entries.length) return status("还没有阅卷记录，没法生成报告。");
    const cfg = await chrome.storage.local.get(["model", "visionModel", "threshold", "imgThreshold"]);
    let advice = null;
    const withErr = entries.filter((x) => (x.er || []).length);
    if (withErr.length >= 5) {
      try {
        status("正在让 AI 根据错因写教学建议…");
        const st = errStats(entries, Number(p.maxScore) || 0);
        const r = await send({ type: "adviseTeaching", profile: { name: p.name, maxScore: p.maxScore, referenceAnswer: p.referenceAnswer },
          stats: { n: entries.length, withErr: withErr.length, cats: st.cats.slice(0, 6), kps: st.kps.slice(0, 8), examples: st.examples.slice(0, 10) } });
        if (r.ok) advice = r.advice; else status("AI 教学建议没写成（报告里会用通用建议）：" + r.error);
      } catch (e) { status("AI 教学建议没写成（报告里会用通用建议）：" + e.message); }
    }
    const html = buildReport({ entries, profile: p, scope, opts: S.opts, cfg, advice });
    const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    try { await chrome.tabs.create({ url }); status("报告已在新标签页打开。按 Ctrl+P 可存成 PDF。"); }
    catch {
      const a = document.createElement("a"); a.href = url; a.download = `阅卷报告_${p.name}.html`; a.click();
      status("报告已下载，用浏览器打开即可。");
    }
  } catch (e) { status("生成报告失败：" + e.message); }
};

// ================= 学习：记住老师的改分 =================
const saveExamples = () => chrome.storage.local.set({ examples: S.examples });

// 给这一份挑出"最像的几个例子"和"评分尺度备忘"，随请求一起发给 AI
function learnCtx(text) {
  if (!S.opts.learn || !can("learn")) return {};
  const p = S.profiles[S.active];
  const examples = pickExamples(S.examples[S.active] || [], text, S.opts.learnK)
    .map((e) => ({ ans: e.ans, ai: e.ai, human: e.human, max: e.max, why: e.why }));
  return { examples, calib: (p.calib || "").trim() };
}

// 老师改了分（或确认了 AI 的分），就记一条。AI 自动提交的不记：没有老师把关，不能当标准
function addExample(run, result, outcome) {
  if (!S.opts.learn || !can("learn") || !result || run.badRead) return;
  const ans = String(run.curAns || "").trim();
  if (!ans) return;
  let label = null;
  if (outcome === "human") label = run.humanScore;
  else if (outcome === "confirmed" || outcome === "ai_adopted") label = result.score;
  if (label === null || label === undefined || !Number.isFinite(Number(label))) return;
  const p = S.profiles[S.active];
  const step = Number(p.step) || 0.5;
  const list = (S.examples[S.active] = S.examples[S.active] || []);
  const aiScore = Number.isFinite(Number(result.score)) ? Number(result.score) : null;
  list.push({
    t: Date.now(), ans: ans.slice(0, 400), ai: aiScore, human: Number(label), max: p.maxScore,
    why: String(run.why || "").trim().slice(0, 120), kind: (aiScore == null || Math.abs(label - aiScore) >= step) ? "fix" : "agree",
    img: !!result.transcription, off: false
  });
  if (list.length > 200) { const k = list.findIndex((x) => x.kind === "agree"); list.splice(k >= 0 ? k : 0, 1); }
  saveExamples(); renderLearn();
}

function renderLearn() {
  if (!$("#learnStats")) return;
  const p = S.profiles[S.active];
  if (!p) return;
  const ex = S.examples[S.active] || [];
  const fix = ex.filter((e) => e.kind === "fix").length;
  $("#learnStats").innerHTML = [[ex.length, "记住的例子"], [fix, "你改过的"], [(p.calib || "").trim() ? "已设置" : "未设置", "评分尺度"]]
    .map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join("");

  const t = trendStats(S.log.filter((x) => !x.pid || x.pid === S.active));
  const f2 = (v) => v.toFixed(2), pc = (v) => Math.round(v * 100) + "%";
  const L = [];
  if (t.diffFirst != null) L.push(`📉 你接管的卷子里，AI 和你的平均差距：最早 10 份 <b>${f2(t.diffFirst)}</b> 分 → 最近 10 份 <b>${f2(t.diffLast)}</b> 分`);
  if (t.takeFirst != null) L.push(`🙋 你需要接管的比例：最早 30 份 <b>${pc(t.takeFirst)}</b> → 最近 30 份 <b>${pc(t.takeLast)}</b>`);
  if (t.bias != null && Math.abs(t.bias) >= 0.3) L.push(`⚖ 最近 AI 整体比你${t.bias > 0 ? "偏松" : "偏严"}约 ${f2(Math.abs(t.bias))} 分，可以在“评分尺度”里写明。`);
  if (!L.length) L.push(`还看不出趋势：要累计 20 份以上“你接管”的卷子才会显示（现在 ${t.nh} 份）。`);
  else L.push(`<span class="hint">小提醒：这些数字只来自“AI 拿不准、交给你”的卷子，比较难，所以只能当参考。最靠谱的办法还是随机抽 20 份“AI 自动提交”的复核。</span>`);
  $("#trend").innerHTML = L.join("<br>");

  const rows = ex.map((e, i) => ({ e, i })).slice(-15).reverse();
  $("#exList").innerHTML = rows.length ? rows.map(({ e, i }) =>
    `<div class="exrow ${e.off ? "off" : ""}"><div class="eh">
       <span class="tag ${e.kind === "fix" ? "warn" : "ok"}">${e.kind === "fix" ? "你改了" : "你认可"}</span>
       <span>AI ${e.ai} → 你 ${e.human} / ${e.max}</span>${e.img ? '<span class="tag">手写转写</span>' : ""}
       <span style="margin-left:auto"><button class="mini" data-ex="off" data-i="${i}">${e.off ? "恢复参考" : "不参考"}</button> <button class="mini" data-ex="del" data-i="${i}">删除</button></span></div>
       ${e.why ? `<div>💬 ${esc(e.why)}</div>` : ""}<div class="et">${esc(e.ans.slice(0, 60))}${e.ans.length > 60 ? "…" : ""}</div></div>`).join("")
    : `<div class="empty">还没有例子。开始阅卷后，你每次改分或确认，这里就会多一条。</div>`;
  renderDraft();
}
function renderDraft() {
  $("#draft").innerHTML = S.draft.length
    ? `<div class="hint" style="margin-top:8px">AI 草拟的几条（不一定对，请你把关）：</div>` + S.draft.map((n, i) =>
      `<div class="drow"><span>${esc(n)}</span><button class="mini" data-dr="ok" data-i="${i}">采纳</button><button class="mini" data-dr="no" data-i="${i}">忽略</button></div>`).join("") : "";
}
$("#exList").addEventListener("click", (e) => {
  const b = e.target.closest("[data-ex]");
  if (!b) return;
  const list = S.examples[S.active] || [], i = Number(b.dataset.i);
  if (!list[i]) return;
  if (b.dataset.ex === "off") list[i].off = !list[i].off; else list.splice(i, 1);
  saveExamples(); renderLearn();
});
$("#draft").addEventListener("click", (e) => {
  const b = e.target.closest("[data-dr]");
  if (!b) return;
  const i = Number(b.dataset.i), p = S.profiles[S.active];
  if (b.dataset.dr === "ok" && S.draft[i]) {
    p.calib = ((p.calib || "").trim() ? p.calib.trim() + "\n" : "") + S.draft[i];
    $("#pCalib").value = p.calib; saveProfiles();
  }
  S.draft.splice(i, 1); renderLearn();
});
$("#pCalib").addEventListener("change", renderLearn);
$("#btnClearEx").onclick = () => {
  if (!confirm("清空这道题记住的所有例子？")) return;
  S.examples[S.active] = []; saveExamples(); renderLearn();
};
$("#btnDistill").onclick = async () => {
  if (!can("learn")) return ($("#distillHint").textContent = "AI 总结功能当前不可用。");
  const p = S.profiles[S.active];
  const fixes = (S.examples[S.active] || []).filter((e) => e.kind === "fix" && !e.off);
  if (fixes.length < 5) return ($("#distillHint").textContent = `你改过的卷子还不够（现在 ${fixes.length} 份，至少要 5 份）。`);
  const btn = $("#btnDistill");
  btn.disabled = true; $("#distillHint").textContent = "AI 正在看你的改分记录…";
  try {
    const r = await send({
      type: "distillNotes",
      profile: { maxScore: p.maxScore, referenceAnswer: p.referenceAnswer, rubric: p.rubric, calib: p.calib },
      examples: fixes.slice(-40).map((e) => ({ ans: e.ans, ai: e.ai, human: e.human, why: e.why }))
    });
    if (!r.ok) throw new Error(r.error);
    S.draft = r.notes;
    $("#distillHint").textContent = r.notes.length ? `草拟了 ${r.notes.length} 条，花费约 ${r.usage.ck ? r.usage.cost.toFixed(3) + " 元" : "—"}。` : "AI 没看出明显的规律。";
    renderDraft();
  } catch (e) { $("#distillHint").textContent = "失败：" + e.message; }
  finally { btn.disabled = false; }
};

// ================= 页签 / 准备清单 =================
function setTab(n) {
  document.querySelectorAll("[data-tab]").forEach((b) => b.classList.toggle("on", b.dataset.tab === n));
  document.querySelectorAll("[data-panel]").forEach((s) => (s.hidden = s.dataset.panel !== n));
  chrome.storage.local.set({ lastTab: n });
  if (n === "learn") renderLearn();
  if (n === "cmp") window.dispatchEvent(new Event("cmp-show"));
}
document.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));

async function loadApiOk() {
  const o = await chrome.storage.local.get(["baseUrl", "apiKey", "model"]);
  S.apiOk = !!(o.baseUrl && o.apiKey && o.model);
  renderReady();
}
function renderReady() {
  const p = S.profiles[S.active];
  if (!p) return;
  $("#subtitle").textContent = "方案：" + p.name;
  const sc = S.lastScan;
  const items = [
    { ok: p.referenceAnswer.trim().length > 0, t: "标准答案", go: "answer" },
    { ok: Number(p.maxScore) > 0, t: "满分", go: "answer" },
    { ok: !!(sc && sc.answerFound && sc.scoreFound && (sc.submitFound || S.opts.submitMode === "fillOnly")), t: "页面识别", go: "page" },
    { ok: !!S.apiOk, t: "模型接口", go: "api" }
  ];
  const all = items.every((x) => x.ok);
  $("#ready").innerHTML = items.map((x) => `<button class="rchip ${x.ok ? "ok" : "no"}" data-go="${x.go}">${x.ok ? "✓" : "!"} ${x.t}</button>`).join("") +
    (all ? `<span class="hint">都准备好了</span>` : `<span class="hint">点黄色的去补</span>`);
}
$("#ready").addEventListener("click", (e) => {
  const g = e.target.closest("[data-go]")?.dataset.go;
  if (!g) return;
  if (g === "api") send({ type: "openOptions" }); else setTab(g);
});
document.addEventListener("input", () => renderReady());
document.addEventListener("change", () => renderReady());
chrome.storage.onChanged.addListener((ch) => { if (ch.baseUrl || ch.apiKey || ch.model) loadApiOk(); if (ch.lic) refreshLic(); });

// 首次使用：把“图片会发给谁”说清楚，用户同意后才开始
async function ensureConsent() {
  const o = await chrome.storage.local.get(["consentAt"]);
  if (o.consentAt) return true;
  return new Promise((resolve) => {
    const el = $("#consent");
    el.hidden = false;
    $("#consentOk").onclick = async () => {
      await chrome.storage.local.set({ consentAt: Date.now() });
      el.hidden = true;
      await loadApiOk();
      resolve(true);
    };
    $("#consentNo").onclick = () => { el.hidden = true; status("需要同意数据处理说明后才能开始阅卷。"); resolve(false); };
  });
}

// ================= 启动 =================
(async () => {
  await load(); saveProfiles(); bindProfile(); renderProfile(); bindOpts(); renderRun(); renderLog();
  await loadApiOk();
  checkTime();
  refreshUpdate();
  const t = (await chrome.storage.local.get("lastTab")).lastTab;
  setTab(["answer", "page", "rules", "log", "learn", "cmp"].includes(t) ? t : "answer");
})();

