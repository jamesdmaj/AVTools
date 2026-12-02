/* AVTOOLS quick share
   Adds a "Share" button to the page header. On phones it opens the native share sheet
   (Messages, WhatsApp, Mail, Teams, AirDrop...). Elsewhere it opens a small panel with
   Copy link, Email, Teams, WhatsApp and Text. Include with <script src="js/share.js" defer></script>. */
(function () {
  "use strict";
  if (window.__avShare) return; window.__avShare = true;

  var css = "" +
    ".av-share{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:10px 16px;border-radius:6px;border:1px solid #3A4150;background:transparent;color:#ECEEF2;font:600 15px 'Inter',system-ui,sans-serif;cursor:pointer}" +
    ".av-share:hover{border-color:#A3AAB8;color:#ECEEF2}" +
    ".av-share svg{flex:none}" +
    "dialog.av-sh{width:min(460px,calc(100% - 24px));max-height:calc(100% - 24px);overflow:auto;padding:0;border:1px solid #2A2F3A;border-radius:14px;background:#171A21;color:#ECEEF2;box-shadow:0 24px 80px rgba(0,0,0,.6);font-family:'Inter',system-ui,sans-serif}" +
    "dialog.av-sh::backdrop{background:rgba(5,6,8,.72)}" +
    ".av-sh-in{display:flex;flex-direction:column;gap:16px;padding:clamp(18px,5vw,26px)}" +
    ".av-sh-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}" +
    ".av-sh-head h2{margin:0;font:700 22px/1.2 'Space Grotesk',sans-serif}" +
    ".av-sh-head p{margin:4px 0 0;font-size:14px;color:#A3AAB8;line-height:1.45;overflow-wrap:anywhere}" +
    ".av-sh-x{flex:0 0 44px;height:44px;border-radius:8px;border:1px solid #3A4150;background:transparent;color:#A3AAB8;font-size:22px;cursor:pointer}" +
    ".av-sh-x:hover{color:#ECEEF2;border-color:#A3AAB8}" +
    ".av-sh-link{display:flex;border:1px solid #3A4150;border-radius:8px;background:#0F1115;min-width:0}" +
    ".av-sh-link input{flex:1;min-width:0;height:48px;border:0;background:transparent;color:#ECEEF2;padding:0 12px;font:15px 'JetBrains Mono',monospace;outline:none}" +
    ".av-sh-link button{flex:none;border:0;border-left:1px solid #3A4150;background:#FF5A47;color:#0F1115;font:700 15px 'Inter',system-ui,sans-serif;padding:0 16px;border-radius:0 7px 7px 0;cursor:pointer;min-width:96px}" +
    ".av-sh-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}" +
    ".av-sh-grid a,.av-sh-grid button{display:flex;align-items:center;justify-content:center;gap:8px;min-height:48px;padding:10px 12px;border-radius:8px;border:1px solid #3A4150;background:transparent;color:#ECEEF2;font:600 15px 'Inter',system-ui,sans-serif;text-decoration:none;cursor:pointer}" +
    ".av-sh-grid a:hover,.av-sh-grid button:hover{border-color:#FF5A47;color:#ECEEF2}" +
    ".av-sh-note{margin:0;font-size:13px;color:#A3AAB8;min-height:18px}" +
    ".av-sh-note.ok{color:#3DDC84}" +
    "@media (max-width:360px){.av-share span{display:none}.av-share{padding:10px 12px}}";
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  var icon = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>';

  function pageTitle() {
    var t = document.title || "AVTOOLS";
    return t.indexOf("AVTOOLS") > -1 ? t : t + " | AVTOOLS";
  }
  function pageUrl() { return location.href.split("#")[0]; }
  function pageText() {
    var d = document.querySelector('meta[name="description"]');
    return d ? d.getAttribute("content") : "Free tools for AV and video production";
  }

  /* ---- Button in the header ---- */
  var btn = document.createElement("button");
  btn.type = "button"; btn.className = "av-share";
  btn.setAttribute("aria-label", "Share this page");
  btn.innerHTML = icon + "<span>Share</span>";
  var nav = document.querySelector("header nav") || document.querySelector("nav");
  if (nav) {
    var primary = nav.querySelector(".btn, [data-primary]");
    nav.insertBefore(btn, primary || null);
  }

  /* ---- Fallback panel ---- */
  var dlg = null, note, linkIn;
  function build() {
    dlg = document.createElement("dialog");
    dlg.className = "av-sh"; dlg.setAttribute("aria-labelledby", "avShH");
    dlg.innerHTML =
      '<div class="av-sh-in">' +
      '<div class="av-sh-head"><div><h2 id="avShH">Share this page</h2><p id="avShT"></p></div>' +
      '<button type="button" class="av-sh-x" aria-label="Close">×</button></div>' +
      '<div class="av-sh-link"><input id="avShL" type="text" readonly aria-label="Page link"><button type="button" id="avShC">Copy</button></div>' +
      '<div class="av-sh-grid">' +
      '<a id="avShMail" href="#">Email</a>' +
      '<a id="avShTeams" href="#" target="_blank" rel="noopener">Teams</a>' +
      '<a id="avShWa" href="#" target="_blank" rel="noopener">WhatsApp</a>' +
      '<a id="avShSms" href="#">Text message</a>' +
      '</div>' +
      '<p class="av-sh-note" id="avShN" role="status" aria-live="polite"></p>' +
      '</div>';
    document.body.appendChild(dlg);
    note = dlg.querySelector("#avShN"); linkIn = dlg.querySelector("#avShL");
    dlg.querySelector(".av-sh-x").addEventListener("click", close);
    dlg.addEventListener("click", function (e) { if (e.target === dlg) close(); });
    dlg.querySelector("#avShC").addEventListener("click", copy);
    linkIn.addEventListener("focus", function () { linkIn.select(); });
  }
  function setNote(t, ok) { note.textContent = t; note.className = "av-sh-note" + (ok ? " ok" : ""); }
  function copy() {
    var v = linkIn.value;
    function fallback() {
      linkIn.focus(); linkIn.select();
      var ok = false; try { ok = document.execCommand("copy"); } catch (e) {}
      setNote(ok ? "Link copied" : "Press Ctrl+C or Cmd+C to copy", ok);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(v).then(function () { setNote("Link copied", true); }, fallback);
    } else fallback();
  }
  function openPanel() {
    if (!dlg) build();
    var url = pageUrl(), title = pageTitle(), u = encodeURIComponent(url);
    var body = encodeURIComponent(pageText() + "\n\n" + url);
    dlg.querySelector("#avShT").textContent = title;
    linkIn.value = url;
    dlg.querySelector("#avShMail").href = "mailto:?subject=" + encodeURIComponent(title) + "&body=" + body;
    dlg.querySelector("#avShTeams").href = "https://teams.microsoft.com/share?href=" + u + "&msgText=" + encodeURIComponent(title) + "&preview=true";
    dlg.querySelector("#avShWa").href = "https://wa.me/?text=" + encodeURIComponent(title + " " + url);
    // iOS uses "&body", Android "?body"; "?&body" works on both
    dlg.querySelector("#avShSms").href = "sms:?&body=" + encodeURIComponent(title + " " + url);
    setNote("");
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", "");
  }
  function close() { if (dlg.close) dlg.close(); else dlg.removeAttribute("open"); btn.focus(); }

  /* Phones and tablets get the system share sheet first; desktops get the panel,
     which has Teams and copy-link that a desktop share sheet often lacks. */
  var touch = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  btn.addEventListener("click", function () {
    if (touch && navigator.share) {
      navigator.share({ title: pageTitle(), text: pageText(), url: pageUrl() }).catch(function (e) {
        if (e && e.name !== "AbortError") openPanel();
      });
    } else openPanel();
  });
})();
