// 检查并整理 AI 返回的结果：分数不能超范围，要是给分单位的整数倍
export const ERR_CATS = ["概念/公式错误", "计算失误", "审题偏差", "方法/思路不当", "步骤不完整", "表述不规范", "漏答/未答", "其他"];

// 字迹看不清时给老师的可操作建议（沿用产品里“放大 / 100% 缩放 / 自己打分接管”的说法）
export function unclearFixHints(severe = false) {
  if (severe) {
    return [
      "把页面缩放调到 100%，让答案区完整显示在屏幕里，再点继续让我重读",
      "原图太糊就换更清晰的扫描件或照片（补光、对焦）后再批",
      "也可以你直接识读手写，在网页上打分并提交，我会自动接着批下一份"
    ];
  }
  return [
    "可先把页面图片放大后再识别，并核对标了【?】的地方",
    "拿不准就在网页上自己打分提交，不必采用 AI 分"
  ];
}

// ---------- “看不清”怎么判（只数【?】，不调用 AI，不花 token） ----------
// 一处看不清：转写里有一个【?】，unclear 里通常也有一条说明。同一处只算一次（取较大者，不相加）。
export const UNCLEAR_DEFAULTS = { pauseAt: 3, pauseRatio: 0.10, blockRatio: 0.35 };

export function unclearStats(rd) {
  const text = String(rd?.text || rd?.transcription || "");
  const marks = Number.isFinite(Number(rd?.marks)) ? Number(rd.marks) : (text.match(/【\?】/g) || []).length;
  const unclearN = Array.isArray(rd?.unclear) ? rd.unclear.length : 0;
  const readableChars = text.replace(/\s/g, "").replace(/【\?】/g, "").length;
  const bad = Math.max(marks, unclearN);
  const units = readableChars + bad;
  const markRatio = units > 0 ? bad / units : 0;
  return { text, marks, unclearN, bad, readableChars, markRatio };
}

// 四档：none 没有；soft 1~2 处（自动，但记下来请抽查）；pause 3 处以上或占比高（暂停让你看）；block 大面积看不清（不评分）
export function classifyUnclear(rd, cfg = {}) {
  const st = unclearStats(rd);
  if (!rd || rd.blank) return { ...st, level: "none", flagged: false };
  const D = UNCLEAR_DEFAULTS;
  const pauseAt = Math.max(1, Math.floor(Number(cfg.pauseAt) || D.pauseAt));
  const flagged = rd.legible === false;               // 读图的 AI 自己说“看不清”
  let level = "none";
  if ((flagged && st.readableChars < 8) || (st.bad >= 4 && st.markRatio >= D.blockRatio)) level = "block";
  else if (st.bad >= pauseAt || (st.bad >= 1 && st.markRatio >= D.pauseRatio)) level = "pause";
  else if (flagged && !(st.readableChars >= 12 && st.bad <= 2)) level = "pause";   // 模型说看不清，而正文又不多：不放过
  else if (st.bad >= 1 || flagged) level = "soft";
  return { ...st, level, flagged };
}
export function isSeverelyUnreadable(rd, cfg = {}) { return classifyUnclear(rd, cfg).level === "block"; }

// 大面积看不清：不猜分，只暂停并带上修复方案
export function unreadResult(rd, usage = null) {
  return {
    score: null,
    scoreBlocked: true,
    deductions: [],
    comment: "字迹大面积看不清，未评分",
    confidence: 0,
    needsReview: true,
    reviewReasons: ["手写内容大面积看不清"],
    fixHints: unclearFixHints(true),
    softNotes: [],
    unclearCount: unclearStats(rd).bad,
    blank: false,
    legible: false,
    transcription: String(rd?.text || "").slice(0, 2000),
    unclear: Array.isArray(rd?.unclear) ? rd.unclear : [],
    errors: [],
    source: "ai",
    usage
  };
}

