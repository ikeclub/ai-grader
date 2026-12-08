// 在图片里找"黑色墨迹"的范围：忽略红色批改线、纸张边框线和零星污点。用来裁掉大片空白（省 token）和判断是否空白
function analyzeInk(d, w, h) {
  const m = Math.max(3, Math.round(Math.min(w, h) * 0.006)); // 图片最外圈常有纸张边框/扫描黑边，直接不看
  const rows = new Uint32Array(h), cols = new Uint32Array(w);
  for (let y = m; y < h - m; y++) {
    for (let x = m; x < w - m; x++) {
      const i = (y * w + x) * 4;
      if (d[i + 3] > 128 && d[i] < 140 && d[i + 1] < 140 && d[i + 2] < 140) { rows[y]++; cols[x]++; }
    }
  }
  // 贯穿大半张图的长直线（边框、装订线）不是字迹：整行/整列都忽略
  let ink = 0;
  for (let y = 0; y < h; y++) if (rows[y] > w * 0.35) rows[y] = 0;
  for (let x = 0; x < w; x++) if (cols[x] > h * 0.35) cols[x] = 0;
  for (let y = 0; y < h; y++) ink += rows[y];
  const first = (a, n) => { for (let i = 0; i < a.length; i++) if (a[i] >= n) return i; return -1; };
  const last = (a, n) => { for (let i = a.length - 1; i >= 0; i--) if (a[i] >= n) return i; return -1; };
  const x0 = first(cols, 3), x1 = last(cols, 3), y0 = first(rows, 3), y1 = last(rows, 3);
  return { ink, box: x0 < 0 || y0 < 0 ? null : { x0, y0, x1, y1 } };
}
