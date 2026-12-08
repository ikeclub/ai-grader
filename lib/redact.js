// 发送给 AI 之前，先把明显的隐私信息替换掉
export function redact(text) {
  return String(text || "")
    .replace(/\d{17}[\dXx]/g, "[身份证号]")
    .replace(/1[3-9]\d{9}/g, "[手机号]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[邮箱]");
}
