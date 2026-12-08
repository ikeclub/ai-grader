// 注入阅卷页面：找到"学生答案 / 分数栏 / 提交按钮"，填分、点提交、让用户点选元素
(() => {
  if (window.__aiGrader) return;
  window.__aiGrader = true;

  const UI = "data-ai-grader";
  const BID = "__ai_grader_banner";
  let lastRules = [];
  let clicking = false;   // 我们自己点的按钮，不算"老师手动提交"
  let watching = false;

  const q1 = (sel, root = document) => { if (!sel) return null; try { return root.querySelector(sel); } catch { return null; } };
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const st = getComputedStyle(el);
    return st.visibility !== "hidden" && st.display !== "none";
  };
  const textOf = (el) => {
    if (!el) return "";
    const t = el.matches("textarea,input") ? el.value : (el.innerText || el.textContent || "");
    return t.replace(/\u00a0/g, " ").trim();
  };
  const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + ":" + s.length; };
  const attrs = (el) => [el.name, el.id, el.placeholder, el.getAttribute("aria-label"), el.className, el.title].filter((x) => typeof x === "string").join(" ");

  // ---------- 站点规则 ----------
  function pickRule(rules) {
    return (rules || []).find((r) => {
      if (r.enabled === false) return false;
      try {
        return new RegExp(r.hostPattern).test(location.hostname) &&
          (!r.pathPattern || new RegExp(r.pathPattern).test(location.pathname));
      } catch { return false; }
    }) || {};
  }

  // ---------- 自动猜（规则没写的部分） ----------
  const RE_SCORE = /分|score|mark|point|grade/i;
  function findScoreInput() {
    let best = null, bs = 0;
    document.querySelectorAll("input").forEach((el) => {
      if (el.closest(`[${UI}]`) || !visible(el)) return;
      const t = (el.type || "text").toLowerCase();
      if (!["text", "number", "tel", ""].includes(t)) return;
      let s = 0;
      if (RE_SCORE.test(attrs(el))) s += 3;
      if (t === "number") s += 2;
      if (el.max !== "" && !isNaN(Number(el.max))) s += 1;
      if (/得分|打分|评分|分数/.test((el.parentElement?.innerText || "").slice(0, 30))) s += 2;
      if (s > bs) { bs = s; best = el; }
    });
    return bs >= 3 ? best : null;
  }

  const RE_SUBMIT = /^\s*(提交|确认|确定|保存|提交评分|提交分数|打分|完成|submit|save|ok)(并.{0,4})?\s*$/i;
  const btnText = (el) => (el.innerText || el.value || el.getAttribute("aria-label") || "").trim();
  function findSubmit(score) {
    const sel = "button,input[type=submit],input[type=button],[role=button],a.btn,.btn,.el-button,.ant-btn";
    const all = [...document.querySelectorAll(sel)].filter((el) => !el.closest(`[${UI}]`) && visible(el) && RE_SUBMIT.test(btnText(el)));
    if (!all.length) return null;
    if (score) {
      let a = score.parentElement;
      for (let i = 0; i < 8 && a; i++, a = a.parentElement) {
        const hit = all.find((b) => a.contains(b));
        if (hit) return hit;
      }
    }
    return all[0];
  }

  const RE_ANS = /answer|stu|response|reply|作答|答案|答题/i;
  const RE_NOT = /ref|standard|correct|key|标准|参考|解析|analysis|score|mark|得分/i;
  function findAnswer(score) {
    let cands = [...document.querySelectorAll("[class],[id],textarea")].filter((el) => {
      if (el.closest(`[${UI}]`) || el === score || !visible(el)) return false;
      const a = (el.id || "") + " " + (typeof el.className === "string" ? el.className : "");
      const isTa = el.tagName === "TEXTAREA";
      if (!isTa && !RE_ANS.test(a)) return false;
      if (RE_NOT.test(a)) return false;
      return textOf(el).length > 0 || !isTa;
    });
    // 只留最里面的一层（排除包着别的候选的外层）
    cands = cands.filter((el) => !cands.some((o) => o !== el && el.contains(o)));
    cands.sort((a, b) => textOf(b).length - textOf(a).length);
    return cands[0] || null;
  }

  function resolve(rules) {
    const rule = pickRule(rules);
    const r = { answer: q1(rule.answerSelector), score: q1(rule.scoreInputSelector), submit: q1(rule.submitSelector), next: q1(rule.nextSelector), qid: q1(rule.qidSelector), auto: {} };
    if (!r.score) { r.score = findScoreInput(); if (r.score) r.auto.score = true; }
    if (!r.submit) { r.submit = findSubmit(r.score); if (r.submit) r.auto.submit = true; }
    if (!r.answer) { r.answer = findAnswer(r.score); if (r.answer) r.auto.answer = true; }
    return r;
  }

  // ---------- 图片答案（手写扫描件） ----------
  const bgUrl = (el) => {
    const bg = getComputedStyle(el).backgroundImage;
    const m = bg && bg.match(/url\((['"]?)(.*?)\1\)/);
    return m ? m[2] : null;
  };
  const canvasKey = (el) => {
    try {
      const t = document.createElement("canvas"); t.width = t.height = 12;
      const c = t.getContext("2d"); c.drawImage(el, 0, 0, 12, 12);
      const px = c.getImageData(0, 0, 12, 12).data; let h = 7;
      for (let i = 0; i < px.length; i += 4) h = (h * 31 + px[i] + px[i + 1]) | 0;
      return "cv" + h;
    } catch { return "cv"; }
  };
  function collectImages(root) {
    const rr = root.getBoundingClientRect();
    const set = new Set();
    const add = (el) => {
      if (el && el.nodeType === 1 && el !== document.body && el !== document.documentElement && !el.closest(`[${UI}]`)) set.add(el);
    };
    if (root.matches("img,canvas") || bgUrl(root)) add(root);
    root.querySelectorAll("img,canvas").forEach(add);
    let n = 0;
    for (const el of root.querySelectorAll("*")) { if (++n > 400) break; if (bgUrl(el)) add(el); }
    // 盖在答案区上面的图层（比如批注画布）也要算：看答案区里几个点上都叠着哪些元素
    [[.5, .2], [.5, .5], [.3, .3], [.7, .3], [.5, .8]].forEach(([fx, fy]) => {
      const x = rr.left + rr.width * fx, y = rr.top + rr.height * fy;
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return;
      document.elementsFromPoint(x, y).forEach((el) => { if (el.matches("img,canvas") || bgUrl(el)) add(el); });
    });
    const rootArea = Math.max(1, rr.width * rr.height);
    let items = [...set].filter(visible).map((el) => {
      const r = el.getBoundingClientRect();
      const iw = Math.min(r.right, rr.right) - Math.max(r.left, rr.left);
      const ih = Math.min(r.bottom, rr.bottom) - Math.max(r.top, rr.top);
      const inter = Math.max(0, iw) * Math.max(0, ih);
      const area = r.width * r.height;
      return { el, r, area, inter };
    }).filter((o) => o.r.width >= 80 && o.r.height >= 80 && o.area >= rootArea * 0.25 && o.area <= rootArea * 4 && o.inter >= o.area * 0.6);
    // 有真正的图片时，丢掉透明的批注画布
    if (items.some((o) => o.el.tagName !== "CANVAS")) items = items.filter((o) => o.el.tagName !== "CANVAS");
    const seen = new Set();
    items = items.map((o) => {
      const tag = o.el.tagName;
      const src = tag === "IMG" ? (o.el.currentSrc || o.el.src) : tag === "CANVAS" ? null : bgUrl(o.el);
      return { ...o, src, key: src || canvasKey(o.el) };
    }).filter((o) => (seen.has(o.key) ? false : seen.add(o.key)));
    items.sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    return items.slice(0, 4);
  }
  async function fetchAsDataURL(src) {
    if (/^data:image\//.test(src)) return src;
    const resp = await fetch(src, { credentials: "include" });
    if (!resp.ok) throw new Error("http " + resp.status);
    const blob = await resp.blob();
    if (!/^image\//.test(blob.type) || blob.size > 25e6) throw new Error("不是可用的图片");
    return await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });
  }
  // 优先取图片原文件（清晰、没有被缩放）；取不到（跨域限制）就告诉侧边栏改用截屏，并给出该裁哪一块
  async function grabImages(rules) {
    const r = resolve(rules);
    if (!r.answer) return { ok: false, reason: "没找到答案区" };
    const items = collectImages(r.answer);
    const images = [];
    for (const it of items) {
      try {
        let data = null;
        if (it.el.tagName === "CANVAS") data = it.el.toDataURL("image/png");
        else if (it.src) data = await fetchAsDataURL(it.src);
        if (data) images.push({ data });
      } catch {}
    }
    let shot = null;
    if (!images.length) {
      const rects = items.length ? items.map((o) => o.r) : [r.answer.getBoundingClientRect()];
      const L = Math.min(...rects.map((x) => x.left)), T = Math.min(...rects.map((x) => x.top));
      const R = Math.max(...rects.map((x) => x.right)), B = Math.max(...rects.map((x) => x.bottom));
      shot = { x: L, y: T, w: R - L, h: B - T, vw: innerWidth, vh: innerHeight };
    }
    return { ok: true, images, shot, found: items.length };
  }

  // ---------- 扫描 / 高亮 ----------
  function clearMarks() {
    document.querySelectorAll("[data-ai-grader-mark]").forEach((n) => {
      n.style.outline = n.__aiOutline || "";
      n.removeAttribute("data-ai-grader-mark");
    });
  }
  function mark(r) {
    clearMarks();
    const paint = (el, color) => {
      if (!el) return;
      el.__aiOutline = el.style.outline;
      el.style.outline = `3px solid ${color}`;
      el.setAttribute("data-ai-grader-mark", "1");
    };
    paint(r.answer, "#4f8cff"); paint(r.score, "#2b8a3e"); paint(r.submit, "#e03131"); paint(r.next, "#868e96"); paint(r.qid, "#f08c00");
  }
  function scan(rules, highlight) {
    const r = resolve(rules);
    const ans = r.answer ? textOf(r.answer) : "";
    const imgs = r.answer ? collectImages(r.answer) : [];
    const imgKey = imgs.map((i) => i.key).join(",");
    if (highlight) mark(r);
    return {
      answerFound: !!r.answer, scoreFound: !!r.score, submitFound: !!r.submit, nextFound: !!r.next,
      qidFound: !!r.qid, qidText: r.qid ? textOf(r.qid).replace(/\s+/g, " ").slice(0, 80) : "",
      auto: r.auto,
      answerText: ans.slice(0, 20000),
      imageCount: imgs.length,
      fingerprint: hash(ans) + "|" + hash(imgKey) + "|" + location.pathname + location.search + location.hash,
      inputMax: r.score && r.score.max !== "" && !isNaN(Number(r.score.max)) ? Number(r.score.max) : null
    };
  }

  // ---------- 填分 / 点按钮 ----------
  function fill(rules, score) {
    const el = resolve(rules).score;
    if (!el) return { ok: false, reason: "没找到分数栏" };
    if (el.disabled || el.readOnly) return { ok: false, reason: "分数栏不可编辑" };
    el.focus();
    const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value") || Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    desc.set.call(el, String(score)); // 用原生方法赋值，Vue/React 页面才认
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.blur();
    if (Number(el.value) !== Number(score)) {
      return { ok: false, reason: `填入后读回的是"${el.value}"，和 ${score} 不一致（可能被页面限制了范围）` };
    }
    return { ok: true };
  }
  function press(rules, which) {
    const el = resolve(rules)[which];
    if (!el) return { ok: false, reason: which === "submit" ? "没找到提交按钮" : "没找到下一份按钮" };
    if (el.disabled || el.getAttribute("aria-disabled") === "true") return { ok: false, reason: "按钮是灰的（可能页面没认可刚填的分数）" };
    clicking = true;
    try { el.click(); } finally { setTimeout(() => (clicking = false), 80); }
    return { ok: true };
  }

  // ---------- 发现老师自己提交了 ----------
  function reportHuman() {
    const el = resolve(lastRules).score;
    chrome.runtime.sendMessage({ type: "humanSubmit", score: el ? el.value : null }).catch(() => {});
  }
  document.addEventListener("click", (e) => {
    if (!watching || clicking) return;
    const r = resolve(lastRules);
    if (r.submit && r.submit.contains(e.target)) reportHuman();
  }, true);
  document.addEventListener("keydown", (e) => {
    if (!watching || clicking || e.key !== "Enter") return;
    const r = resolve(lastRules);
    if (r.score && e.target === r.score) reportHuman();
  }, true);

  // ---------- 顶部提示条 ----------
  function banner(text, kind) {
    let b = document.getElementById(BID);
    if (!text) { if (b) b.remove(); return; }
    if (!b) {
      b = document.createElement("div");
      b.id = BID; b.setAttribute(UI, "1");
      b.style.cssText = "position:fixed;top:0;left:50%;transform:translateX(-50%);max-width:92%;z-index:2147483647;padding:8px 20px;font:14px/1.5 -apple-system,'Microsoft YaHei',sans-serif;text-align:center;color:#fff;border-radius:0 0 12px 12px;box-shadow:0 4px 14px rgba(0,0,0,.35)";
      document.documentElement.appendChild(b);
    }
    b.style.background = kind === "pause" ? "#d9480f" : "#1c7ed6";
    b.textContent = text;
  }

  // 阅卷进行中的小标签（左下角，不挡操作）
  const PID = "__ai_grader_pill";
  function pill(text, kind) {
    let p = document.getElementById(PID);
    if (!text) { if (p) p.remove(); return; }
    if (!p) {
      p = document.createElement("div");
      p.id = PID; p.setAttribute(UI, "1");
      p.style.cssText = "position:fixed;left:14px;bottom:14px;z-index:2147483646;padding:6px 14px;border-radius:999px;font:13px/1.4 -apple-system,'Microsoft YaHei',sans-serif;color:#fff;box-shadow:0 2px 10px rgba(0,0,0,.3);pointer-events:none;opacity:.93";
      document.documentElement.appendChild(p);
    }
    p.style.background = kind === "pause" ? "#d9480f" : "#2f9e44";
    p.textContent = text;
  }

  // ---------- 点选：让老师在页面上点一下，记住那个位置 ----------
  const stableId = (id) => /^[A-Za-z][\w-]{0,40}$/.test(id) && !/\d{4,}/.test(id);
  const stableClass = (c) => /^[A-Za-z][\w-]{1,30}$/.test(c) && !/\d{3,}/.test(c) &&
    !/^(active|hover|focus|selected|disabled|checked|open|show|hidden|is-\w+|has-\w+)$/.test(c);
  function cssPath(el) {
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.documentElement && cur !== document.body) {
      const hasId = cur.id && stableId(cur.id);
      if (hasId) parts.unshift("#" + CSS.escape(cur.id));
      else {
        let part = cur.tagName.toLowerCase();
        const cls = [...cur.classList].filter(stableClass).slice(0, 2);
        if (cls.length) part += "." + cls.map((c) => CSS.escape(c)).join(".");
        const kids = [...cur.parentElement.children];
        if (kids.filter((s) => s.matches(part)).length > 1) {
          part += `:nth-of-type(${kids.filter((s) => s.tagName === cur.tagName).indexOf(cur) + 1})`;
        }
        parts.unshift(part);
      }
      const cand = parts.join(" > ");
      try { const f = document.querySelectorAll(cand); if (f.length === 1 && f[0] === el) return cand; } catch {}
      if (hasId) break;
      cur = cur.parentElement;
    }
    return parts.join(" > ");
  }
  function pick(role) {
    const names = { answer: "学生答案区域", score: "分数输入框", submit: "提交按钮", next: "“下一份”按钮", qid: "题号 / 题目名称（只点含题号的地方，别点“第几份”“剩余几份”）" };
    banner(`请在页面上点一下：${names[role]}（按 Esc 取消）`, "info");
    let hov = null;
    const clr = () => { if (hov) { hov.style.outline = hov.__aiO || ""; hov = null; } };
    const stop = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
    const over = (e) => {
      if (e.target.closest(`[${UI}]`)) return;
      clr(); hov = e.target; hov.__aiO = hov.style.outline; hov.style.outline = "3px solid #ff6b00";
    };
    const finish = (payload) => {
      clr();
      document.removeEventListener("mouseover", over, true);
      document.removeEventListener("click", click, true);
      document.removeEventListener("keydown", key, true);
      ["mousedown", "mouseup", "pointerdown", "pointerup"].forEach((t) => document.removeEventListener(t, stop, true));
      banner("");
      chrome.runtime.sendMessage({ type: "picked", role, ...payload }).catch(() => {});
    };
    const click = (e) => {
      stop(e);
      let t = e.target;
      if (t.closest(`[${UI}]`)) return;
      if (role === "submit" || role === "next") t = t.closest("button,[role=button],input[type=submit],input[type=button],a,.btn") || t;
      if (role === "score") t = (t.matches("input") ? t : t.querySelector("input")) || t;
      finish({ selector: cssPath(t), preview: (textOf(t) || t.tagName).slice(0, 40) });
    };
    const key = (e) => { if (e.key === "Escape") { stop(e); finish({ cancelled: true }); } };
    document.addEventListener("mouseover", over, true);
    document.addEventListener("click", click, true);
    document.addEventListener("keydown", key, true);
    ["mousedown", "mouseup", "pointerdown", "pointerup"].forEach((t) => document.addEventListener(t, stop, true));
  }

  chrome.runtime.onMessage.addListener((m, _s, reply) => {
    if (m.rules) lastRules = m.rules;
    switch (m.type) {
      case "scan": reply(scan(lastRules, m.highlight)); break;
      case "grabImages":
        grabImages(lastRules).then(reply).catch((e) => reply({ ok: false, reason: String(e.message || e) }));
        return true;
      case "shotPrep": {
        [BID, "__ai_grader_pill"].forEach((id) => { const e = document.getElementById(id); if (e) e.style.display = m.on ? "none" : ""; });
        if (m.on) clearMarks();
        reply({ ok: true }); break;
      }
      case "readScore": {
        const el = resolve(lastRules).score;
        reply(el ? { ok: true, value: el.value } : { ok: false, reason: "没找到分数栏" });
        break;
      }
      case "fill": reply(fill(lastRules, m.score)); break;
      case "submit": reply(press(lastRules, "submit")); break;
      case "next": reply(press(lastRules, "next")); break;
      case "watch": watching = !!m.on; reply({ ok: true }); break;
      case "banner": banner(m.text, m.kind); reply({ ok: true }); break;
      case "pill": pill(m.text, m.kind); reply({ ok: true }); break;
      case "clearMarks": clearMarks(); reply({ ok: true }); break;
      case "pick": pick(m.role); reply({ ok: true }); break;
      default: return false;
    }
    return false;
  });
})();
