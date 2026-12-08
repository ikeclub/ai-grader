// 阅卷报告：把阅卷记录整理成一份可以打印 / 存成 PDF 的网页
// 错因统计：把每份卷子里 AI 记下的"错因"汇总起来（报告和"AI 写教学建议"都用它）
const ERR_ORDER = ["概念/公式错误", "计算失误", "审题偏差", "方法/思路不当", "步骤不完整", "表述不规范", "漏答/未答", "其他"];
function errStats(entries, maxScore) {
  const withErr = entries.filter((x) => Array.isArray(x.er) && x.er.length);
  const cat = {}, kp = {}, ex = [];
  let totalLost = 0;
  withErr.forEach((x) => {
    const seenC = new Set(), seenK = new Set();
    x.er.forEach((e) => {
      const c = ERR_ORDER.includes(e.c) ? e.c : "其他";
      const l = Number(e.l) || 0;
      totalLost += l;
      const C = (cat[c] = cat[c] || { cat: c, count: 0, lost: 0 });
      if (!seenC.has(c)) { C.count++; seenC.add(c); }
      C.lost += l;
      const k = String(e.k || "").trim();
      if (k) {
        const K = (kp[k] = kp[k] || { kp: k, count: 0, lost: 0, cats: {} });
        if (!seenK.has(k)) { K.count++; seenK.add(k); }
        K.lost += l; K.cats[c] = (K.cats[c] || 0) + 1;
      }
      if (e.d) ex.push({ cat: c, kp: k, detail: e.d, lost: l });
    });
  });
  const r1 = (n) => Math.round(n * 10) / 10;
  const cats = Object.values(cat).map((c) => ({ ...c, lost: r1(c.lost), pct: Math.round((c.count / withErr.length) * 1000) / 10 }))
    .sort((a, b) => b.lost - a.lost || b.count - a.count);
  const kps = Object.values(kp).map((k) => ({ kp: k.kp, count: k.count, lost: r1(k.lost), cat: Object.entries(k.cats).sort((a, b) => b[1] - a[1])[0][0] }))
    .sort((a, b) => b.lost - a.lost || b.count - a.count);
  // 典型例子：同一句话只留一条，丢分多的排前面
  const seen = new Set();
  const examples = ex.sort((a, b) => b.lost - a.lost).filter((e) => { const k = e.cat + e.detail; if (seen.has(k)) return false; seen.add(k); return true; });
  return { withErr: withErr.length, cats, kps, examples, totalLost: r1(totalLost) };
}

// 没有 AI 写的建议时，按错因类型给通用做法
const TEACH_TIPS = {
  "概念/公式错误": "回到定义和公式本身：重新讲一遍来龙去脉，配 2~3 个正反对比的例子；上课先让学生口头复述公式，再做题。",
  "计算失误": "安排限时小计算练习；要求每一步都写出来，做完回代检验；讲评时展示典型算错的那一步。",
  "审题偏差": "训练“圈关键词”（求什么、什么范围、什么条件）；动笔前先用一句话复述题目要求。",
  "方法/思路不当": "讲评时把好方法和常见错误方法放在一起对比，总结“什么情况选什么方法”；再给一两道变式题巩固。",
  "步骤不完整": "给出满分答题模板，讲清每一步值多少分；让学生拿评分细则互相批改一份。",
  "表述不规范": "统一规范写法（区间、符号、单位等），做几道只练书写规范的小题。",
  "漏答/未答": "先弄清是不会做还是没时间；是不会就从基础台阶题带起，是时间问题就练答题节奏。",
  "其他": "把这几份卷子拿出来逐份看看，可能是一种新的错因，值得单独讲。"
};

