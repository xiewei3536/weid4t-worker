/** 登入頁：每打一個字亮一條色帶；送出後色帶起伏，對了就像關掉映像管一樣收起來、換成管理頁 */
(function () {
  "use strict";
  var form = document.getElementById("login"), pw = document.getElementById("pw"), err = document.getElementById("err"), body = document.body;
  var bars = Array.prototype.slice.call(document.querySelectorAll(".t1 i"));
  bars.forEach(function (b, i) { b.style.setProperty("--n", i); });
  function light() { var n = pw.value.length; bars.forEach(function (b, i) { b.classList.toggle("on", n > i || n > 6); }); }
  pw.addEventListener("input", function () { light(); err.textContent = ""; });
  setTimeout(light, 300);   // 瀏覽器自動帶入密碼時沒有 input 事件
  function no(msg) {
    body.classList.remove("busy");
    body.classList.add("shake");
    setTimeout(function () { body.classList.remove("shake"); }, 450);
    err.textContent = msg;
    pw.select();
  }
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (!pw.value || body.classList.contains("busy")) return;
    body.classList.add("busy");
    fetch("/admin/login", { method: "POST", body: new FormData(form), headers: { "X-Requested-With": "fetch" }, credentials: "same-origin" })
      .then(function (r) { return r.json().then(function (j) { j.s = r.status; return j; }); })
      .then(function (j) {
        if (!j.ok) { no(j.error || "登入失敗，請再試一次"); return; }
        body.classList.add("bye");
        try { sessionStorage.removeItem("weitvSeen"); } catch (x) { /* 沒有 sessionStorage 就算了 */ }
        setTimeout(function () { location.replace("/admin" + location.hash); }, 420);
      })
      .catch(function () { no("連線失敗，請再試一次"); });
  });
})();
