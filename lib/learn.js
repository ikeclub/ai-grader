// 学习：从老师以前的改分里，挑出和当前这份最像的几条，给 AI 当参考；以及统计 AI 有没有越来越准
const _clean = (s) => String(s || "").replace(/[\s\u3000,，.。;；、:：!！?？()（）\[\]【】"'“”‘’]/g, "");
function _grams(s) {
  const t = _clean(s), g = new Set();
  if (t.length < 2) { if (t) g.add(t); return g; }
  for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2));
  return g;
}
// 两段文字有多像（0 到 1）：比较两个字一组的重合度
function similarity(a, b) {
  const A = _grams(a), B = _grams(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  A.forEach((x) => { if (B.has(x)) n++; });
  return n / (A.size + B.size - n);
}
// 挑 k 条例子：文字答案按"像不像"挑；图片答案（还没读出文字）就挑"改动最大"的
function pickExamples(list, text, k) {
  k = Math.max(0, Math.min(8, Number(k) || 0));
  const pool = (list || []).filter((e) => e && !e.off && e.ans);
  if (!k || !pool.length) return [];
  const hasText = _clean(text).length >= 2;
  const scored = pool.map((e, idx) => {
    const diff = Math.abs((e.ai ?? 0) - (e.human ?? 0));
    const s = hasText
      ? similarity(text, e.ans) + (e.kind === "fix" ? 0.12 : 0)
      : (e.kind === "fix" ? 1 + Math.min(diff / (e.max || 1), 1) : 0) + idx / (pool.length * 1000);
    return { e, s };
  }).sort((a, b) => b.s - a.s);
  const out = scored.slice(0, k).map((x) => x.e);
  const bestFix = scored.find((x) => x.e.kind === "fix");
  if (bestFix && !out.includes(bestFix.e)) out[out.length - 1] = bestFix.e; // 至少带一条"被改过的"
  return out;
}
// 趋势：AI 和老师的差距在不在变小、老师接管的比例在不在变少
function trendStats(log) {
  const L = log || [];
  const hum = L.filter((x) => x.outcome === "human" && x.ai != null && x.human != null);
  const mean = (a) => a.reduce((s, v) => s + v, 0) / (a.length || 1);
  const r = { n: L.length, nh: hum.length };
  const d = hum.map((x) => Math.abs(x.ai - x.human));
  if (d.length >= 20) { r.diffFirst = mean(d.slice(0, 10)); r.diffLast = mean(d.slice(-10)); }
  if (L.length >= 60) {
    const rate = (a) => a.filter((x) => x.outcome === "human").length / a.length;
    r.takeFirst = rate(L.slice(0, 30)); r.takeLast = rate(L.slice(-30));
  }
  const recent = hum.slice(-30);
  if (recent.length >= 8) r.bias = mean(recent.map((x) => x.ai - x.human));
  return r;
}
