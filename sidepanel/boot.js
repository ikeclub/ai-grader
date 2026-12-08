// 侧边栏启动兜底：任何一个脚本解析/运行失败，都把错误显示出来，而不是整页空白。
(function () {
  function show(title, detail) {
    try {
      var old = document.getElementById("bootError");
      if (old) old.remove();
      var box = document.createElement("div");
      box.id = "bootError";
      box.style.cssText = "position:fixed;inset:0;z-index:99999;overflow:auto;background:#fff;color:#1f2430;padding:16px;font:13px/1.6 -apple-system,'Segoe UI','Microsoft YaHei',sans-serif";
      var h = document.createElement("h3");
      h.textContent = title;
      h.style.cssText = "margin:0 0 8px;font-size:16px;color:#d64545";
      var p = document.createElement("p");
      p.textContent = "请把下面这段错误发给开发者；可以先点扩展的“重新加载”，再刷新阅卷页面。";
      p.style.cssText = "margin:0 0 10px;color:#6b7385";
      var pre = document.createElement("pre");
      pre.textContent = String(detail || "");
      pre.style.cssText = "white-space:pre-wrap;word-break:break-all;background:#f4f6fb;border:1px solid #e4e8f0;border-radius:8px;padding:10px;font:12px/1.5 Consolas,monospace";
      box.appendChild(h); box.appendChild(p); box.appendChild(pre);
      (document.body || document.documentElement).appendChild(box);
    } catch (_) { /* 兜底本身失败就没办法了 */ }
  }
  window.addEventListener("error", function (e) {
    if (e && (e.message || e.error)) show("侧边栏加载失败", (e.message || e.error) + (e.filename ? "\n" + e.filename + ":" + e.lineno : ""));
  });
  window.addEventListener("unhandledrejection", function (e) {
    var r = e && e.reason;
    show("侧边栏运行出错", (r && (r.stack || r.message)) || String(r || "未知错误"));
  });
})();