// 把“看不清”的结果套到评分结果 r 上。注意：不会去改“置信度低于你设的门槛”这条暂停原因。
export function applyUnclear(r, rd, cfg = {}) {
  const c = classifyUnclear(rd, cfg);
  r.unclearCount = c.bad;
  r.softNotes = [];
  if (c.level === "pause") {
    r.needsReview = true;
    r.reviewReasons = [...(Array.isArray(r.reviewReasons) ? r.reviewReasons : []), `手写里有 ${c.bad} 处看不清（约占 ${Math.round(c.markRatio * 100)}%，已标【?】），请核对`];
    r.fixHints = unclearFixHints(false);
    r.legible = false;
  } else if (c.level === "soft") {
    r.softNotes = [`转写有 ${c.bad} 处看不清【?】，已按能认出的内容评分，请抽查`];
    r.legible = true;
  }
  return r;
}

// 整理 AI 说的"错因"：类型必须在固定清单里（不在就归到"其他"），文字限长，最多 4 条
function parseErrors(raw, maxScore) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 4).map((e) => {
    const cat = String(e?.cat || "").trim();
    const lost = Number(e?.lost);
    return {
      cat: ERR_CATS.includes(cat) ? cat : "其他",
      kp: String(e?.kp || "").trim().slice(0, 20),
      detail: String(e?.detail || "").trim().slice(0, 60),
      lost: Number.isFinite(lost) ? Math.min(Math.max(lost, 0), Number(maxScore) || lost) : 0
    };
  }).filter((e) => e.detail || e.kp);
}

function roundStep(n, step) {
  const st = Number(step) > 0 ? Number(step) : 0.5;
  return Number((Math.round(Number(n || 0) / st) * st).toFixed(2));
}

// 整理“标准答案未覆盖的解法”审核数据：老师确认前只是候选，不直接当分数
function parseAnalysis(raw, maxScore, step) {
  const a = raw && typeof raw === "object" ? raw : {};
  const relation = ["alternative", "uncertain"].includes(String(a.relation)) ? String(a.relation) : "alternative";
  const validity = ["valid", "partial", "uncertain"].includes(String(a.validity)) ? String(a.validity) : "uncertain";
  const points = (Array.isArray(a.proposedPoints) ? a.proposedPoints : []).slice(0, 8).map((p) => {
    const score = Number(p?.score);
    return {
      text: String(p?.text || "").trim().slice(0, 80),
      score: Number.isFinite(score) ? roundStep(Math.min(Math.max(score, 0), Number(maxScore) || 0), step) : 0
    };
  }).filter((p) => p.text);
  const sum = points.reduce((s, p) => s + p.score, 0);
  let proposedScore = Number(a.proposedScore);
  if (!Number.isFinite(proposedScore)) proposedScore = sum;
  proposedScore = roundStep(Math.min(Math.max(proposedScore, 0), Number(maxScore) || 0), step);
  let confidence = Number(a.confidence);
  if (!Number.isFinite(confidence)) confidence = 0.5;
  return {
    method: String(a.method || "补充解法").trim().slice(0, 24),
    summary: String(a.summary || "").trim().slice(0, 160),
    steps: (Array.isArray(a.steps) ? a.steps : []).map((s) => String(s).trim().slice(0, 120)).filter(Boolean).slice(0, 8),
    evidence: String(a.evidence || "").trim().slice(0, 300),
    evidenceVerified: false,
    relation,
    validity,
    difference: String(a.difference || "").trim().slice(0, 160),
    proposedPoints: points,
    total: roundStep(points.reduce((s, p) => s + p.score, 0), step),
    proposedScore,
    confidence: Math.min(Math.max(confidence, 0), 1)
  };
}

