// 客观题（选择/判断/填空）直接在本地比对，不调用 AI
const norm = (s) =>
  String(s || "").normalize("NFKC").toLowerCase().replace(/[\s,，.。;；、:：]/g, "");

export function isObjective(type) {
  return ["choice", "judge", "fill"].includes(type);
}

export function judgeLocal(q) {
  const student = norm(q.studentAnswer);
  const full = Number(q.maxScore);
  let ok = false;
  if (q.type === "choice") {
    const a = [...student].sort().join("");
    const b = [...norm(q.referenceAnswer)].sort().join("");
    ok = a !== "" && a === b;
  } else {
    // 填空/判断：参考答案里用 | 或 ； 分隔多个可接受答案
    const accepted = String(q.referenceAnswer || "").split(/[|；;]/).map(norm).filter(Boolean);
    ok = student !== "" && accepted.includes(student);
  }
  return {
    score: ok ? full : 0,
    deductions: ok ? [] : [{ point: "答案与参考答案不一致", score: -full }],
    comment: ok ? "回答正确" : "回答不正确",
    errors: ok ? [] : [{ cat: student === "" ? "漏答/未答" : "其他", kp: "", detail: student === "" ? "未作答" : "客观题答案与参考答案不一致", lost: full }],
    confidence: 1,
    needsReview: false,
    reviewReasons: [],
    source: "local"
  };
}
