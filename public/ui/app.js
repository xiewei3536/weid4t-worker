/**
 * 偉電視管理中心 3.0 — 前端
 * 互動一律用事件委派（data-act、data-confirm、data-copy），頁面裡沒有行內程式。
 * 表單沒有 JS 也能送；有 JS 時改用 fetch，送完只換掉有變的區塊。
 */
(function () {
  "use strict";
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var BAR = ["#F2EFE6", "#FFC917", "#14D9E6", "#2FE07A", "#FF3FA4", "#FF4B3A", "#3D6BFF"];
  var SWEEP = "cubic-bezier(.7,0,.16,1)";
  var TABS = $$(".bar").map(function (b) { return b.dataset.tab; });
  var calm = matchMedia("(prefers-reduced-motion:reduce)").matches;
  var phone = matchMedia("(max-width:899px)");
  var body = document.body;
  var boot = {};
  try { boot = JSON.parse($("#boot").textContent) || {}; } catch (e) { boot = {}; }

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function el(html) { var t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstChild; }
  function store(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch (e) { return null; } return v; }

  /* ───────── 提示與對話框 ───────── */
  var toastT = 0;
  function toast(msg, ok) {
    var t = $("#toast");
    t.textContent = msg;
    t.className = ok === false ? "bad" : "";
    void t.offsetWidth;
    t.classList.add("show");
    clearTimeout(toastT);
    toastT = setTimeout(function () { t.classList.remove("show"); }, ok === false ? 6500 : 3800);
  }
  /** 自己的確認框；回 Promise<boolean>。Esc、按外面＝取消 */
  function ask(text, yes) {
    return new Promise(function (done) {
      var prev = document.activeElement;
      var bg = el('<div class="dim2"><div class="dlg" role="alertdialog" aria-modal="true" aria-label="確認"><p></p><div class="row"><button type="button" class="b b1"></button><button type="button" class="b b2">取消</button></div></div></div>');
      $("p", bg).textContent = text;
      $(".b1", bg).textContent = yes || "確定";
      function end(v) { document.removeEventListener("keydown", key, true); bg.remove(); if (prev && prev.focus) prev.focus(); done(v); }
      function key(e) {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(false); }
        if (e.key === "Tab") { e.preventDefault(); var b = $$("button", bg); b[b.indexOf(document.activeElement) === 0 ? 1 : 0].focus(); }
      }
      document.addEventListener("keydown", key, true);
      bg.addEventListener("click", function (e) { if (e.target === bg || e.target.closest(".b2")) end(false); else if (e.target.closest(".b1")) end(true); });
      body.appendChild(bg);
      $(".b1", bg).focus();
    });
  }

  /* ───────── 頻道、畫面、節目 ───────── */
  var chans = [], byName = {}, byId = {}, guide = null;
  function setChannels(list) {
    chans = (list || []).slice();
    byName = {}; byId = {};
    chans.forEach(function (c) { if (!byName[c.name]) byName[c.name] = c; byId[c.id] = c; });
  }
  /** 官方每 10 分鐘重拍一次畫面；網址帶上這一輪的編號，才不會拿到 CDN 放了幾小時的舊圖 */
  function round() { return Math.floor((Date.now() - 45000) / 600000); }
  function shotUrl(c) { return c && c.shot ? c.shot + (c.shot.indexOf("?") < 0 ? "?" : "&") + "t=" + round() : ""; }
  var seen = {};
  function setPic(scr, c) {
    var url = shotUrl(c), pic = $(".pic", scr);
    if (!pic || !url || scr.dataset.u === url) return;
    scr.dataset.u = url;
    var im = new Image();
    im.alt = "";
    im.referrerPolicy = "no-referrer";
    im.decoding = "async";
    im.onload = function () {
      if (scr.dataset.u !== url) return;
      var old = $$("img", pic);
      old.forEach(function (o) { o.className = "old"; });
      if (!seen[url]) { im.className = "in"; seen[url] = 1; }
      pic.appendChild(im);
      scr.classList.add("lit");
      scr.style.setProperty("--pic", 'url("' + url.replace(/["\\\n]/g, "") + '")');
      setTimeout(function () { old.forEach(function (o) { o.remove(); }); }, 800);
    };
    im.onerror = function () { delete scr.dataset.u; };
    im.src = url;
  }
  /** 這一台現在在播什麼 → { t: 名稱, a: 開始, b: 結束, n: 下一個 } */
  function onAir(id) {
    var list = guide && guide.ch && guide.ch[id];
    if (!list) return null;
    var m = Date.now() / 60000 - guide.base;
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (m >= p[0] && m < p[0] + p[1]) return { t: p[2], a: p[0], b: p[0] + p[1], n: list[i + 1] ? list[i + 1][2] : "" };
      if (p[0] > m) break;
    }
    return null;
  }
  function hm(min) { var d = new Date((guide.base + min) * 60000 + 8 * 3600000); return ("0" + d.getUTCHours()).slice(-2) + ":" + ("0" + d.getUTCMinutes()).slice(-2); }

  /** 把畫面、台號、節目補到每一台電視上 */
  function paint(root) {
    $$("[data-ch]", root || document).forEach(function (t) {
      var c = byName[t.dataset.ch];
      if (!c) return;
      t.style.setProperty("--ch", BAR[c.c] || BAR[0]);
      var no = $(".no", t); if (no) no.textContent = c.no;
      var s = $(".scr", t); if (s && (!t.classList.contains("dv") || !t.hidden)) setPic(s, c);
      var g = onAir(c.id);
      if (g && t.classList.contains("tv")) $(".what", t).textContent = g.t;
      var pr = $(".prog", t);
      if (pr && g) pr.textContent = "《" + g.t + "》" + hm(g.a) + "～" + hm(g.b) + (g.n ? "，接著《" + g.n + "》" : "");
    });
    var first = $('[data-pic="first"]');
    if (first && chans.length) setPic(first.parentNode, chans[0]);
  }
  function watchingIds() {
    var out = [];
    $$(".tv[data-s=on]").forEach(function (t) { var c = byName[t.dataset.ch]; if (c) out.push(c.id); });
    return out;
  }

  /* ───────── 電視牆 ───────── */
  var wall = null;
  function startWall() {
    if (!window.WeiWall) return;
    wall = window.WeiWall($("#gl"), { small: phone.matches, still: calm, onfail: function () { wall = null; $("#gl").style.display = "none"; } });
    if (!wall) { $("#gl").style.display = "none"; return; }
    feedWall();
  }
  function wallList() { return chans.filter(function (c) { return c.shot; }).map(function (c) { return { id: c.id, shot: shotUrl(c) }; }); }
  function feedWall() {
    if (!wall) return;
    var l = wallList();
    if (!l.length) { $("#gl").style.opacity = ".08"; return; }
    $("#gl").style.opacity = "";
    var on = watchingIds();
    l.forEach(function (c) { c.on = on.indexOf(c.id) >= 0; });
    wall.channels(l);
    tuneWall();
  }
  function tuneWall() {
    if (!wall) return;
    var show = TABS[cur] === "overview" && !document.hidden && !$(".over");
    if (show) wall.play(); else wall.pause();
  }
  addEventListener("pointermove", function (e) { if (wall && !phone.matches) wall.pointer(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2); }, { passive: true });
  document.addEventListener("visibilitychange", tuneWall);
  addEventListener("resize", function () { if (wall && !wall.running()) wall.redraw(); });

  /* ───────── 換頁：整組色帶掃過 ───────── */
  var cur = 0, dev = "";
  function panelOf(i) { return $("#p-" + TABS[i]); }
  function mark(i) {
    body.dataset.tab = TABS[i];
    body.style.setProperty("--a", i);
    $$(".bar").forEach(function (b, k) {
      b.classList.toggle("L", k <= i);
      if (k === i) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
  }
  function show(i, instant) {
    var old = cur, np = panelOf(i), op = panelOf(old), bars = $$(".bar");
    if (i === old && np.classList.contains("on")) return;
    cur = i;
    var fwd = i > old, step = 26;
    bars.forEach(function (b, k) {
      var d = fwd ? (k > old && k <= i ? (k - old - 1) * step : 0) : (k > i && k <= old ? (old - k) * step : 0);
      b.style.transitionDelay = instant || calm ? "0s" : d + "ms";
    });
    mark(i);
    $$(".panel").forEach(function (p) { p.classList.remove("on", "off"); p.getAnimations && p.getAnimations().forEach(function (a) { a.cancel(); }); });
    np.classList.add("on");
    body.classList.remove("deep");
    $(".scroll", np).scrollTop = 0;
    if (!instant && !calm && np.animate) {
      // 往後翻：新頁從色帶後面被拉出來；往前翻：舊頁被色帶收回去。外框移動、內容反向移動，看起來就是一道移動的裁切邊
      var top = fwd ? np : op, opt = { duration: 620, easing: SWEEP, delay: fwd ? (i - old - 1) * step : 0, fill: "backwards" };
      op.classList.add("off");
      top.style.zIndex = 8;
      top.style.overflow = "hidden";
      var inner = $(".scroll", top), a = ["translateX(100%)", "translateX(0)"], b = ["translateX(-100%)", "translateX(0)"];
      if (!fwd) { a.reverse(); b.reverse(); }
      inner.animate({ transform: b }, opt);
      var an = top.animate({ transform: a }, opt);
      var band = null;
      if (phone.matches) {
        band = el('<div aria-hidden="true" style="position:fixed;z-index:9;top:0;bottom:var(--nav);left:0;width:42px;pointer-events:none;background:linear-gradient(90deg,' + BAR.map(function (c, k) { return c + " " + (k * 6) + "px " + (k * 6 + 6) + "px"; }).join(",") + ')"></div>');
        body.appendChild(band);
        band.animate({ transform: fwd ? ["translateX(" + innerWidth + "px)", "translateX(-42px)"] : ["translateX(-42px)", "translateX(" + innerWidth + "px)"] }, { duration: 620, easing: SWEEP, fill: "both" });
      }
      var end = function () { op.classList.remove("off"); top.style.zIndex = ""; top.style.overflow = ""; if (band) band.remove(); };
      an.onfinish = end; an.oncancel = end;
      setTimeout(end, 1200);   // 分頁切到背景時動畫可能不觸發完成事件
    }
    tuneWall();
  }
  function parseHash() {
    var h = (location.hash || "").slice(1), i;
    try { h = decodeURIComponent(h); } catch (e) { h = ""; }
    i = h.indexOf("/");
    return { tab: i < 0 ? h : h.slice(0, i), sub: i < 0 ? "" : h.slice(i + 1) };
  }
  function route(instant) {
    var r = parseHash(), i = TABS.indexOf(r.tab);
    if (i < 0) i = 0;
    show(i, instant);
    if (TABS[i] === "devices") pickDev(r.sub);
    store("weitvTab", location.hash);
  }
  var hops = 0;   // 在站內換過幾次頁；大於 0 時「返回」才走瀏覽器的上一頁
  addEventListener("hashchange", function () { hops++; closePicker(); route(false); });

  /* ───────── 電視分頁：左清單、右詳情 ───────── */
  function pickDev(id) {
    var all = $$(".dv");
    var open = !!id && all.some(function (d) { return d.dataset.dev === id; });
    if (!open) id = phone.matches ? "" : (dev && all.some(function (d) { return d.dataset.dev === dev; }) ? dev : ($(".rr") || { dataset: {} }).dataset.dev || "");
    dev = id || dev;
    all.forEach(function (d) { d.hidden = d.dataset.dev !== id; });
    $$(".rr").forEach(function (r) { if (r.dataset.dev === id) r.setAttribute("aria-current", "true"); else r.removeAttribute("aria-current"); });
    var box = $("#devDetail");
    if (box) { box.classList.toggle("open", open); if (open && box.dataset.at !== id) box.scrollTop = 0; box.dataset.at = id; }
    var d = all.filter(function (x) { return x.dataset.dev === id; })[0];
    if (d) paint(d.parentNode);
  }

  /* ───────── 篩選 ───────── */
  var devF = "all", codeF = "all";
  function filterDevs() {
    var q = ($("#devSearch") || {}).value || "", n = 0;
    q = q.trim().toLowerCase();
    var need = { online: ["online", "1"], offline: ["online", "0"], unauth: ["authed", "0"], blocked: ["blocked", "1"], oldver: ["oldver", "1"], backup: ["backup", "1"], stall: ["stall", "1"] }[devF];
    $$(".rr").forEach(function (r) {
      var ok = (!q || (r.dataset.search || "").indexOf(q) >= 0) && (!need || r.dataset[need[0]] === need[1]);
      r.hidden = !ok;
      if (ok) n++;
    });
    $$("#devList .place").forEach(function (h) {
      var e = h.nextElementSibling, any = false;
      while (e && !e.classList.contains("place")) { if (!e.hidden) any = true; e = e.nextElementSibling; }
      h.hidden = !any;
    });
    if ($("#devEmpty")) $("#devEmpty").hidden = n > 0;
  }
  function filterCodes() {
    var q = (($("#codeSearch") || {}).value || "").trim().toLowerCase();
    $$("#codeList .code").forEach(function (r) { r.hidden = !((!q || (r.dataset.search || "").indexOf(q) >= 0) && (codeF === "all" || r.dataset.status === codeF)); });
  }
  function markChips(box, f) { $$(".chip", box).forEach(function (c) { c.classList.toggle("on", c.dataset.f === f); }); }

  /* ───────── 局部刷新 ───────── */
  var seq = {};
  /** 換內容前記住：打到一半的表單、展開中的摺疊區；換完放回去，自動更新才不會吃掉正在打的字 */
  function keepState(host) {
    var key = function (f) { return f.getAttribute("action") + "|" + $$("input[type=hidden]", f).map(function (x) { return x.name + "=" + x.value; }).join("&"); };
    var at = function (d) { var box = d.closest("[data-dev]"); return (box ? box.dataset.dev : "") + "|" + $$("details", box || host).indexOf(d); };
    var forms = $$("form", host).filter(function (f) { return f.dataset.dirty; }).map(function (f) {
      return [key(f), $$("input:not([type=hidden]):not([type=file]),textarea,select", f).map(function (x) { return [x.name, x.type === "checkbox" || x.type === "radio" ? x.checked : x.value, x.value]; })];
    });
    var open = {};
    $$("details", host).forEach(function (d) { open[at(d)] = d.open; });
    return function () {
      $$("details", host).forEach(function (d) { if (open[at(d)] === true) d.open = true; });
      forms.forEach(function (o) {
        var f = $$("form", host).filter(function (x) { return key(x) === o[0]; })[0];
        if (!f) return;
        f.dataset.dirty = "1";
        var used = [];
        o[1].forEach(function (v) {
          var x = $$("input:not([type=hidden]):not([type=file]),textarea,select", f).filter(function (e) { return used.indexOf(e) < 0 && e.name === v[0] && (!/^(checkbox|radio)$/.test(e.type) || e.value === v[2]); })[0];
          if (!x) return;
          used.push(x);
          if (x.type === "checkbox" || x.type === "radio") x.checked = v[1]; else x.value = v[1];
        });
      });
    };
  }
  function setPart(name, html) {
    var host = $('[data-part="' + name + '"]');
    if (!host) return;
    var keep = { q: ($("#devSearch") || {}).value, c: ($("#codeSearch") || {}).value, rail: ($(".rail") || {}).scrollTop, det: ($("#devDetail") || {}).scrollTop, at: ($("#devDetail") || { dataset: {} }).dataset.at };
    var back = keepState(host);
    host.innerHTML = html;
    back();
    host.classList.remove("loading");
    if (name === "devices") {
      if ($("#devSearch") && keep.q) $("#devSearch").value = keep.q;
      if ($('#devFilters [data-f="' + devF + '"]')) markChips($("#devFilters"), devF); else devF = "all";
      if ($("#devDetail")) $("#devDetail").dataset.at = keep.at || "";
      pickDev(parseHash().tab === "devices" ? parseHash().sub : "");
      filterDevs();
      if ($(".rail")) $(".rail").scrollTop = keep.rail || 0;
      if ($("#devDetail") && $("#devDetail").dataset.at === keep.at) $("#devDetail").scrollTop = keep.det || 0;
      counts();
    }
    if (name === "codes") {
      if ($("#codeSearch") && keep.c) $("#codeSearch").value = keep.c;
      if ($("#codeFilters")) markChips($("#codeFilters"), codeF);
      filterCodes();
    }
    paint(host);
    if (name === "overview" && wall) wall.watching(watchingIds());
  }
  function counts() {
    var all = $$(".rr"), on = all.filter(function (r) { return r.dataset.online === "1"; }).length;
    var c = $('[data-count="devices"]'); if (c) c.textContent = all.length ? on : "";
    var w = $$('.rr[data-s="new"]').length, a = $('[data-count="auth"]'); if (a) a.textContent = w || "";
  }
  function getJson(url, opt) {
    opt = opt || {};
    opt.headers = Object.assign({ "X-Requested-With": "fetch" }, opt.headers || {});
    opt.credentials = "same-origin";
    return fetch(url, opt).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: "伺服器回了看不懂的內容（HTTP " + r.status + "）" }; }).then(function (j) {
        if (r.status === 401 && j.relogin) { toast("登入過期了，帶你回登入頁", false); setTimeout(function () { location.reload(); }, 1200); }
        j.__status = r.status;
        return j;
      });
    });
  }
  /** 一次讀好幾塊：伺服器只列一次裝置清單，省免費額度 */
  function refresh(names, quiet) {
    names = (names || []).filter(function (n, i, a) { return n && a.indexOf(n) === i && $('[data-part="' + n + '"]'); });
    if (!names.length) return Promise.resolve(true);
    var mine = {};
    names.forEach(function (n) { mine[n] = seq[n] = (seq[n] || 0) + 1; if (!quiet) $('[data-part="' + n + '"]').classList.add("loading"); });
    return getJson("/admin/partial?json=1&name=" + names.join(",")).then(function (j) {
      if (!j.ok) throw new Error(j.error || "HTTP " + j.__status);
      names.forEach(function (n) { if (mine[n] === seq[n] && j.parts[n] != null) setPart(n, j.parts[n]); });
      return true;
    }).catch(function () {
      names.forEach(function (n) { var h = $('[data-part="' + n + '"]'); if (h) h.classList.remove("loading"); });
      if (!quiet) toast("更新失敗，畫面先留著上次的內容", false);
      return false;
    });
  }
  document.addEventListener("input", function (e) { var f = e.target.form; if (f) f.dataset.dirty = "1"; });

  /* ───────── 表單 ───────── */
  // 舊 iOS 沒有 ev.submitter：記住最後按的送出鈕，「立即停止／測試發送」才不會變成主按鈕
  document.addEventListener("click", function (e) { var b = e.target.closest && e.target.closest("button"); if (b && b.form) b.form.__btn = b; }, true);
  document.addEventListener("submit", function (e) {
    var form = e.target;
    if (!form || form.hasAttribute("data-native")) return;
    e.preventDefault();
    var btn = e.submitter || form.__btn || $("button[type=submit],button:not([type])", form);
    form.__btn = null;
    var text = form.getAttribute("data-confirm");
    (text ? ask(text) : Promise.resolve(true)).then(function (yes) { if (yes) send(form, btn); });
  });
  function send(form, btn) {
    var fd = new FormData(form);
    if (btn && btn.name) fd.set(btn.name, btn.value);
    var url = (btn && btn.getAttribute("formaction")) || form.getAttribute("action");
    if (btn) { btn.disabled = true; btn.classList.add("busy"); }
    return getJson(url, { method: "POST", body: fd }).then(function (j) {
      if (j.relogin) return;
      toast(j.message || j.error || (j.ok ? "完成" : "沒有成功"), j.ok !== false);
      if (j.ok === false) return;
      delete form.dataset.dirty;
      if (j.codes && j.codes.length) codesBox(j.codes, j.days, j.note);
      if (form.hasAttribute("data-reset")) form.reset();
      if (j.channels) loadChannels(true);
      if (j.refresh) refresh(j.refresh, true);
    }).catch(function () { toast("連線失敗，請再試一次", false); }).then(function () { if (btn) { btn.disabled = false; btn.classList.remove("busy"); } });
  }
  function copy(text, msg) {
    var ok = function () { toast(msg || "已複製"); };
    var old = function () {
      var t = document.createElement("textarea");
      t.value = text; t.className = "vh"; body.appendChild(t); t.select();
      try { document.execCommand("copy"); ok(); } catch (e) { toast("複製失敗，請手動選取", false); }
      t.remove();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, old); else old();
  }
  function codesBox(codes, days, note) {
    var bg = el('<div class="dim2"><div class="dlg" role="dialog" aria-modal="true" aria-label="啟動碼"><h3>已產生 ' + codes.length + ' 組啟動碼</h3><p></p><div class="cl">' + codes.map(function (c) { return "<b>" + esc(c) + "</b>"; }).join("") + '</div><div class="row"><button type="button" class="b b1">複製全部</button><button type="button" class="b b2">關閉</button></div></div></div>');
    $("p", bg).textContent = (days > 0 ? "可用 " + days + " 天" : "永久有效") + (note ? "・" + note : "");
    bg.addEventListener("click", function (e) {
      if (e.target.closest(".b1")) copy(codes.join("\n"), "已複製 " + codes.length + " 組啟動碼");
      else if (e.target.closest(".b2")) bg.remove();
    });
    body.appendChild(bg);
    $(".b1", bg).focus();
  }

  /* ───────── 看圖選台 ───────── */
  var pickFor = null;
  function openPicker(id, name) {
    pickFor = { id: id, name: name };
    if (!chans.length) { toast("頻道清單還沒準備好，正在讀取…"); loadChannels(true).then(function (n) { if (n) openPicker(id, name); else toast("讀不到頻道清單，請到「直播源」檢查網址", false); }); return; }
    var fd = new FormData(); fd.append("id", id); fd.append("action", "assist");
    getJson("/admin/device", { method: "POST", body: fd }).catch(function () {});   // 讓盒子改成 10 秒報到一次，換台幾秒就到
    var groups = [];
    chans.forEach(function (c) { if (!groups.some(function (g) { return g[0] === c.g; })) groups.push([c.g, c.c]); });
    var host = $("#host");
    host.innerHTML = '<div class="over" role="dialog" aria-modal="true" aria-label="選頻道"><div class="ot"><h2></h2><input type="search" placeholder="台名或台號" aria-label="搜尋頻道"><button type="button" class="ub" data-act="picker-close" aria-label="關閉"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M5 5l14 14M19 5L5 19"/></svg></button></div><div class="gt">'
      + '<button type="button" class="on" data-act="picker-group" data-g="" style="--gc:#F2EFE6">全部 ' + chans.length + "</button>"
      + groups.map(function (g) { return '<button type="button" data-act="picker-group" data-g="' + esc(g[0]) + '" style="--gc:' + BAR[g[1]] + '">' + esc(g[0]) + "</button>"; }).join("")
      + '</div><div class="gg"></div></div>';
    $("h2", host).textContent = "幫「" + name + "」換到哪一台？";
    var now = $$(".dv").filter(function (d) { return d.dataset.dev === id; })[0];
    var curName = now ? now.dataset.ch : "";
    $(".gg", host).innerHTML = chans.map(function (c) {
      var g = onAir(c.id);
      return '<button type="button" class="ct' + (c.name === curName ? " cur" : "") + '" data-act="tune" data-no="' + c.no + '" data-g="' + esc(c.g) + '" data-ch="' + esc(c.name) + '" data-s="on" data-q="' + esc((c.no + " " + c.name + " " + (g ? g.t : "")).toLowerCase()) + '" style="--ch:' + BAR[c.c] + '"><span class="scr"><span class="pic"></span><span class="cap"><b class="no">' + c.no + '</b><span class="cn">' + esc(c.name) + '</span></span></span><span class="p">' + esc(g ? g.t : "") + "</span></button>";
    }).join("");
    // 捲到才載圖：一百多張不要一次全抓
    var io = new IntersectionObserver(function (es) { es.forEach(function (x) { if (x.isIntersecting) { io.unobserve(x.target); setPic($(".scr", x.target), byName[x.target.dataset.ch]); } }); }, { root: $(".gg", host), rootMargin: "300px" });
    $$(".ct", host).forEach(function (t) { io.observe(t); });
    $("input", host).addEventListener("input", filterPicker);
    if (!phone.matches) $("input", host).focus();
    tuneWall();
  }
  function filterPicker() {
    var q = $(".ot input").value.trim().toLowerCase(), g = ($(".gt .on") || { dataset: {} }).dataset.g || "";
    $$(".ct").forEach(function (t) { t.hidden = !((!g || t.dataset.g === g) && (!q || t.dataset.q.indexOf(q) >= 0)); });
  }
  function closePicker() {
    var o = $(".over"); if (!o) return;
    pickFor = null;
    o.classList.add("out");
    setTimeout(function () { o.remove(); tuneWall(); }, calm ? 0 : 300);
  }
  var tuneT = [];
  function tune(btn) {
    if (!pickFor) return;
    var p = pickFor, name = btn.dataset.ch, fd = new FormData();
    fd.append("id", p.id); fd.append("action", "cmd"); fd.append("value", "tune"); fd.append("arg", btn.dataset.no); fd.append("label", name);
    btn.classList.add("go");
    getJson("/admin/device", { method: "POST", body: fd }).then(function (j) {
      toast(j.message || j.error || "沒有成功", j.ok !== false);
      if (!j.ok) return;
      setTimeout(closePicker, calm ? 0 : 420);
      tuneT.forEach(clearTimeout);
      refresh(["devices"], true);
      // 盒子換好之後會回報，跟著看幾次，換到了就說一聲
      tuneT = [12, 25, 50, 95].map(function (s, k, all) {
        return setTimeout(function () {
          refresh(["overview", "devices"], true).then(function () {
            var d = $$(".dv").filter(function (x) { return x.dataset.dev === p.id; })[0];
            if (d && d.dataset.ch === name) { tuneT.forEach(clearTimeout); toast("換好了，「" + p.name + "」正在看 " + name); }
          });
        }, s * 1000);
      });
    }).catch(function () { toast("連線失敗，請再試一次", false); });
  }

  /* ───────── 測試來源 ───────── */
  function sec(ms) { return (Math.max(0, ms || 0) / 1000).toFixed(1) + " 秒"; }
  function homeResult(h, label) {
    if (!h) return ["bad", label + "：還沒有家用代理登記過", "<p>在家裡電腦執行安裝指令，裝好幾分鐘內就會登記。</p>"];
    var p = h.probe, on = h.state === "online", good = on && h.healthy && (!p || p.ok);
    return [good ? "" : "bad", label + "：" + (!on ? "家用代理離線" : !h.healthy ? "家用代理自己實測播不出來" : p ? "家用代理實測正常" : "家用代理在線（舊版，沒有播放實測）"),
      "<p>區網網址雲端連不到，這裡看的是代理自己每 5 分鐘的實測（" + esc(h.seenText || "-") + "回報）。</p><p>" + (p ? p.ok ? esc((p.channel || "測試台") + " 播放正常（播放清單 " + sec(p.m3u8Ms) + "、切片 " + sec(p.segMs) + "）") : esc(p.error || "播不出來") : "沒有實測資料") + "</p><p>" + esc(h.lanUrl || "-") + "・版本 " + esc(h.version || "-") + "・" + esc(h.channels == null ? "-" : h.channels) + " 台頻道</p>"];
  }
  function boxesText(b, bk) {
    if (!b) return "";
    var a = b.onBackup > 0 ? "<p>目前有 " + b.onBackup + " 台電視正走備援線路。</p>" : "";
    if (bk) return a;
    return (b.ok > 0 ? "<p>電視實測：" + b.ok + " 台最近成功載入（最多 " + b.maxCount + " 台頻道，" + esc(b.recentRel) + "）。這是真實結果，可以放心儲存。</p>" : b.reported > 0 ? '<p class="bad">電視有回報，但最近沒有成功載入。</p>' : "") + a;
  }
  function testSource(which, btn) {
    var bk = which === "backup", out = $(bk ? "#testResultBackup" : "#testResult"), url = $(bk ? "#backupSubscriptionUrl" : "#subscriptionUrl").value.trim(), label = bk ? "備援線路" : "主線路";
    function put(r) { out.hidden = false; out.className = "result " + r[0]; out.innerHTML = "<h4>" + esc(r[1]) + "</h4>" + r[2]; }
    if (!url && !bk) { put(["warn", "主線路網址是空的", "<p>請先貼上訂閱網址。</p>"]); return; }
    put(["", "測試" + label + "中…", "<p>" + (url ? "正在連線、抓清單，並真的播一台，約 2～10 秒。" : "備援欄是空的，改看家用代理的實測結果。") + "</p>"]);
    btn.disabled = true; btn.classList.add("busy");
    var fd = new FormData(); fd.append("subscriptionUrl", url); if (!url) fd.append("which", "home");
    getJson("/admin/test", { method: "POST", body: fd }).then(function (d) {
      if (!d.ok) { put(["bad", label + "：測試失敗", "<p>" + esc(d.error || "原因不明") + "</p>" + boxesText(d.boxes, bk)]); return; }
      if (d.lan) { var h = homeResult(d.home, label); h[2] += boxesText(d.boxes, bk); put(h); return; }
      var listOk = d.httpOk && d.channelCount > 0, st = d.stream, off = st && st.segmentOffset, good = listOk && st && st.ok && !off, play = "";
      if (st) {
        var head = "真的播一台（" + esc(d.channel || "測試台") + "）：";
        play = off ? "<p>" + head + "最新切片失效（" + esc(st.latestSegmentError) + "），往回 " + Number(st.segmentOffset) + " 片可以讀。</p>"
          : st.ok ? "<p>" + head + "播放清單 " + sec(st.m3u8Ms) + "、切片 " + sec(st.segMs) + "，畫面資料正常。</p>" + (st.viaProxy ? "<p>雲端機房直接連 CDN 抓不到（" + esc(st.cdnError || "原因不明") + "），這次測的是主機代抓。電視在台灣是直接向 CDN 下載，通常不受影響。</p>" : "")
          : '<p class="bad">' + head + esc(st.error || "播不出來") + "。清單抓得到，但實際播放失敗。</p>";
      }
      var groups = (d.groups || []).length ? '<div class="chips">' + d.groups.map(function (g) { return "<span>" + esc(g.name) + " <b>" + g.count + "</b></span>"; }).join("") + "</div>" : "";
      put([good ? "" : off ? "warn" : "bad", label + "：" + (good ? "可以播" : off ? "最新切片失效" : listOk ? "清單正常，但播不出來" : "雲端連不到"),
        "<p>" + d.channelCount + " 台頻道・HTTP " + d.httpStatus + "・" + Math.round(d.bytes / 1024) + " KB・" + sec(d.ms) + "</p>" + play + groups
        + ((d.paused || []).length ? "<p>另有 " + d.paused.length + " 台暫停播出：" + esc(d.paused.slice(0, 8).join("、")) + (d.paused.length > 8 ? " 等" : "") + "</p>" : "")
        + (listOk ? "" : "<p>這個測試是從 Cloudflare 雲端連過去。如果來源只允許台灣或家用網路，雲端會被擋，但電視從家裡直接連，通常還是能看。</p>") + boxesText(d.boxes, bk)]);
    }).catch(function () { put(["bad", "測試請求失敗", "<p>連線有問題，請再試一次。</p>"]); }).then(function () { btn.disabled = false; btn.classList.remove("busy"); });
  }

  /* ───────── 頻道目錄與節目表 ───────── */
  function loadChannels(fresh) {
    return getJson("/admin/channels" + (fresh ? "?fresh=1" : "")).then(function (j) {
      if (j.ok && j.list && j.list.length) { setChannels(j.list); feedWall(); paint(); return j.list.length; }
      return 0;
    }).catch(function () { return 0; });
  }
  function loadGuide() {
    return fetch("/admin/guide", { headers: { "X-Requested-With": "fetch" }, credentials: "same-origin" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (g) { if (g && g.ch && g.base) { guide = g; paint(); } }).catch(function () {});
  }

  /* ───────── 按鈕 ───────── */
  document.addEventListener("click", function (e) {
    var t = e.target.closest ? e.target.closest("[data-act],[data-copy]") : null;
    if (!t) return;
    if (t.dataset.copy) { copy(t.dataset.copy, "已複製 " + t.dataset.copy); return; }
    var b;
    switch (t.dataset.act) {
      case "refresh": t.classList.add("spin"); refresh(["overview", "devices", "source", "home", "auth", "codes", "notice", "alerts", "system"]).then(function (ok) { t.classList.remove("spin"); if (ok) toast("已更新"); }); loadGuide(); break;
      case "dev-filter": devF = t.dataset.f; markChips(t.parentNode, devF); filterDevs(); break;
      case "code-filter": codeF = t.dataset.f; markChips(t.parentNode, codeF); filterCodes(); break;
      case "dev-back": if (hops > 0) { hops = -1; history.back(); } else location.hash = "devices"; break;
      case "fill": b = $("input[type=text]", t.closest("form")); b.value = t.dataset.v; b.focus(); break;
      case "picker": openPicker(t.dataset.dev, t.dataset.name); break;
      case "picker-close": closePicker(); break;
      case "picker-group": $$(".gt button").forEach(function (x) { x.classList.toggle("on", x === t); }); filterPicker(); $(".gg").scrollTop = 0; break;
      case "tune": tune(t); break;
      case "test": testSource(t.dataset.which, t); break;
      case "key-show": b = $("#homeKey"); b.type = b.type === "password" ? "text" : "password"; $("span", t).textContent = b.type === "password" ? "顯示" : "隱藏"; break;
      case "key-copy": copy($("#homeKey").value, "已複製金鑰"); break;
    }
  });
  document.addEventListener("input", function (e) {
    var id = e.target.id;
    if (id === "devSearch") filterDevs();
    if (id === "codeSearch") filterCodes();
    if (id === "f-marquee") { $("#mkMarquee").textContent = e.target.value; $("#mkMarquee").parentNode.classList.toggle("none", !e.target.value.trim()); }
    if (id === "f-notice") $("#mkNotice").textContent = e.target.value;
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && $(".over") && !$(".dim2")) closePicker(); });

  /* ───────── 時鐘與自動更新 ───────── */
  function tick() { var d = new Date(Date.now() + 8 * 3600000); $("#clock").textContent = ("0" + d.getUTCHours()).slice(-2) + ":" + ("0" + d.getUTCMinutes()).slice(-2); }
  setInterval(tick, 10000); tick();
  var lastRound = round();
  // 每 3 分鐘更新一次狀態（KV 列舉免費額度每天 1000 次，別太勤）；畫面每 10 分鐘跟著官方換新
  setInterval(function () {
    if (document.hidden || $(".over") || $(".dim2")) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || "")) return;
    var tab = TABS[cur];
    if (tab === "overview" || tab === "devices") refresh(["overview", "devices"], true);
  }, 180000);
  setInterval(function () {
    if (document.hidden) return;
    if (round() !== lastRound) { lastRound = round(); if (wall) wall.refresh(wallList()); }
    paint();
  }, 30000);
  setInterval(function () { if (!document.hidden) loadGuide(); }, 3600000);
  // 往下捲：牆暗下來讓位給文字，右上角的按鈕也先收起來，不擋內容
  document.addEventListener("scroll", function (e) {
    var t = e.target, p = t.closest && t.closest(".panel.on");
    if (!p) return;
    body.classList.toggle("deep", t.scrollTop > 36 && !(t.classList.contains("rail") && !phone.matches));
    if (wall && p.id === "p-overview") wall.dim(Math.max(0.22, 1 - t.scrollTop / 420));
  }, { passive: true, capture: true });

  /* ───────── 開播 ───────── */
  function curtain() {
    var tc = $("#tc"), first = !store("weitvSeen");
    store("weitvSeen", "1");
    $$("#p-overview .say>*,#p-overview .tv,#p-overview .below>*").slice(0, 16).forEach(function (x, i) { x.style.setProperty("--d", i); });
    if (calm || !tc || !tc.animate) { if (tc) tc.remove(); body.classList.remove("intro"); return; }
    setTimeout(function () {
      body.classList.remove("intro");
      body.classList.add("enter");
      var bars = $("#bars"), W = innerWidth, w = W / 7, bw = phone.matches ? 0 : parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bw")) || 38, D = first ? 980 : 560, n = 0;
      bars.style.visibility = "hidden";
      $$("i", tc).forEach(function (b, i) {
        var to = phone.matches ? "translateY(" + (i % 2 ? "" : "-") + "102%)" : "translateX(" + ((i <= cur ? i * bw : W - (7 - i) * bw) - i * w) + "px) scaleX(" + bw / w + ")";
        b.animate({ transform: ["none", to] }, { duration: D, easing: SWEEP, delay: phone.matches ? i * 45 : Math.abs(i - 3) * 22, fill: "both" }).onfinish = function () { if (++n === 7) { bars.style.visibility = ""; tc.remove(); } };
      });
      if (phone.matches) bars.style.visibility = "";
      setTimeout(function () { bars.style.visibility = ""; if (tc.parentNode) tc.remove(); }, D + 900);
      setTimeout(function () { body.classList.remove("enter"); }, 3200);
    }, first ? 950 : 140);
  }

  setChannels(boot.channels);
  if (!location.hash && store("weitvTab") && /^#[a-z]+/.test(store("weitvTab"))) history.replaceState(null, "", store("weitvTab"));
  route(true);
  paint();
  startWall();
  curtain();
  loadGuide();
  if (!chans.length) loadChannels(true);
})();