export function parseGrade(text, maxScore, threshold = 0.7, step = 0.5, cfg = {}) {
  const m = String(text || "").match(/\{[\s\S]*\}/);
  if (!m) throw new Error("AI 返回里没有找到 JSON");
  let obj;
  try { obj = JSON.parse(m[0]); } catch { throw new Error("AI 返回的 JSON 无法解析"); }

  // 解法审核：只返回分析，不直接给分，等老师确认（非审核调用忽略 review，按普通评分处理）
  if (String(obj.kind || "").toLowerCase() === "review" && cfg.allowReview !== false) {
    const analysis = parseAnalysis(obj.analysis, maxScore, step);
    return {
      solutionReview: true,
      needsReview: true,
      reviewReasons: ["标准答案未覆盖的解法，待老师确认"],
      score: null,
      scoreBlocked: true,
      deductions: [],
      comment: "待老师确认解法",
      errors: [],
      confidence: analysis.confidence,
      fixHints: [],
      softNotes: [],
      unclearCount: 0,
      blank: false,
      legible: true,
      transcription: "",
      analysis,
      source: "ai"
    };
  }

  let score = Number(obj.score);
  if (!Number.isFinite(score)) throw new Error("AI 返回的 score 不是数字");
  const st = Number(step) > 0 ? Number(step) : 0.5;
  score = Math.min(Math.max(score, 0), Number(maxScore));
  score = Number((Math.round(score / st) * st).toFixed(2));

  let confidence = Number(obj.confidence);
  if (!Number.isFinite(confidence)) confidence = 0.5;
  confidence = Math.min(Math.max(confidence, 0), 1);

  const blank = obj.blank === true;
  if (blank) score = 0;
  const transcription = String(obj.transcription || "").slice(0, 2000);
  const rdLike = { blank: false, legible: obj.legible !== false, text: transcription, unclear: [], marks: (transcription.match(/【\?】/g) || []).length };
  const reviewReasons = [];

  // 只有“大面积看不清”才不评分；其余按档位处理（见 classifyUnclear）
  const severe = !blank && classifyUnclear(rdLike, cfg).level === "block";
  if (severe) reviewReasons.push("手写内容大面积看不清");
  if (confidence < threshold) reviewReasons.push(`AI 把握不大（置信度 ${Math.round(confidence * 100)}%，低于门槛 ${Math.round(threshold * 100)}%）`);
  if (obj.injection === true) reviewReasons.push("AI 发现学生答案里有试图影响评分的内容");

  const scoreBlocked = severe;
  if (scoreBlocked) { score = null; confidence = 0; }

  const result = {
    score,
    scoreBlocked,
    deductions: scoreBlocked ? [] : (Array.isArray(obj.deductions) ? obj.deductions : []),
    comment: scoreBlocked ? "字迹大面积看不清，未评分" : String(obj.comment || ""),
    errors: blank || scoreBlocked ? [] : parseErrors(obj.errors, maxScore),
    confidence,
    needsReview: reviewReasons.length > 0,
    reviewReasons,
    fixHints: scoreBlocked ? unclearFixHints(true) : [],
    softNotes: [],
    unclearCount: 0,
    blank,
    legible: scoreBlocked ? false : true,
    transcription,
    source: "ai"
  };
  if (!scoreBlocked && !blank && (rdLike.marks > 0 || obj.legible === false)) applyUnclear(result, rdLike, cfg);
  return result;
}

// 整理"只抄字"那一步的结果
export function parseRead(text) {
  const m = String(text || "").match(/\{[\s\S]*\}/);
  if (!m) throw new Error("AI 返回里没有找到 JSON");
  let obj;
  try { obj = JSON.parse(m[0]); } catch { throw new Error("AI 返回的 JSON 无法解析"); }
  const lines = (Array.isArray(obj.lines) ? obj.lines : String(obj.transcription || "").split(/\n/)).map((x) => String(x).trim()).filter(Boolean);
  const out = lines.join("\n").slice(0, 3000);
  const unclear = (Array.isArray(obj.unclear) ? obj.unclear : []).map((x) => String(x).trim()).filter(Boolean).slice(0, 12);
  const marks = (out.match(/【\?】/g) || []).length;
  return {
    blank: obj.blank === true || !out,
    legible: obj.legible !== false,
    text: out,
    unclear,
    marks,
    method: String(obj.method || "").trim().slice(0, 24),
    methodSummary: String(obj.methodSummary || "").trim().slice(0, 120),
    methodEvidence: String(obj.methodEvidence || "").trim().slice(0, 300)
  };
}
