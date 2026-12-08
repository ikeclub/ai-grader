// 价格单位：元 / 百万 tokens，写成 [空闲时段, 高峰时段]。
// 来源：DeepSeek 官方定价页（2026-12-05 查询）。价格会变，请以官方页面为准。
const TABLE = [
  { re: /^deepseek-(v4-)?flash/i, hit: [0.02, 0.04], miss: [1, 2], out: [4, 8] },
  { re: /^deepseek-v4-pro/i, hit: [0.15, 0.3], miss: [4.5, 9], out: [13.5, 27] }
];

// 高峰时段：北京时间周一至周五 9:00-12:00、14:00-18:00。法定节假日无法判断，按高峰算（会略微高估）。
export function isPeak(ts) {
  const d = new Date(ts + 8 * 3600 * 1000);
  const day = d.getUTCDay(), h = d.getUTCHours();
  if (day === 0 || day === 6) return false;
  return (h >= 9 && h < 12) || (h >= 14 && h < 18);
}

// 返回这次调用花了多少元；不认识的模型返回 null（只显示 token，不算钱）
export function costOf(model, u, ts = Date.now()) {
  const p = TABLE.find((t) => t.re.test(String(model || "")));
  if (!p) return null;
  const k = isPeak(ts) ? 1 : 0;
  return (u.hit * p.hit[k] + u.miss * p.miss[k] + u.out * p.out[k]) / 1e6;
}