function buildReport(o) {
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const E = o.entries, P = o.profile, M = Number(P.maxScore) || 0;
  const WAY = { auto: "AI 自动提交", confirmed: "你确认后提交", ai_adopted: "暂停后采用 AI 分", human: "你自己打分" };
  const rd2 = (n) => Math.round(n * 100) / 100;
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
  const fmtT = (t) => new Date(t).toLocaleString("zh-CN", { hour12: false });
  // 最终得分：你自己打分的，用你的分；其余都是 AI 填进去的分
  const fin = (x) => {
    const v = x.outcome === "human" ? x.human : x.ai;
    return v === null || v === undefined || !isFinite(Number(v)) ? null : Number(v);
  };

  const N = E.length;
  const scores = E.map(fin).filter((v) => v !== null);
  const sorted = scores.slice().sort((a, b) => a - b);
  const mean = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
  const median = sorted.length ? (sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) : 0;
  const full = scores.filter((v) => M && v >= M).length;
  const zero = scores.filter((v) => v === 0).length;
  const pass = scores.filter((v) => M && v >= M * 0.6).length;

  // 分数分布
  const small = M > 0 && M <= 30;
  const nb = small ? Math.floor(M) + 1 : 10;
  const bins = new Array(nb).fill(0);
  scores.forEach((v) => {
    const i = small ? Math.min(nb - 1, Math.floor(v)) : Math.min(9, Math.floor((v / (M || 1)) * 10));
    bins[Math.max(0, i)]++;
  });
  const binLabel = (i) => (small ? String(i) : `${i * 10}-${i === 9 ? 100 : i * 10 + 9}%`);
  const maxBin = Math.max(1, ...bins);

  // 处理方式
  const ways = {};
  E.forEach((x) => (ways[x.outcome] = (ways[x.outcome] || 0) + 1));

  // AI 和老师打分的差距（只有"你自己打分"的那些才有对比）
  const pairs = E.filter((x) => x.outcome === "human" && x.ai !== null && x.ai !== undefined && x.human !== null && x.human !== undefined);
  const diffs = pairs.map((x) => Number(x.ai) - Number(x.human));
  const mad = diffs.length ? diffs.reduce((a, b) => a + Math.abs(b), 0) / diffs.length : 0;
  const bias = diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : 0;
  const within1 = diffs.filter((d) => Math.abs(d) <= 1).length;

  // 暂停原因
  const rc = {};
  E.forEach((x) => {
    if (!x.reason) return;
    String(x.reason).split("；").forEach((c) => {
      const k = c.replace(/\d+(\.\d+)?/g, "N").trim();
      if (k) rc[k] = (rc[k] || 0) + 1;
    });
  });
  const reasons = Object.entries(rc).sort((a, b) => b[1] - a[1]).slice(0, 8);

  // 用量与费用
  const hasUse = E.some((x) => x.hit !== undefined || x.out !== undefined);
  const tHit = E.reduce((a, x) => a + (x.hit || 0), 0), tMiss = E.reduce((a, x) => a + (x.miss || 0), 0), tOut = E.reduce((a, x) => a + (x.out || 0), 0);
  const tCost = E.reduce((a, x) => a + (x.cost || 0), 0);
  const costKnown = E.every((x) => x.ck !== false);

  // 时间
  const ts = E.map((x) => x.t).filter(Boolean);
  const t0 = ts.length ? Math.min(...ts) : 0, t1 = ts.length ? Math.max(...ts) : 0;
  const mins = (t1 - t0) / 60000;

  // 给老师的提醒
  const tips = [];
  if (N && (ways.human || 0) / N > 0.3) tips.push("你接管的比例超过 30%：AI 拿不准的比较多。可以检查标准答案和评分细则是不是写得够细。");
  if (pairs.length >= 5 && mad > 1) tips.push(`AI 和你打分的平均差距是 ${rd2(mad)} 分，偏大。建议先别放开全自动。`);
  if (pairs.length >= 5 && Math.abs(bias) >= 0.5) tips.push(`AI 整体比你${bias > 0 ? "偏松（给分更高）" : "偏严（给分更低）"}，平均差 ${rd2(Math.abs(bias))} 分。可以在评分细则里写明尺度。`);
  if (reasons[0] && /看不清/.test(reasons[0][0])) tips.push("“字迹看不清”是最常见的暂停原因：可以试试让页面图片放大后再识别。");
  if (!tips.length) tips.push("没有发现明显问题。");

  const bar = (v, m) => `<div class="bar"><i style="width:${m ? Math.max(0, Math.min(100, (v / m) * 100)) : 0}%"></i></div>`;
  const css = `body{font:14px/1.7 -apple-system,"Microsoft YaHei",sans-serif;color:#222;max-width:980px;margin:0 auto;padding:24px;background:#fff}
h1{margin:0 0 4px}h2{margin:28px 0 8px;padding-bottom:4px;border-bottom:2px solid #4f8cff}h3{margin:16px 0 4px;font-size:15px}
.sub{color:#777}.warn{background:#fff4e5;border:1px solid #f0a030;padding:8px 12px;border-radius:6px;margin:12px 0}
.cards{display:flex;gap:10px;flex-wrap:wrap}.card{flex:1;min-width:130px;background:#f6f8ff;border-radius:8px;padding:10px 14px}
.card b{display:block;font-size:22px;color:#1c4fd6}.card span{color:#666;font-size:12px}
table{border-collapse:collapse;width:100%;font-size:12px}th,td{border:1px solid #e1e4e8;padding:4px 6px;text-align:left;vertical-align:top}th{background:#f3f5f8}
.bar{background:#eef1f6;border-radius:4px;height:14px;min-width:120px}.bar i{display:block;height:100%;background:#4f8cff;border-radius:4px}
.hbar{display:flex;align-items:flex-end;gap:4px;height:140px;margin:8px 0 2px}.hbar div{flex:1;background:#4f8cff;border-radius:3px 3px 0 0;position:relative;min-height:1px}
.hbar div span{position:absolute;top:-16px;left:0;right:0;text-align:center;font-size:11px;color:#444}
.lbl{display:flex;gap:4px}.lbl div{flex:1;text-align:center;font-size:11px;color:#666}
.tag{padding:0 6px;border-radius:8px;background:#e7f5ff;color:#1864ab;font-size:11px}.tag.h{background:#fff0f0;color:#c92a2a}
details summary{cursor:pointer;color:#1c4fd6}ul{margin:4px 0 4px 20px}.note{color:#888;font-size:12px}
@media print{body{padding:0}h2{break-after:avoid}tr{break-inside:avoid}details{display:none}}`;

  let h = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>阅卷报告 - ${esc(P.name)}</title><style>${css}</style></head><body>`;
  h += `<h1>阅卷报告</h1><div class="sub">${esc(P.name)} · 满分 ${M} · 生成时间 ${fmtT(Date.now())} · 范围：${esc(o.scope || "")}</div>`;
  if (o.sample) h += `<div class="warn">⚠ 这是用“示例数据”生成的样张，不是真实的阅卷结果。</div>`;
  h += `<p>一句话总结：共批了 <b>${N}</b> 份，平均 <b>${rd2(mean)}</b> / ${M} 分；其中 AI 自己搞定 <b>${(ways.auto || 0) + (ways.confirmed || 0) + (ways.ai_adopted || 0)}</b> 份，你亲自打分 <b>${ways.human || 0}</b> 份。</p>`;
  h += `<p class="note">说明：AI 只是帮忙打分的助手。“AI 自动提交”的分数，是在你设定的标准答案、评分细则和“拿不准就暂停”的规则下提交的，建议抽查。</p>`;

  h += `<h2>1. 分数一览</h2><div class="cards">
    <div class="card"><b>${N}</b><span>已处理份数</span></div>
    <div class="card"><b>${rd2(mean)}</b><span>平均分（中位数 ${rd2(median)}）</span></div>
    <div class="card"><b>${sorted.length ? sorted[sorted.length - 1] : "-"} / ${sorted.length ? sorted[0] : "-"}</b><span>最高 / 最低</span></div>
    <div class="card"><b>${full}</b><span>满分份数（${pct(full, scores.length)}%）</span></div>
    <div class="card"><b>${zero}</b><span>0 分份数（${pct(zero, scores.length)}%）</span></div>
    <div class="card"><b>${pct(pass, scores.length)}%</b><span>得分率 ≥ 60%</span></div></div>`;
  if (scores.length < N) h += `<p class="note">有 ${N - scores.length} 份没记录到分数（比如你在网页上自己打分，插件没读到），没算进上面的统计。</p>`;
  h += `<div class="hbar">${bins.map((v) => `<div style="height:${(v / maxBin) * 100}%"><span>${v || ""}</span></div>`).join("")}</div>
    <div class="lbl">${bins.map((_, i) => `<div>${binLabel(i)}</div>`).join("")}</div><div class="note">↑ 分数分布（横轴是分数${small ? "" : "段"}，柱子上的数字是份数）</div>`;

  h += `<h2>2. 这些卷子是怎么处理的</h2><table><tr><th>处理方式</th><th>份数</th><th>占比</th><th></th></tr>` +
    Object.keys(WAY).map((k) => `<tr><td>${WAY[k]}</td><td>${ways[k] || 0}</td><td>${pct(ways[k] || 0, N)}%</td><td>${bar(ways[k] || 0, N)}</td></tr>`).join("") + `</table>`;

  h += `<h2>3. AI 打分准不准</h2>`;
  if (pairs.length) {
    h += `<p>在 ${pairs.length} 份“你自己打分”的卷子里：AI 和你的平均差距 <b>${rd2(mad)}</b> 分；差距在 1 分以内的占 <b>${pct(within1, pairs.length)}%</b>；平均来看 AI ${bias > 0.05 ? "偏高" : bias < -0.05 ? "偏低" : "基本不偏"}${Math.abs(bias) > 0.05 ? ` ${rd2(Math.abs(bias))} 分` : ""}。</p>
    <p class="note">注意：这些都是 AI “拿不准”才交给你的卷子，比一般的卷子更难，所以这个差距会比整体情况偏大。想知道整体准不准，可以从“AI 自动提交”的卷子里随机抽 20 份自己复核。</p>`;
  } else h += `<p class="note">还没有“AI 打分 + 你打分”都有的卷子，没法比较。</p>`;

  // 错因分析
  const ES = errStats(E, M);
  h += `<h2>4. 错因分析与教学方向</h2>`;
  if (!ES.withErr) {
    h += `<p class="note">这批记录里没有“错因”数据（可能是旧版本记录的，或者这批都是满分）。用新版本重新阅卷后，这里会自动出现错因统计。</p>`;
  } else {
    const pe = (n) => Math.round((n / ES.withErr) * 1000) / 10;
    h += `<p>${N} 份里有 <b>${ES.withErr}</b> 份被 AI 记下了具体错因（${pct(ES.withErr, N)}%），大约一共丢了 <b>${ES.totalLost}</b> 分。</p>`;
    if (ES.withErr < 30) h += `<div class="warn">样本只有 ${ES.withErr} 份，下面的比例仅供参考，批得越多越可靠。</div>`;
    h += `<h3>① 学生主要错在哪一类</h3><table><tr><th>错因类型</th><th>涉及份数</th><th>占比</th><th>大约丢分</th><th>占总丢分</th><th></th></tr>` +
      ES.cats.map((c) => `<tr><td>${esc(c.cat)}</td><td>${c.count}</td><td>${c.pct}%</td><td>${c.lost}</td><td>${ES.totalLost ? Math.round((c.lost / ES.totalLost) * 1000) / 10 : 0}%</td><td>${bar(c.count, ES.withErr)}</td></tr>`).join("") + `</table>
      <p class="note">“涉及份数”是有这类错误的卷子数，一份卷子可能同时犯好几类错，所以占比加起来可能超过 100%。</p>`;
    if (ES.kps.length) {
      h += `<h3>② 哪些知识点最薄弱</h3><table><tr><th>知识点</th><th>涉及份数</th><th>占比</th><th>大约丢分</th><th>最常见的错因</th></tr>` +
        ES.kps.slice(0, 8).map((k) => `<tr><td>${esc(k.kp)}</td><td>${k.count}</td><td>${pe(k.count)}%</td><td>${k.lost}</td><td>${esc(k.cat)}</td></tr>`).join("") + `</table>`;
    }
    if (ES.examples.length) {
      const top = ES.cats.slice(0, 3).map((c) => c.cat);
      h += `<h3>③ 典型错误例子</h3>` + top.map((c) => {
        const l = ES.examples.filter((e) => e.cat === c).slice(0, 3);
        return l.length ? `<p><b>${esc(c)}</b></p><ul>${l.map((e) => `<li>${e.kp ? `<span class="tag">${esc(e.kp)}</span> ` : ""}${esc(e.detail)}</li>`).join("")}</ul>` : "";
      }).join("");
    }
    h += `<h3>④ 接下来怎么教</h3>`;
    const A = o.advice;
    if (A && (A.directions || []).length) {
      if (A.summary) h += `<p>${esc(A.summary)}</p>`;
      h += `<ol>${A.directions.map((d) => `<li><b>${esc(d.title)}</b>：${esc(d.how)}</li>`).join("")}</ol>`;
      if ((A.practice || []).length) h += `<p><b>课后练习建议</b></p><ul>${A.practice.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
      h += `<p class="note">以上建议由 AI 根据上面的统计写成，请结合你对班级的了解取舍。</p>`;
    } else {
      const topK = ES.kps.slice(0, 3).map((k) => k.kp);
      h += `<ol>` + (topK.length ? `<li><b>优先回头讲这几个知识点</b>：${topK.map(esc).join("、")}。</li>` : "") +
        ES.cats.slice(0, 3).map((c) => `<li><b>${esc(c.cat)}</b>（${c.count} 份，约占 ${c.pct}%）：${esc(TEACH_TIPS[c.cat] || TEACH_TIPS["其他"])}</li>`).join("") + `</ol>
        <p class="note">这是按错因类型给的通用做法。想要更贴合这道题的建议，请先在设置里配好 AI 接口，再重新点“生成报告”。</p>`;
    }
    h += `<p class="note">错因是 AI 阅卷时顺带判断的，可能有偏差；你自己打分的卷子，AI 说的错因也不一定和你的看法一致。建议挑几份抽查后再用于讲评。</p>`;
  }

  h += `<h2>5. 为什么暂停</h2>`;
  h += reasons.length ? `<table><tr><th>原因</th><th>次数</th></tr>${reasons.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v}</td></tr>`).join("")}</table>` : `<p class="note">没有暂停记录。</p>`;

  h += `<h2>6. 用量和费用</h2>`;
  if (hasUse) {
    h += `<div class="cards"><div class="card"><b>${costKnown ? rd2(tCost) + " 元" : "—"}</b><span>${costKnown ? "估算总费用" : "模型价格未知，只统计 token"}</span></div>
      <div class="card"><b>${N ? (costKnown ? rd2(tCost / N * 1000) / 1000 : "—") : "-"}</b><span>平均每份（元）</span></div>
      <div class="card"><b>${Math.round((tHit + tMiss) / 1000)}k</b><span>输入 tokens（缓存命中 ${pct(tHit, tHit + tMiss)}%）</span></div>
      <div class="card"><b>${Math.round(tOut / 1000)}k</b><span>输出 tokens</span></div></div>
      <p class="note">费用按 DeepSeek 官方价格估算（缓存命中更便宜；北京时间工作日 9-12 点、14-18 点是高峰价，是平时的 2 倍）。实际扣费以 DeepSeek 控制台账单为准。${costKnown ? "" : "（这次用的模型不在价格表里。）"}</p>`;
  } else h += `<p class="note">这批记录没有用量数据（是旧版本记录的）。</p>`;
  h += `<p>时间：${t0 ? fmtT(t0) : "-"} 到 ${t1 ? fmtT(t1) : "-"}（约 ${rd2(mins)} 分钟，含暂停等你处理的时间；平均每份 ${N ? rd2((mins * 60) / N) : "-"} 秒）。</p>`;

  h += `<h2>7. 给你的提醒</h2><ul>${tips.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`;

  h += `<h2>8. 本次设置</h2><table>
    <tr><td>提交方式</td><td>${o.opts.submitMode === "auto" ? "自动填分并提交" : "只填分，手动提交"}</td></tr>
    <tr><td>答案形式</td><td>手写图片</td></tr>
    <tr><td>前 N 份先确认</td><td>${o.opts.confirmFirst}</td></tr>
    <tr><td>每份评两次</td><td>${o.opts.doubleCheck ? "是" : "否"}</td></tr>
    <tr><td>空白直接 0 分</td><td>${o.opts.blankZero ? "是" : "否"}</td></tr>
    <tr><td>置信度门槛</td><td>${o.cfg.threshold ?? 0.7}（手写图片 ${o.cfg.imgThreshold ?? 0.8}）</td></tr>
    <tr><td>模型</td><td>${esc(o.cfg.model || "-")}${o.cfg.visionModel ? "（看图：" + esc(o.cfg.visionModel) + "）" : ""}</td></tr>
    <tr><td>标准答案长度</td><td>${String(P.referenceAnswer || "").length} 字</td></tr></table>`;

  h += `<h2>9. 每一份的明细</h2><p class="note">点“AI 读到的内容”可以看 AI 对手写内容的转写，用来核对有没有读错。打印时会隐藏。</p>
    <table><tr><th>#</th><th>时间</th><th>AI 分</th><th>置信度</th><th>你的分</th><th>最终</th><th>处理方式</th><th>原因 / 转写</th></tr>`;
  E.forEach((x) => {
    const f = fin(x);
    h += `<tr><td>${x.n}</td><td>${new Date(x.t).toLocaleTimeString("zh-CN", { hour12: false })}</td><td>${x.ai ?? "-"}</td><td>${x.conf != null ? Math.round(x.conf * 100) + "%" : "-"}</td><td>${x.human ?? "-"}</td><td><b>${f ?? "-"}</b></td>
      <td><span class="tag ${x.outcome === "human" ? "h" : ""}">${WAY[x.outcome] || x.outcome}</span></td>
      <td>${esc(x.reason || "")}${x.tr ? `<details><summary>AI 读到的内容</summary>${esc(x.tr)}</details>` : ""}</td></tr>`;
  });
  h += `</table><p class="note">想存成 PDF：按 Ctrl+P，打印机选“另存为 PDF”。</p></body></html>`;
  return h;
}
