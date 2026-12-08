// 模型对比的核心：让一个模型批一份样本；把一批结果汇总成"谁最接近老师"
import { buildMessages, buildReadMessages } from "./prompt.js";
import { parseGrade, parseRead } from "./schema.js";
import { callModel } from "./api.js";
import { costOf } from "./pricing.js";

// 批一份样本。图片样本走和正式阅卷一样的两步：先只看图抄字，再拿文字评分。
// m = {baseUrl, apiKey, model}；s = {kind:"image"|"text", dataUrl?, text?}；q = 题目（满分、标准答案、细则…）
export async function gradeSample(m, s, q, opt = {}) {
  const cfg = { baseUrl: m.baseUrl, apiKey: m.apiKey, model: m.model, temperature: 0, jsonMode: true, thinkingMode: "off", timeoutSec: opt.timeoutSec || 90 };
  const u = { hit: 0, miss: 0, out: 0, cost: 0, ck: true };
  const call = async (msgs) => {
    const r = await callModel(cfg, msgs);
    u.hit += r.usage.hit; u.miss += r.usage.miss; u.out += r.usage.out;
    const c = costOf(m.model, r.usage, Date.now());
    if (c === null) u.ck = false; else u.cost += c;
    return r.text;
  };
  const t0 = Date.now();
  try {
    let text = s.text || "", tr = "", marks = 0, unclear = [];
    if (s.kind === "image") {
      const rd = parseRead(await call(buildReadMessages([s.dataUrl])));
      tr = rd.text; marks = Math.max(rd.marks, rd.unclear.length); unclear = rd.unclear;
      if (rd.blank) return { ok: true, score: 0, conf: 1, tr: "", marks: 0, unclear: [], blank: true, usage: u, ms: Date.now() - t0 };
      text = rd.text;
    }
    const msgs = buildMessages({ ...q, studentAnswer: text, fromOcr: s.kind === "image" }, { doRedact: opt.redact !== false });
    const g = parseGrade(await call(msgs), q.maxScore, 0.7, q.step);
    return { ok: true, score: g.score, conf: g.confidence, tr, marks, unclear, blank: false, usage: u, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, error: String(e.message || e).slice(0, 160), usage: u, ms: Date.now() - t0 };
  }
}

// 汇总：每个模型一行。results[j][i] = 第 j 个模型批第 i 份样本的结果
export function summarize(models, samples, results, q) {
  const rows = models.map((m, j) => {
    const R = results[j] || [];
    let ok = 0, fail = 0, cmp = 0, sumAbs = 0, sumBias = 0, within1 = 0, exact = 0, marks = 0, tok = 0, cost = 0, ck = true, ms = 0, firstErr = "";
    samples.forEach((s, i) => {
      const r = R[i]; if (!r) return;
      tok += r.usage.hit + r.usage.miss + r.usage.out; cost += r.usage.cost; if (!r.usage.ck) ck = false; ms += r.ms || 0;
      if (!r.ok) { fail++; if (!firstErr) firstErr = r.error; return; }
      ok++; marks += r.marks || 0;
      if (typeof s.teacher === "number" && Number.isFinite(s.teacher)) {
        const d = r.score - s.teacher; cmp++; sumAbs += Math.abs(d); sumBias += d;
        if (Math.abs(d) <= 1 + 1e-9) within1++;
        if (Math.abs(d) < 0.01) exact++;
      }
    });
    const done = ok + fail;
    return { name: m.model, j, ok, fail, cmp, mad: cmp ? sumAbs / cmp : null, bias: cmp ? sumBias / cmp : null,
      within1: cmp ? within1 / cmp : null, exact: cmp ? exact / cmp : null, marks, tok, cost: ck ? cost : null,
      sec: done ? ms / done / 1000 : null, firstErr, eligible: done > 0 && ok >= done * 0.7 && cmp > 0 };
  });
  return rows;
}

// 选出最接近老师的：先看平均差，再看失败少、便宜。返回 {best, note}
export function pickBest(rows, nCompared) {
  const el = rows.filter((r) => r.eligible).sort((a, b) =>
    a.mad - b.mad || a.fail - b.fail || (a.cost != null && b.cost != null ? a.cost - b.cost : a.tok - b.tok));
  if (!el.length) return { best: null, note: "没有一个模型能完整跑完，先看下面的失败原因。" };
  const best = el[0], second = el[1];
  let note = "";
  if (second && second.mad - best.mad < 0.2) note = `第二名 ${second.name} 只差 ${(second.mad - best.mad).toFixed(2)} 分，几乎打平——这种情况选更省钱（费用或 tokens 更少）的那个就行。`;
  if (nCompared < 10) note += (note ? " " : "") + `样本只有 ${nCompared} 份，结论不稳，建议补到 20 份以上再比。`;
  return { best, note };
}
