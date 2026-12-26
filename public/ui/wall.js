/**
 * 電視牆：用 WebGL2 把整份頻道清單的「真實播出畫面」排成一道弧形牆。
 *
 * 開場是滿版七色彩條（電視的檢驗圖），每一格收到畫面就「調到訊號」：雜訊 → 錯位 → 畫面。
 * 畫面來自清單裡的 shot 網址（官方每 10 分鐘自動重拍一次的縮圖），不是影片串流，不佔直播線路。
 *
 * 沒有 WebGL2、或使用者要求減少動態時：畫一次靜止畫面就停，不影響任何功能。
 */
(function () {
  "use strict";

  var BARS = [
    [0.949, 0.937, 0.902], [1.0, 0.788, 0.09], [0.078, 0.851, 0.902], [0.184, 0.878, 0.478],
    [1.0, 0.247, 0.643], [1.0, 0.294, 0.227], [0.239, 0.42, 1.0],
  ];

  var VS = "#version 300 es\n" +
    "layout(location=0) in vec2 q;" +
    "layout(location=1) in vec4 place;" +   // 角度、高度、寬、高
    "layout(location=2) in vec4 uvr;" +     // 圖集位置
    "layout(location=3) in vec4 st;" +      // 進場、亮度、亂數、錯位
    "layout(location=4) in vec3 glow;" +
    "uniform mat4 vp; uniform float R; uniform float spin; uniform float pop; uniform float pass;" +
    "out vec2 uv; out vec2 local; out vec4 state; out vec3 tint; out float depth; flat out vec2 seed;" +
    "void main(){" +
    " float a = place.x + spin;" +
    " float r = R - st.y * pop;" +
    " vec3 c = vec3(sin(a) * r, place.y, -cos(a) * r);" +
    " vec3 ax = vec3(cos(a), 0.0, sin(a));" +
    " float grow = mix(1.0, 1.9, pass);" +
    " vec3 p = c + ax * q.x * place.z * grow + vec3(0.0, q.y * place.w * grow, 0.0);" +
    " if (pass > 0.5) p -= vec3(sin(a), 0.0, -cos(a)) * -0.12;" +
    " gl_Position = vp * vec4(p, 1.0);" +
    " local = q + 0.5; uv = uvr.xy + vec2(local.x, 1.0 - local.y) * uvr.zw;" +
    " state = st; tint = glow; depth = gl_Position.w; seed = vec2(st.z, place.x);" +
    "}";

  var FS = "#version 300 es\nprecision highp float;" +
    "in vec2 uv; in vec2 local; in vec4 state; in vec3 tint; in float depth; flat in vec2 seed;" +
    "uniform sampler2D atlas; uniform vec3 bars[7]; uniform vec2 res; uniform float t; uniform float card; uniform float pass; uniform float dim; uniform vec4 uvclamp;" +
    "out vec4 o;" +
    "float h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }" +
    "void main(){" +
    " float lit = state.y;" +
    " if (pass > 0.5) {" +                                      // 光暈：亮著的那幾格把顏色灑出來
    "  vec2 d = abs(local - 0.5) * 2.0; float g = pow(max(0.0, 1.0 - length(d * vec2(0.9, 1.0))), 2.2);" +
    "  o = vec4(tint * g * lit * 0.85 * state.x * dim, 0.0); return; }" +
    " vec2 sc = gl_FragCoord.xy / res;" +
    " int b = int(clamp(floor(sc.x * 7.0), 0.0, 6.0));" +
    " vec3 bar = bars[b] * (0.80 + 0.20 * sc.y);" +
    " float p = state.x;" +
    " float tear = smoothstep(0.35, 0.60, p) * (1.0 - smoothstep(0.60, 1.0, p)) + state.w;" +
    " float line = floor(local.y * 34.0);" +
    " float shift = (h(vec2(line, floor(t * 24.0) + seed.x * 91.0)) - 0.5) * tear * 0.34;" +
    " vec2 u = uv + vec2(shift * uvclamp.x, 0.0);" +
    " float sp = tear * 0.05 * uvclamp.x;" +
    " vec3 pic = vec3(texture(atlas, u + vec2(sp, 0.0)).r, texture(atlas, u).g, texture(atlas, u - vec2(sp, 0.0)).b);" +
    " float n = h(floor(local * vec2(120.0, 68.0)) + floor(t * 30.0) * 0.37 + seed.x * 7.0);" +
    " vec3 stat = vec3(n * n) * 0.85;" +
    " vec3 c = mix(bar, stat, smoothstep(0.02, 0.18, p));" +
    " c = mix(c, pic, smoothstep(0.36, 0.52, p));" +
    " c += vec3(1.0) * smoothstep(0.10, 0.0, abs(local.y - (1.0 - fract(p * 1.6)))) * step(0.02, p) * step(p, 0.98) * 0.35;" +
    " float px = fwidth(local.y) * 135.0;" +
    " float scan = 1.0 - 0.10 * (0.5 + 0.5 * sin(local.y * 135.0 * 6.28318)) * (1.0 - smoothstep(0.30, 0.55, px));" +
    " c *= mix(1.0, scan, smoothstep(0.5, 1.0, p));" +
    " vec2 e = smoothstep(vec2(0.0), vec2(0.010, 0.018), local) * smoothstep(vec2(0.0), vec2(0.010, 0.018), 1.0 - local);" +
    " float edge = mix(1.0, e.x * e.y, smoothstep(0.0, 0.3, p));" +
    " float sheen = smoothstep(0.0, 1.0, local.y) * 0.05;" +
    " float level = mix(1.0, mix(0.62, 1.15, lit), smoothstep(0.45, 1.0, p));" +
    " float fog = mix(1.0, clamp(1.32 - depth * 0.050, 0.0, 1.0), card);" +
    " c = (c * level + sheen * p) * edge * fog * dim;" +
    " o = vec4(c, 1.0);" +
    "}";

  function mul(a, b) {
    var o = new Float32Array(16);
    for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  }
  function persp(fovy, asp, n, f) {
    var t = 1 / Math.tan(fovy / 2), d = 1 / (n - f);
    return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) * d, -1, 0, 0, 2 * f * n * d, 0]);
  }
  function view(x, y, z, yaw, pitch, roll) {
    var cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
    var ry = new Float32Array([cy, 0, sy, 0, 0, 1, 0, 0, -sy, 0, cy, 0, 0, 0, 0, 1]);
    var rx = new Float32Array([1, 0, 0, 0, 0, cp, sp, 0, 0, -sp, cp, 0, 0, 0, 0, 1]);
    var rz = new Float32Array([cr, sr, 0, 0, -sr, cr, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    var tr = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1]);
    return mul(rz, mul(rx, mul(ry, tr)));
  }
  function ease(x) { return x < 0 ? 0 : x > 1 ? 1 : 1 - Math.pow(1 - x, 4); }
  function smooth(x) { x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * (3 - 2 * x); }
  function lerp(a, b, k) { return a + (b - a) * k; }

  function Wall(canvas, opt) {
    opt = opt || {};
    var gl = null;
    try { gl = canvas.getContext("webgl2", { alpha: false, antialias: true, powerPreference: "high-performance", desynchronized: true }); } catch (e) { gl = null; }
    if (!gl) return null;
    // 要在編譯前就要這個延伸：Chrome 才會把編譯丟到背景，不會一開頁就卡住
    var par = gl.getExtension("KHR_parallel_shader_compile");
    var still = !!opt.still;
    var small = !!opt.small;
    var TW = small ? 192 : 256, TH = small ? 108 : 144;
    var COLS = 10;
    var self = {};
    var prog = null, U = {}, vao = null, instBuf = null, inst = null, tex = null;
    var chans = [], tiles = [], byId = {}, count = 0, atlasRows = 0;
    var W = 0, H = 0, dpr = 1;
    var t0 = 0, last = 0, spin = 0, running = false, raf = 0, ready = false, dead = false;
    var intro = opt.intro === false ? 1 : 0, introAt = 0;
    var px = 0, py = 0, tx = 0, ty = 0;
    var dim = 1, dimTo = 1, mipAt = 0, mipDirty = false;
    var queue = [], loading = 0, want = false;
    var R = 10, GAP = 1.045, ROWS = 8, tileW = 2.05, tileH = tileW * 9 / 16;

    function shader(type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; }

    function build() {
      prog = gl.createProgram();
      gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS));
      gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(prog);
    }
    function linked() {
      if (par && !gl.getProgramParameter(prog, par.COMPLETION_STATUS_KHR)) return false;
      return true;
    }
    function setup() {
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { dead = true; return false; }
      ["vp", "R", "spin", "pop", "pass", "atlas", "bars", "res", "t", "card", "dim", "uvclamp"].forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); });
      vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      var qb = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, qb);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      instBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
      var st = 15 * 4, off = [0, 16, 32, 48], size = [4, 4, 4, 3];
      for (var i = 0; i < 4; i++) {
        gl.enableVertexAttribArray(i + 1);
        gl.vertexAttribPointer(i + 1, size[i], gl.FLOAT, false, st, off[i]);
        gl.vertexAttribDivisor(i + 1, 1);
      }
      tex = gl.createTexture();
      ready = true;
      return true;
    }

    function gcd(a, b) { return b ? gcd(b, a % b) : a; }
    /** 清單 → 牆上的格子：跳著排，同一類、同一家的台不會擠在一起；不夠一整圈就從頭重複（共用同一張圖，不多抓） */
    function layout() {
      var cols = Math.floor((Math.PI * 2 * R) / (tileW * GAP));
      var step = (Math.PI * 2) / cols;
      tiles = [];
      var n = chans.length, hop = Math.max(1, Math.round(n * 0.382));
      while (n > 1 && gcd(hop, n) !== 1) hop++;
      for (var c = 0; c < cols; c++) for (var r = 0; r < ROWS; r++) {
        var k = n ? ((c * ROWS + r) * hop) % n : 0;
        tiles.push({ a: (c - (cols >> 1)) * step, y: (r - (ROWS - 1) / 2) * tileH * GAP * 1.012, k: k, p: 0, at: 0, lit: 0, litTo: 0, rnd: Math.random(), jolt: 0 });
      }
      count = tiles.length;
      inst = new Float32Array(count * 15);
      atlasRows = Math.max(1, Math.ceil(n / COLS));
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, COLS * TW, atlasRows * TH, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      var an = gl.getExtension("EXT_texture_filter_anisotropic");
      if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(an.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    }

    var probe = document.createElement("canvas");
    probe.width = probe.height = 1;
    var pctx = probe.getContext("2d", { willReadFrequently: true });

    function pump() {
      while (loading < 6 && queue.length && !dead) load(queue.shift());
    }
    function load(ch) {
      loading++;
      var im = new Image();
      im.crossOrigin = "anonymous";
      im.referrerPolicy = "no-referrer";
      im.decoding = "async";
      im.onload = function () {
        var done = function (src) {
          loading--;
          if (dead) return;
          upload(ch, src);
          if (src.close) src.close();
          pump();
        };
        if (window.createImageBitmap) {
          createImageBitmap(im, { resizeWidth: TW, resizeHeight: TH, resizeQuality: "medium" }).then(done, function () { done(im); });
        } else done(im);
      };
      im.onerror = function () { loading--; ch.failed = true; pump(); };
      im.src = ch.shot;
    }
    function upload(ch, src) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      try {
        pctx.drawImage(src, 0, 0, 1, 1);
        var d = pctx.getImageData(0, 0, 1, 1).data;
        var m = Math.max(d[0], d[1], d[2], 40);
        ch.glow = [d[0] / m, d[1] / m, d[2] / m];
      } catch (e) { ch.glow = ch.color || [0.6, 0.6, 0.6]; }
      var x = (ch.k % COLS) * TW, y = Math.floor(ch.k / COLS) * TH;
      if (src.width === TW && src.height === TH) gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, gl.RGB, gl.UNSIGNED_BYTE, src);
      else {
        var c = document.createElement("canvas");
        c.width = TW; c.height = TH;
        c.getContext("2d").drawImage(src, 0, 0, TW, TH);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, gl.RGB, gl.UNSIGNED_BYTE, c);
      }
      var again = ch.loaded;
      ch.loaded = true;
      mipDirty = true;
      var now = performance.now();
      for (var i = 0; i < tiles.length; i++) if (tiles[i].k === ch.k) {
        if (again) tiles[i].jolt = 1;
        else tiles[i].at = Math.max(now, introAt + 620 + Math.abs(tiles[i].a + spin) * 420 + tiles[i].rnd * 520);
      }
      if (still) { for (i = 0; i < tiles.length; i++) if (tiles[i].k === ch.k) tiles[i].p = 1; frame(now, true); }
    }

    function size() {
      var w = canvas.clientWidth || innerWidth, hh = canvas.clientHeight || innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, small ? 1.5 : 1.6);
      W = Math.max(2, Math.round(w * dpr)); H = Math.max(2, Math.round(hh * dpr));
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    }

    function frame(now, once) {
      if (dead || !ready) return;
      var dt = Math.min(0.05, (now - last) / 1000 || 0.016);
      last = now;
      size();
      if (intro < 1) intro = Math.min(1, (now - introAt) / 3200);
      var k = still ? 1 : ease((intro - 0.12) / 0.88);
      if (!still) spin -= dt * 0.0105 * (0.25 + 0.75 * k);
      dim += (dimTo - dim) * Math.min(1, dt * 4);
      px += (tx - px) * Math.min(1, dt * 2.4);
      py += (ty - py) * Math.min(1, dt * 2.4);
      if (mipDirty && now - mipAt > 500) {
        mipAt = now; mipDirty = false;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
      var i, tl, o, ch;
      for (i = 0; i < count; i++) {
        tl = tiles[i]; ch = chans[tl.k]; o = i * 15;
        if (tl.at && tl.p < 1 && now >= tl.at) tl.p = Math.min(1, tl.p + dt / 1.15);
        tl.lit += ((ch && ch.on ? 1 : 0) - tl.lit) * Math.min(1, dt * 2.2);
        if (tl.jolt > 0) tl.jolt = Math.max(0, tl.jolt - dt * 1.6);
        inst[o] = tl.a; inst[o + 1] = tl.y; inst[o + 2] = tileW; inst[o + 3] = tileH;
        inst[o + 4] = (tl.k % COLS) / COLS + 0.5 / (COLS * TW);
        inst[o + 5] = Math.floor(tl.k / COLS) / atlasRows + 0.5 / (atlasRows * TH);
        inst[o + 6] = 1 / COLS - 1 / (COLS * TW);
        inst[o + 7] = 1 / atlasRows - 1 / (atlasRows * TH);
        inst[o + 8] = tl.p; inst[o + 9] = tl.lit; inst[o + 10] = tl.rnd; inst[o + 11] = tl.jolt * 0.5;
        var g = (ch && ch.glow) || BARS[0];
        inst[o + 12] = g[0]; inst[o + 13] = g[1]; inst[o + 14] = g[2];
      }
      var asp = W / H;
      // 開場正對著牆（滿版彩條），之後鏡頭往旁邊滑開，牆斜斜地往遠處延伸
      var tall = asp < 1;
      var cx = lerp(0, tall ? 1.2 : 4.4, k) + px * 0.5, cz = lerp(tall ? 0.6 : -3.4, tall ? -1.6 : 0.4, k), cy = lerp(0, tall ? -0.3 : -0.35, k) + py * 0.28;
      var yaw = lerp(0, tall ? 0.16 : 0.46, k) - px * 0.05, pitch = lerp(0, tall ? 0.02 : 0.035, k) - py * 0.03, roll = lerp(0, tall ? -0.02 : -0.045, k);
      var fov = lerp(tall ? 1.05 : 0.86, tall ? 1.02 : 0.90, k);
      var vp = mul(persp(fov, asp, 0.1, 60), view(cx, cy, cz, yaw, pitch, roll));

      gl.viewport(0, 0, W, H);
      gl.clearColor(0.031, 0.031, 0.04, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(prog);
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
      gl.bufferData(gl.ARRAY_BUFFER, inst, gl.DYNAMIC_DRAW);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(U.atlas, 0);
      gl.uniformMatrix4fv(U.vp, false, vp);
      gl.uniform1f(U.R, R);
      gl.uniform1f(U.spin, spin);
      gl.uniform1f(U.pop, 0.55);
      gl.uniform2f(U.res, W, H);
      gl.uniform1f(U.t, (now % 100000) / 1000);
      gl.uniform1f(U.card, k);
      gl.uniform1f(U.dim, dim);
      gl.uniform4f(U.uvclamp, 1 / COLS, 1 / atlasRows, 0, 0);
      gl.uniform3fv(U.bars, new Float32Array([].concat.apply([], BARS)));
      gl.disable(gl.BLEND);
      gl.uniform1f(U.pass, 0);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.uniform1f(U.pass, 1);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
      if (running && !once) raf = requestAnimationFrame(frame);
    }

    function boot() {
      if (dead) return;
      if (!linked()) { setTimeout(boot, 16); return; }
      if (!setup()) { if (opt.onfail) opt.onfail(); return; }
      if (self._pending) { var p = self._pending; self._pending = null; self.channels(p); }
      if (opt.onready) opt.onready();
    }

    self.channels = function (list) {
      if (!ready) { self._pending = list; return; }
      chans = list.map(function (c, i) { return { id: c.id, shot: c.shot, on: !!c.on, k: i, color: c.color, glow: c.color, loaded: false }; });
      byId = {};
      chans.forEach(function (c) { byId[c.id] = c; });
      layout();
      introAt = performance.now();
      last = introAt;
      if (still) intro = 1;
      // 先抓鏡頭正前方看得到的，再抓後面的
      var order = {};
      tiles.forEach(function (tl) { var d = Math.abs(tl.a); if (!(tl.k in order) || d < order[tl.k]) order[tl.k] = d; });
      queue = chans.filter(function (c) { return c.shot; }).sort(function (a, b) { return order[a.k] - order[b.k]; });
      pump();
      if (want) self.play();
    };
    /** 哪幾台現在有人在看 → 那幾格浮出來、亮起來 */
    self.watching = function (ids) {
      var set = {};
      (ids || []).forEach(function (x) { set[x] = 1; });
      chans.forEach(function (c) { c.on = !!set[c.id]; });
      if (still) { tiles.forEach(function (tl) { tl.lit = chans[tl.k] && chans[tl.k].on ? 1 : 0; }); frame(performance.now(), true); }
    };
    /** 換成新一輪的畫面（每 10 分鐘一次）；已經有圖的格子只抖一下就換好 */
    self.refresh = function (list) {
      list.forEach(function (c) { var x = byId[c.id]; if (x && c.shot && x.shot !== c.shot) { x.shot = c.shot; queue.push(x); } });
      pump();
    };
    self.dim = function (v) { dimTo = v; if (still) { dim = v; frame(performance.now(), true); } };
    self.pointer = function (x, y) { tx = x; ty = y; };
    self.play = function () {
      want = true;
      if (!ready || dead || running || !count) return;   // 還沒編譯好或還沒有清單：先記著，好了再開始
      if (still) { frame(performance.now(), true); return; }
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    self.pause = function () { want = false; running = false; cancelAnimationFrame(raf); };
    self.redraw = function () { if (count) frame(performance.now(), true); };
    self.running = function () { return running; };
    self.skip = function () { introAt -= 2600; };
    canvas.addEventListener("webglcontextlost", function (e) { e.preventDefault(); dead = true; running = false; canvas.style.visibility = "hidden"; });

    build();
    boot();
    return self;
  }

  window.WeiWall = Wall;
})();
