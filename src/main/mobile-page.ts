/** Page iPhone de JARVIS. Tout le contenu recu est insere via textContent (aucun HTML injecte). */
export const MOBILE_PAGE = String.raw`<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="JARVIS">
<meta name="theme-color" content="#03070c">
<meta name="referrer" content="no-referrer">
<title>JARVIS</title>
<style>
:root{--bg:#03070c;--cyan:#35e8ff;--cyan-dim:rgba(53,232,255,.35);--faint:rgba(53,232,255,.1);--text:#d8f4ff;--muted:rgba(216,244,255,.55);--gold:#ffc75a;--red:#ff5a6a}
*{box-sizing:border-box;margin:0;padding:0}
html,body{height:100%;background:var(--bg);color:var(--text);font-family:-apple-system,"SF Pro Text",system-ui,sans-serif;-webkit-text-size-adjust:100%}
body{display:flex;flex-direction:column;height:100dvh;padding-top:env(safe-area-inset-top);background:radial-gradient(ellipse at 50% 0%,rgba(53,232,255,.08),transparent 60%),var(--bg)}
header{display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid var(--faint)}
.core{width:34px;height:34px;border-radius:50%;border:2px solid var(--cyan);box-shadow:0 0 14px var(--cyan-dim),inset 0 0 10px var(--cyan-dim);position:relative;flex:none}
.core::after{content:"";position:absolute;inset:8px;border-radius:50%;background:var(--cyan);opacity:.85;box-shadow:0 0 12px var(--cyan)}
body[data-status=thinking] .core{animation:spin 1.2s linear infinite;border-style:dashed}
body[data-online=false] .core{border-color:var(--gold);box-shadow:none}
body[data-online=false] .core::after{background:var(--gold)}
@keyframes spin{to{transform:rotate(360deg)}}
.grow{flex:1;min-width:0}
.brand{font-weight:600;letter-spacing:.28em;font-size:15px;color:var(--cyan)}
.sub{font-size:11px;color:var(--muted);letter-spacing:.05em;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.toggle{background:none;border:1px solid var(--cyan-dim);color:var(--cyan);border-radius:16px;padding:6px 10px;font-size:11px;letter-spacing:.08em}
.toggle[aria-pressed=false]{color:var(--muted);border-color:var(--faint)}
#offline{display:none;text-align:center;font-size:12px;color:var(--gold);padding:6px}
body[data-online=false] #offline{display:block}
#log{flex:1;overflow-y:auto;padding:14px 16px 8px;display:flex;flex-direction:column;gap:10px;-webkit-overflow-scrolling:touch}
.msg{max-width:86%;padding:10px 13px;border-radius:14px;font-size:15px;line-height:1.4;white-space:pre-wrap;overflow-wrap:anywhere}
.msg.user{align-self:flex-end;background:rgba(53,232,255,.14);border:1px solid var(--cyan-dim)}
.msg.jarvis{align-self:flex-start;background:rgba(255,255,255,.04);border:1px solid var(--faint)}
.msg.alert{align-self:center;max-width:94%;color:var(--gold);border:1px solid rgba(255,199,90,.4);background:rgba(255,199,90,.06);font-size:13px}
.msg.error{color:var(--red);border-color:rgba(255,90,106,.4);background:rgba(255,90,106,.06)}
.panel{align-self:stretch;border:1px solid var(--cyan-dim);border-radius:12px;padding:12px 14px;background:rgba(53,232,255,.04)}
.panel h3{font-size:12px;letter-spacing:.16em;color:var(--cyan)}
.panel .ps{font-size:11px;color:var(--muted);margin:2px 0 8px}
.panel p{font-size:14px;margin:6px 0;white-space:pre-wrap}
.panel .dim{color:var(--muted)}
.panel h4{font-size:11px;letter-spacing:.12em;color:var(--cyan);margin:10px 0 4px}
.kv{display:flex;justify-content:space-between;gap:10px;font-size:13px;padding:4px 0;border-bottom:1px solid var(--faint)}
.kv span:first-child{color:var(--muted);font-size:11px;letter-spacing:.06em;flex:none}
.kv span:last-child{text-align:right;overflow-wrap:anywhere}
.panel ul,.panel ol{padding-left:18px;font-size:14px}
.panel li{margin:3px 0}
.tw{overflow-x:auto}
.panel table{width:100%;border-collapse:collapse;font-size:12px;margin:6px 0}
.panel th{text-align:left;color:var(--cyan);font-weight:500;font-size:10px;letter-spacing:.08em;padding:3px 4px;border-bottom:1px solid var(--cyan-dim)}
.panel td{padding:4px;border-bottom:1px solid var(--faint)}
.stats{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0}
.stat{flex:1 1 90px;border:1px solid var(--faint);border-radius:8px;padding:6px 8px}
.stat b{display:block;font-size:17px;font-weight:600}
.stat.accent b{color:var(--cyan)}
.stat small{font-size:10px;color:var(--muted);letter-spacing:.06em;text-transform:uppercase}
.meter{margin:6px 0;font-size:12px}
.bar{height:6px;background:var(--faint);border-radius:3px;overflow:hidden;margin-top:3px}
.bar i{display:block;height:100%;background:var(--cyan)}
pre{font-family:ui-monospace,Menlo,monospace;font-size:11px;white-space:pre-wrap;overflow-wrap:anywhere;background:rgba(0,0,0,.35);padding:8px;border-radius:6px;margin:6px 0}
blockquote{border-left:2px solid var(--cyan);padding-left:10px;margin:6px 0;font-size:14px;white-space:pre-wrap}
hr{border:none;border-top:1px solid var(--faint);margin:8px 0}
#chips{display:flex;gap:8px;overflow-x:auto;padding:8px 16px;scrollbar-width:none}
#chips::-webkit-scrollbar{display:none}
.chip{flex:none;background:rgba(53,232,255,.06);border:1px solid var(--cyan-dim);color:var(--text);border-radius:16px;padding:8px 13px;font-size:13px}
.chip.stop{border-color:rgba(255,90,106,.5);color:var(--red)}
form{display:flex;gap:8px;padding:8px 12px calc(10px + env(safe-area-inset-bottom));border-top:1px solid var(--faint)}
input{flex:1;min-width:0;background:rgba(255,255,255,.05);border:1px solid var(--cyan-dim);border-radius:22px;color:var(--text);font-size:16px;padding:11px 15px;outline:none}
input:focus{border-color:var(--cyan)}
.round{flex:none;width:44px;height:44px;border-radius:50%;border:1px solid var(--cyan);background:rgba(53,232,255,.12);color:var(--cyan);font-size:18px}
.round[hidden]{display:none}
#interp{position:fixed;inset:0;z-index:11;background:var(--bg);display:flex;flex-direction:column;padding:calc(12px + env(safe-area-inset-top)) 16px calc(10px + env(safe-area-inset-bottom));gap:12px}
#interp[hidden]{display:none}
.ihead{display:flex;gap:8px;align-items:center}
#ilang{flex:1;background:rgba(255,255,255,.05);color:var(--text);border:1px solid var(--cyan-dim);border-radius:12px;padding:9px;font-size:16px}
#idir{font-size:12px;letter-spacing:.1em;color:var(--cyan);text-transform:uppercase}
#iout{flex:1;font-size:26px;line-height:1.3;overflow-y:auto;color:var(--text)}
#iform{display:flex;gap:8px;padding:0;border:none}
#fixview{position:fixed;inset:0;z-index:10;background:#000;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)}
#fixview[hidden]{display:none}
#fiximg{max-width:100%;max-height:90%;object-fit:contain}
#fixinfo{margin-top:10px;font-size:12px;color:var(--muted)}
.round.on{background:var(--cyan);color:var(--bg)}
/* ---------- habillage holographique (decor seul, aucune logique) */
header,#offline,#log,#chips,#form{position:relative;z-index:1}
html,body{overflow-x:hidden}
header{overflow:hidden}
.bg-hud{position:fixed;inset:0;z-index:0;pointer-events:none;overflow:hidden}
.bg-hud .ring{position:absolute;left:50%;top:42%;width:150vw;height:150vw;max-width:760px;max-height:760px;transform:translate(-50%,-50%);will-change:transform}
.bg-hud svg{width:100%;height:100%;fill:none;stroke:var(--cyan);overflow:visible}
.bg-hud .r1{opacity:.16;animation:hud-spin 90s linear infinite}
.bg-hud .r2{opacity:.12;animation:hud-spin-r 60s linear infinite}
.bg-hud .r3{opacity:.2;animation:hud-spin 34s linear infinite}
.bg-hud .r3 svg{stroke:var(--gold)}
.bg-hud .sweep{position:absolute;left:50%;top:42%;width:110vw;height:110vw;max-width:560px;max-height:560px;transform:translate(-50%,-50%);will-change:transform;animation:hud-spin 8s linear infinite;opacity:.35}
body[data-status=thinking] .bg-hud .r1,body[data-status=thinking] .bg-hud .r3{animation-duration:12s}
body[data-status=thinking] .bg-hud .sweep{animation-duration:3s;opacity:.55}
body[data-status=thinking] .bg-hud .r3 svg{stroke:var(--cyan)}
.bg-hud .dust i{position:absolute;bottom:-6px;width:2px;height:2px;border-radius:50%;background:var(--cyan);opacity:0;animation:hud-float linear infinite}
@keyframes hud-spin{from{transform:translate(-50%,-50%) rotate(0)}to{transform:translate(-50%,-50%) rotate(360deg)}}
@keyframes hud-spin-r{from{transform:translate(-50%,-50%) rotate(0)}to{transform:translate(-50%,-50%) rotate(-360deg)}}
@keyframes hud-float{0%{transform:translateY(0);opacity:0}15%{opacity:.6}100%{transform:translateY(-100vh);opacity:0}}
.core i{position:absolute;inset:-7px;border-radius:50%;border:1px solid var(--cyan-dim);border-top-color:var(--cyan);animation:spin 3s linear infinite}
.core i+i{inset:-12px;border:1px dashed rgba(53,232,255,.25);border-right-color:var(--gold);animation-duration:7s;animation-direction:reverse}
body[data-status=thinking] .core i{animation-duration:.9s}
header::after{content:"";position:absolute;left:0;bottom:-1px;width:30%;height:1px;background:linear-gradient(to right,transparent,var(--cyan),transparent);animation:hud-scan 6s ease-in-out infinite}
@keyframes hud-scan{0%{transform:translateX(-100%)}50%{transform:translateX(330%)}100%{transform:translateX(-100%)}}
.msg,.panel{animation:hud-in .4s cubic-bezier(.2,.8,.2,1) both}
.msg.user{animation-name:hud-in-r}
@keyframes hud-in{from{opacity:0;transform:translateX(-12px)}to{opacity:1;transform:none}}
@keyframes hud-in-r{from{opacity:0;transform:translateX(12px)}to{opacity:1;transform:none}}
.chip{animation:hud-chip .5s ease both}
@keyframes hud-chip{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
.m-boot{position:fixed;inset:0;z-index:20;display:grid;place-items:center;pointer-events:none;background:var(--bg);animation:mboot-out 2.6s ease forwards}
.m-boot svg{width:62vw;max-width:300px;fill:none;stroke:var(--cyan)}
.m-boot circle{stroke-dasharray:1;stroke-dashoffset:1;animation:mboot-draw 1.1s cubic-bezier(.6,0,.2,1) forwards}
.m-boot circle+circle{stroke:var(--gold);animation-delay:.2s}
.m-boot circle+circle+circle{stroke:var(--cyan);stroke-dasharray:.02 .012;animation-delay:.4s}
.m-boot span{position:absolute;top:64%;font-size:12px;letter-spacing:.32em;color:var(--cyan);opacity:0;animation:mboot-text .5s ease .8s forwards}
@keyframes mboot-draw{to{stroke-dashoffset:0}}
@keyframes mboot-text{to{opacity:1}}
@keyframes mboot-out{0%,75%{opacity:1}100%{opacity:0;visibility:hidden}}
@media (prefers-reduced-motion:reduce){.bg-hud *,.core i,header::after,.msg,.panel,.chip{animation:none!important}.m-boot{display:none}}
/* ---------- atelier : photo jointe et cartes de creation */
#attach{font-size:22px;line-height:1;background:rgba(255,199,90,.08);border-color:var(--gold);color:var(--gold)}
#attachbar{position:relative;z-index:1;display:flex;align-items:center;gap:10px;margin:0 12px 6px;padding:6px 8px;border:1px solid rgba(255,199,90,.45);border-radius:12px;background:rgba(255,199,90,.06);font-size:12px;color:var(--gold);animation:hud-in .3s both}
#attachbar[hidden]{display:none}
#attachbar img{width:40px;height:40px;object-fit:cover;border-radius:8px;flex:none}
#attachbar span{flex:1}
#attachbar button{background:none;border:none;color:var(--gold);font-size:18px;padding:4px 8px}
.forge{align-self:stretch;border:1px solid var(--cyan-dim);border-radius:14px;overflow:hidden;background:rgba(53,232,255,.04);animation:hud-in .4s cubic-bezier(.2,.8,.2,1) both;flex:none}
.fz-view{position:relative;aspect-ratio:1/1;background:#02060a;overflow:hidden}
.fz-src{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:.5;filter:saturate(.3)}
.fz-grid{position:absolute;inset:-40px;background-image:linear-gradient(rgba(53,232,255,.13) 1px,transparent 1px),linear-gradient(90deg,rgba(53,232,255,.13) 1px,transparent 1px);background-size:20px 20px;will-change:transform;animation:fz-drift 4s linear infinite}
.fz-scan{position:absolute;left:0;right:0;top:0;height:28%;background:linear-gradient(to bottom,transparent,rgba(53,232,255,.28) 80%,#8ff4ff 100%);box-shadow:0 2px 14px #35e8ff;will-change:transform;animation:fz-scan 2.4s ease-in-out infinite alternate}
.fz-ring{position:absolute;left:50%;top:50%;width:52%;aspect-ratio:1;transform:translate(-50%,-50%)}
.fz-ring svg{position:absolute;inset:0;width:100%;height:100%;fill:none;overflow:visible}
.fz-ring .spin{animation:fz-rot 6s linear infinite}
.fz-ring .spin2{animation:fz-rot 11s linear infinite reverse}
.forge[data-state=running] .fz-ring .spin{animation-duration:2.2s}
.fz-pct{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);font:600 30px ui-monospace,Menlo,monospace;color:var(--cyan);text-shadow:0 0 14px var(--cyan)}
.fz-out{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000;opacity:0}
.fz-cover{position:absolute;inset:0;background:#02060a;border-top:2px solid #b8faff;box-shadow:0 -6px 24px #35e8ff;transform:translateY(100%);pointer-events:none}
.fz-flash{position:absolute;inset:0;background:radial-gradient(circle,rgba(160,250,255,.9),rgba(53,232,255,0) 70%);opacity:0;pointer-events:none}
.forge[data-state=done] .fz-out{opacity:1}
.forge[data-state=done] .fz-src,.forge[data-state=done] .fz-grid,.forge[data-state=done] .fz-scan,.forge[data-state=done] .fz-ring,.forge[data-state=done] .fz-pct,.forge[data-state=error] .fz-scan,.forge[data-state=error] .fz-ring{display:none}
.forge.reveal .fz-cover{animation:fz-uncover 1.5s cubic-bezier(.6,0,.3,1) forwards}
.forge.reveal .fz-flash{animation:fz-flash 1.1s ease-out .25s}
.forge[data-state=error] .fz-pct{font-size:15px;color:var(--red);text-shadow:none;text-align:center;width:80%}
.fz-meta{padding:10px 12px 4px}
.fz-meta b{display:block;font-size:11px;letter-spacing:.18em;color:var(--cyan)}
.fz-label{display:block;font-size:14px;margin-top:4px}
.fz-stage{display:block;font:11px ui-monospace,Menlo,monospace;letter-spacing:.08em;color:var(--gold);margin-top:5px}
.forge[data-state=done] .fz-stage{color:var(--cyan)}
.forge[data-state=error] .fz-stage{color:var(--red)}
.fz-bar{height:3px;margin:8px 12px 0;background:var(--faint);border-radius:2px;overflow:hidden}
.fz-bar i{display:block;height:100%;width:100%;background:linear-gradient(90deg,var(--cyan),#b8faff);transform-origin:left;transform:scaleX(0);transition:transform .8s ease}
.forge[data-state=done] .fz-bar{display:none}
.fz-actions{display:flex;gap:8px;padding:10px 12px 12px}
.fz-actions[hidden]{display:none}
.fz-actions a,.fz-actions button{flex:1;text-align:center;text-decoration:none;background:rgba(53,232,255,.08);border:1px solid var(--cyan-dim);color:var(--cyan);border-radius:16px;padding:9px 6px;font-size:13px;letter-spacing:.04em}
@keyframes fz-drift{to{transform:translate(20px,20px)}}
@keyframes fz-scan{from{transform:translateY(-100%)}to{transform:translateY(357%)}}
@keyframes fz-rot{to{transform:rotate(360deg)}}
@keyframes fz-uncover{from{transform:translateY(0)}to{transform:translateY(102%)}}
@keyframes fz-flash{0%{opacity:0}25%{opacity:.85}100%{opacity:0}}
@media (prefers-reduced-motion:reduce){.forge *{animation:none!important}}
</style>
</head>
<body data-status="idle" data-online="true">
<div class="bg-hud" aria-hidden="true">
  <div class="ring r1"><svg viewBox="0 0 200 200"><circle cx="100" cy="100" r="96" stroke-dasharray="1 4"/><circle cx="100" cy="100" r="90" stroke-width=".4"/><path d="M100 2v8M100 190v8M2 100h8M190 100h8" stroke-width="1.2"/></svg></div>
  <div class="ring r2"><svg viewBox="0 0 200 200"><circle cx="100" cy="100" r="78" stroke-dasharray="18 6" stroke-width=".8"/></svg></div>
  <div class="ring r3"><svg viewBox="0 0 200 200"><path d="M100 36a64 64 0 0 1 50 24" stroke-width="2"/><path d="M150 140a64 64 0 0 1-50 24" stroke-width="2"/><path d="M36 100a64 64 0 0 1 8-31" stroke-width="2"/></svg></div>
  <div class="sweep"><svg viewBox="0 0 100 100"><defs><linearGradient id="mg" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#35e8ff" stop-opacity="0"/><stop offset="1" stop-color="#35e8ff" stop-opacity=".35"/></linearGradient></defs><path d="M50 8A42 42 0 0 1 86.4 29L67.3 40A20 20 0 0 0 50 30Z" fill="url(#mg)" stroke="none"/></svg></div>
  <div class="dust"><i style="left:12%;animation-duration:19s;animation-delay:-3s"></i><i style="left:34%;animation-duration:24s;animation-delay:-11s"></i><i style="left:57%;animation-duration:21s;animation-delay:-7s"></i><i style="left:78%;animation-duration:27s;animation-delay:-15s"></i><i style="left:91%;animation-duration:18s;animation-delay:-1s"></i></div>
</div>
<div class="m-boot" aria-hidden="true"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" pathLength="1" stroke-width=".8"/><circle cx="50" cy="50" r="34" pathLength="1" stroke-width="1.6"/><circle cx="50" cy="50" r="24" pathLength="1" stroke-width="2"/></svg><span>J.A.R.V.I.S. EN LIGNE</span></div>
<header>
  <div class="core"><i></i><i></i></div>
  <div class="grow"><div class="brand">J.A.R.V.I.S.</div><div class="sub" id="sub">Connexion...</div></div>
  <button class="toggle" id="voice" type="button" aria-pressed="false">VOIX OFF</button>
</header>
<div id="offline">Liaison perdue, reconnexion en cours...</div>
<div id="log"></div>
<div id="chips"></div>
<input type="file" id="letterpick" accept="image/*" capture="environment" hidden>
<input type="file" id="forgepick" accept="image/*" hidden>
<div id="attachbar" hidden><img id="attimg" alt=""><span>Photo jointe : dites ce qu'il faut en faire</span><button type="button" id="attx" aria-label="Retirer la photo">&#10005;</button></div>
<div id="interp" hidden>
  <div class="ihead"><select id="ilang"></select><button type="button" id="iswap" class="toggle">⇄</button><button type="button" id="iclose" class="toggle">FERMER</button></div>
  <div id="idir"></div>
  <div id="iout">Dictez ou tapez une phrase : je la traduis et la prononce.</div>
  <button type="button" id="ireplay" class="toggle">REECOUTER</button>
  <form id="iform"><input id="itext" placeholder="Votre phrase" autocomplete="off" enterkeyhint="send"><button type="submit" class="round" aria-label="Traduire">&#10148;</button></form>
</div>
<div id="fixview" hidden><img id="fiximg" alt="Ecran du PC fixe"><div id="fixinfo">Liaison avec le PC fixe...</div></div>
<form id="form">
  <button type="button" class="round" id="attach" aria-label="Joindre une photo pour l'atelier">+</button>
  <input id="input" placeholder="Votre ordre, monsieur ?" autocomplete="off" autocorrect="on" enterkeyhint="send">
  <button type="button" class="round" id="mic" hidden aria-label="Micro">&#9673;</button>
  <button type="submit" class="round" aria-label="Envoyer">&#10148;</button>
</form>
<script>
(function () {
  var key = new URLSearchParams(location.search).get("k") || ""
  var q = "?k=" + encodeURIComponent(key)
  var $ = function (id) { return document.getElementById(id) }
  var log = $("log"), input = $("input"), sub = $("sub"), vbtn = $("voice")
  var live = {}
  var model = "", status = "idle"
  var LABELS = { idle: "En ligne", thinking: "Analyse en cours", speaking: "En ligne", listening: "En ligne", boot: "Demarrage", error: "Erreur" }

  function el(tag, cls, text) {
    var n = document.createElement(tag)
    if (cls) n.className = cls
    if (text != null) n.textContent = String(text)
    return n
  }
  function nearBottom() { return log.scrollHeight - log.scrollTop - log.clientHeight < 140 }
  function add(node, force) {
    var stick = force || nearBottom()
    log.appendChild(node)
    while (log.children.length > 150) log.removeChild(log.firstChild)
    if (stick) requestAnimationFrame(function () { log.scrollTop = log.scrollHeight })
  }
  function line(kind, text) { var n = el("div", "msg " + kind, text); add(n, kind === "user"); return n }
  function paintSub() { sub.textContent = (LABELS[status] || status) + (model ? " · " + model : "") }

  function panel(p) {
    var box = el("div", "panel")
    box.appendChild(el("h3", "", p.title || ""))
    if (p.subtitle) box.appendChild(el("div", "ps", p.subtitle))
    ;(p.blocks || []).forEach(function (b) {
      if (b.type === "text") box.appendChild(el("p", b.dim ? "dim" : "", b.text))
      else if (b.type === "heading") box.appendChild(el("h4", "", b.text))
      else if (b.type === "fields") (b.items || []).forEach(function (f) {
        var r = el("div", "kv"); r.appendChild(el("span", "", f.key)); r.appendChild(el("span", "", f.value)); box.appendChild(r)
      })
      else if (b.type === "list") {
        var l = el(b.ordered ? "ol" : "ul"); (b.items || []).forEach(function (i) { l.appendChild(el("li", "", i)) }); box.appendChild(l)
      }
      else if (b.type === "table") {
        var w = el("div", "tw"), t = el("table"), h = el("tr")
        ;(b.head || []).forEach(function (c) { h.appendChild(el("th", "", c)) }); t.appendChild(h)
        ;(b.rows || []).forEach(function (row) { var r = el("tr"); row.forEach(function (c) { r.appendChild(el("td", "", c)) }); t.appendChild(r) })
        w.appendChild(t); box.appendChild(w)
      }
      else if (b.type === "meter") {
        var m = el("div", "meter", b.label + " : " + b.value + (b.unit || "")), bar = el("div", "bar"), i = el("i")
        i.style.width = Math.max(0, Math.min(100, Number(b.value) || 0)) + "%"; bar.appendChild(i); m.appendChild(bar); box.appendChild(m)
      }
      else if (b.type === "code") box.appendChild(el("pre", "", b.text))
      else if (b.type === "quote") box.appendChild(el("blockquote", "", b.text + (b.author ? "\n" + b.author : "")))
      else if (b.type === "divider") box.appendChild(el("hr"))
      else if (b.type === "stats") {
        var s = el("div", "stats")
        ;(b.items || []).forEach(function (it) { var c = el("div", "stat" + (it.accent ? " accent" : "")); c.appendChild(el("b", "", it.value)); c.appendChild(el("small", "", it.label)); s.appendChild(c) })
        box.appendChild(s)
      }
    })
    add(box)
  }

  function globe(p) {
    var items = []
    if (p.timezone) {
      try { items.push({ label: "heure locale", value: new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: p.timezone }).format(new Date()), accent: true }) } catch (e) {}
    }
    if (p.temp != null) items.push({ label: "temperature", value: p.temp + " C" })
    if (p.condition) items.push({ label: "ciel", value: p.condition })
    panel({ title: String(p.name || "").toUpperCase(), subtitle: [p.region, p.country].filter(Boolean).join(", "), blocks: [{ type: "stats", items: items }] })
  }

  // ---------- voix : audio de JARVIS via Web Audio (deverrouille au premier toucher)
  // La voix est activee par defaut (sauf choix contraire de l'utilisateur).
  // Lecture via un element <audio> : contrairement a Web Audio, il n'est pas
  // coupe par le commutateur silencieux de l'iPhone.
  var voiceOn = true
  try { voiceOn = localStorage.getItem("jv-voice") !== "0" } catch (e) {}
  var ctx = null, chain = Promise.resolve()
  var player = new Audio()
  player.setAttribute("playsinline", "")
  var SILENCE = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA="
  var primed = false
  function paintVoice() { vbtn.setAttribute("aria-pressed", String(voiceOn)); vbtn.textContent = voiceOn ? "VOIX ON" : "VOIX OFF" }
  function unlock() {
    try {
      if (!primed) {
        player.src = SILENCE
        var pr = player.play()
        if (pr && pr.then) pr.then(function () { primed = true }).catch(function () {})
        else primed = true
      }
      var AC = window.AudioContext || window.webkitAudioContext
      if (AC) {
        ctx = ctx || new AC()
        if (ctx.state === "suspended") ctx.resume()
      }
    } catch (e) {}
  }
  function speak(text) {
    if (!voiceOn || !text) return
    chain = chain.then(function () {
      return post("/tts", { text: text }).then(function (r) {
        if (!r.ok || r.status === 204) return
        return r.blob().then(function (blob) {
          return new Promise(function (done) {
            var url = URL.createObjectURL(blob)
            var finish = function () { try { URL.revokeObjectURL(url) } catch (e) {} done() }
            player.onended = finish
            player.onerror = finish
            player.src = url
            var p = player.play()
            if (p && p.catch) p.catch(finish)
          })
        })
      }).catch(function () {})
    })
  }
  vbtn.addEventListener("click", function () {
    voiceOn = !voiceOn
    try { localStorage.setItem("jv-voice", voiceOn ? "1" : "0") } catch (e) {}
    unlock(); paintVoice()
  })
  document.addEventListener("touchend", unlock, { passive: true })
  paintVoice()

  // ---------- envoi
  function post(path, body) {
    return fetch(path + q, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) })
  }
  function send(text) {
    text = String(text || "").trim()
    if (!text) return
    unlock()
    post("/send", { text: text }).catch(function () { line("alert error", "Ordre non transmis : liaison indisponible.") })
  }
  $("form").addEventListener("submit", function (e) {
    e.preventDefault()
    if (photo) { createWithPhoto(input.value); input.value = ""; return }
    send(input.value); input.value = ""
  })

  // ---------- atelier : photo jointe (reduite a 1600 px) envoyee avec la consigne
  var photo = null
  function clearPhoto() { photo = null; $("attachbar").hidden = true; try { URL.revokeObjectURL($("attimg").src) } catch (e) {} }
  $("attach").addEventListener("click", function () { $("forgepick").click() })
  $("attx").addEventListener("click", clearPhoto)
  $("forgepick").addEventListener("change", function () {
    var file = this.files && this.files[0]
    this.value = ""
    if (!file) return
    var img = new Image()
    img.onload = function () {
      var scale = Math.min(1, 1600 / Math.max(img.width, img.height))
      var c = document.createElement("canvas")
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale)
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height)
      c.toBlob(function (blob) {
        photo = blob
        $("attimg").src = img.src
        $("attachbar").hidden = false
        input.focus()
      }, "image/jpeg", 0.9)
    }
    img.onerror = function () { line("alert error", "Photo illisible.") }
    img.src = URL.createObjectURL(file)
  })
  function createWithPhoto(text) {
    var blob = photo
    clearPhoto()
    unlock()
    fetch("/create" + q + "&text=" + encodeURIComponent(String(text || "").trim()), { method: "POST", headers: { "content-type": "image/jpeg" }, body: blob })
      .then(function (r) { if (!r.ok) line("alert error", "Photo refusee par JARVIS.") })
      .catch(function () { line("alert error", "Envoi impossible : liaison indisponible.") })
  }

  // ---------- atelier : cartes de creation animees
  var forges = {}
  var MODES = { image: "CREATION", visage: "TRANSFORMATION", retouche: "RETOUCHE", video: "VIDEO" }
  var RING = '<svg viewBox="0 0 100 100"><g class="spin" style="transform-origin:50px 50px"><circle cx="50" cy="50" r="48" stroke="#35e8ff" stroke-width=".8" stroke-dasharray="2 5" opacity=".7"/><path d="M50 2a48 48 0 0 1 41.6 24" stroke="#ffc75a" stroke-width="2.2"/></g><g class="spin2" style="transform-origin:50px 50px"><circle cx="50" cy="50" r="40" stroke="#35e8ff" stroke-width="1.6" stroke-dasharray="30 12" opacity=".55"/></g><circle cx="50" cy="50" r="33" stroke="#35e8ff" stroke-width=".5" opacity=".4"/></svg>'
  function forgeCard(job, replay) {
    var f = forges[job.id]
    if (!f) {
      f = { root: el("div", "forge") }
      var view = el("div", "fz-view")
      if (job.hasSource) { var s = el("img", "fz-src"); s.alt = ""; s.src = "/creation" + q + "&src=1&id=" + encodeURIComponent(job.id); view.appendChild(s) }
      else view.appendChild(el("div", "fz-grid"))
      view.appendChild(el("div", "fz-scan"))
      var ring = el("div", "fz-ring"); ring.innerHTML = RING; view.appendChild(ring)
      f.pct = el("div", "fz-pct", "0 %"); view.appendChild(f.pct)
      f.view = view
      var meta = el("div", "fz-meta")
      f.title = el("b", "", "ATELIER · " + (MODES[job.mode] || "CREATION")); meta.appendChild(f.title)
      meta.appendChild(el("span", "fz-label", job.label))
      f.stage = el("span", "fz-stage", ""); meta.appendChild(f.stage)
      var bar = el("div", "fz-bar"); f.bar = el("i"); bar.appendChild(f.bar)
      f.actions = el("div", "fz-actions"); f.actions.hidden = true
      f.root.appendChild(view); f.root.appendChild(meta); f.root.appendChild(bar); f.root.appendChild(f.actions)
      forges[job.id] = f
      add(f.root, !replay)
    }
    f.root.dataset.state = job.status
    f.title.textContent = "ATELIER · " + (MODES[job.mode] || "CREATION")
    var p = Math.round((job.progress || 0) * 100)
    f.bar.style.transform = "scaleX(" + (job.progress || 0) + ")"
    if (job.status === "queued") { f.pct.textContent = "..."; f.stage.textContent = job.ahead ? "EN FILE D'ATTENTE · " + job.ahead + " travail(s) avant" : "EN FILE D'ATTENTE" }
    else if (job.status === "running") { f.pct.textContent = p + " %"; f.stage.textContent = (job.stage || "TRAITEMENT") + " · " + p + " %" }
    else if (job.status === "error") { f.pct.textContent = "Echec"; f.stage.textContent = "ECHEC · " + (job.error || "") }
    else if (job.status === "done" && !f.out) {
      var r = job.result || {}
      var src = "/creation" + q + "&id=" + encodeURIComponent(job.id)
      if (r.kind === "video") {
        f.out = el("video", "fz-out"); f.out.src = src; f.out.controls = true; f.out.loop = true; f.out.muted = true; f.out.autoplay = true
        f.out.setAttribute("playsinline", ""); f.view.style.aspectRatio = "832 / 480"
      } else {
        f.out = el("img", "fz-out"); f.out.alt = job.label; f.out.src = src
        if (r.width && r.height) f.view.style.aspectRatio = r.width + " / " + r.height
      }
      f.view.appendChild(f.out)
      if (!replay) { f.view.appendChild(el("div", "fz-cover")); f.view.appendChild(el("div", "fz-flash")); f.root.classList.add("reveal") }
      var secs = job.endedAt && job.startedAt ? Math.round((job.endedAt - job.startedAt) / 1000) : 0
      f.stage.textContent = "TERMINE" + (secs ? " · " + secs + " s" : "")
      var dl = el("a", "", "Telecharger"); dl.href = src + "&dl=1"; dl.setAttribute("download", "jarvis-" + job.id + "." + (r.ext || "png"))
      f.actions.appendChild(dl)
      var open = el("a", "", "Plein ecran"); open.href = src; open.target = "_blank"; f.actions.appendChild(open)
      if (r.kind !== "video") {
        var anim = el("button", "", "Animer"); anim.type = "button"
        anim.addEventListener("click", function () { send("Anime la creation " + job.id + " en video") })
        f.actions.appendChild(anim)
      }
      f.actions.hidden = false
      if (!replay && navigator.vibrate) navigator.vibrate(120)
    }
  }

  var CHIPS = [
    ["STOP", null],
    ["Clip !", "Clippe ça"],
    ["Briefing", "briefing"],
    ["Protocole soirée", "Protocole soirée"],
    ["Protocole dodo", "Protocole dodo"],
    ["Protocole départ", "Protocole départ"],
    ["Santé fix", "Température du PC fixe"],
    ["Micro Discord", "Coupe mon micro Discord"],
    ["Agenda", "Est-ce que j'ai des rendez-vous ?"],
    ["Colis", "Ou en sont mes colis ?"],
    ["Mails du jour", "Resume de mes mails"],
    ["Interprète", "#interp"],
    ["Courrier", "#letter"],
    ["Ecran fix", "#fix"],
    ["Abonnements", "Mes abonnements"],
    ["Anniversaires", "Quels sont les prochains anniversaires ?"],
    ["Allumer fix", "Allume le PC fixe"],
    ["Sentinelle ON", "Active la sentinelle"],
    ["Sentinelle OFF", "Desactive la sentinelle"],
    ["Meteo", "Quel temps fait-il ?"],
    ["Pause musique", "Mets la musique en pause"],
    ["Verrouiller", "Verrouille le PC"]
  ]
  CHIPS.forEach(function (c) {
    var b = el("button", "chip" + (c[1] ? "" : " stop"), c[0]); b.type = "button"
    b.addEventListener("click", function () {
      if (c[1] === "#fix") openFix()
      else if (c[1] === "#letter") $("letterpick").click()
      else if (c[1] === "#interp") { unlock(); $("interp").hidden = false; $("itext").focus() }
      else if (c[1]) send(c[1]); else post("/interrupt").catch(function () {})
    })
    $("chips").appendChild(b)
  })

  // ---------- interprete
  var LANGS = { en: "Anglais", es: "Espagnol", it: "Italien", de: "Allemand", pt: "Portugais", nl: "Néerlandais", ar: "Arabe", ja: "Japonais", zh: "Chinois" }
  var other = "en", reverse = false
  try { other = localStorage.getItem("jv-lang") || "en" } catch (e) {}
  Object.keys(LANGS).forEach(function (code) { var o = el("option", "", LANGS[code]); o.value = code; if (code === other) o.selected = true; $("ilang").appendChild(o) })
  function paintDir() { $("idir").textContent = reverse ? LANGS[other] + "  →  Français" : "Français  →  " + LANGS[other] }
  $("ilang").addEventListener("change", function () { other = this.value; try { localStorage.setItem("jv-lang", other) } catch (e) {} paintDir() })
  $("iswap").addEventListener("click", function () { reverse = !reverse; paintDir() })
  $("iclose").addEventListener("click", function () { $("interp").hidden = true })
  function playBase64(b64) {
    if (!b64) return
    var bin = atob(b64), buf = new Uint8Array(bin.length)
    for (var i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i)
    var url = URL.createObjectURL(new Blob([buf], { type: "audio/mpeg" }))
    player.onended = function () { try { URL.revokeObjectURL(url) } catch (e) {} }
    player.src = url
    var p = player.play()
    if (p && p.catch) p.catch(function () {})
  }
  var lastAudio = null
  $("iform").addEventListener("submit", function (e) {
    e.preventDefault()
    var text = $("itext").value.trim()
    if (!text) return
    unlock()
    $("iout").textContent = "..."
    post("/translate", { text: text, from: reverse ? other : "fr", to: reverse ? "fr" : other })
      .then(function (r) { return r.json() })
      .then(function (d) {
        if (d.error) { $("iout").textContent = "Erreur : " + d.error; return }
        $("iout").textContent = d.text
        lastAudio = d.audio
        playBase64(d.audio)
        $("itext").value = ""
      })
      .catch(function () { $("iout").textContent = "Liaison indisponible." })
  })
  $("ireplay").addEventListener("click", function () { unlock(); playBase64(lastAudio) })
  paintDir()

  // ---------- courrier : photo reduite a 2000 px puis envoyee en JPEG
  $("letterpick").addEventListener("change", function () {
    var file = this.files && this.files[0]
    this.value = ""
    if (!file) return
    var note = line("alert", "Envoi du courrier...")
    var img = new Image()
    img.onload = function () {
      var scale = Math.min(1, 2000 / Math.max(img.width, img.height))
      var c = document.createElement("canvas")
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale)
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height)
      URL.revokeObjectURL(img.src)
      c.toBlob(function (blob) {
        fetch("/letter" + q, { method: "POST", headers: { "content-type": "image/jpeg" }, body: blob })
          .then(function (r) { note.textContent = r.ok ? "Courrier recu, JARVIS l'analyse..." : "Envoi refuse." })
          .catch(function () { note.textContent = "Envoi impossible : liaison indisponible." })
      }, "image/jpeg", 0.85)
    }
    img.onerror = function () { note.textContent = "Photo illisible." }
    img.src = URL.createObjectURL(file)
  })

  // ---------- ecran du PC fixe en direct
  var fixBox = $("fixview"), fixImg = $("fiximg"), fixTimer = null
  function refreshFix() {
    var next = new Image()
    next.onload = function () { fixImg.src = next.src; $("fixinfo").textContent = "Image de " + new Date().toLocaleTimeString("fr-FR") + " · touchez pour fermer" }
    next.onerror = function () { $("fixinfo").textContent = "PC fixe injoignable, nouvel essai..." }
    next.src = "/fix.jpg" + q + "&t=" + Date.now()
  }
  function openFix() { fixBox.hidden = false; refreshFix(); fixTimer = setInterval(refreshFix, 5000) }
  fixBox.addEventListener("click", function () { fixBox.hidden = true; clearInterval(fixTimer) })

  // ---------- micro natif quand le contexte le permet (HTTPS), sinon dictee du clavier iOS
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition
  if (SR && window.isSecureContext) {
    var mic = $("mic"), rec = null
    mic.hidden = false
    mic.addEventListener("click", function () {
      if (rec) { rec.stop(); return }
      unlock()
      rec = new SR(); rec.lang = "fr-FR"; rec.interimResults = true
      mic.classList.add("on")
      rec.onresult = function (e) { var t = ""; for (var i = 0; i < e.results.length; i++) t += e.results[i][0].transcript; input.value = t }
      rec.onend = function () { mic.classList.remove("on"); rec = null; if (input.value.trim()) { send(input.value); input.value = "" } }
      rec.start()
    })
  }

  // ---------- flux en direct
  function handle(ev, replay) {
    switch (ev.type) {
      case "hello":
        log.textContent = ""; live = {}; forges = {}
        status = ev.status || "idle"; model = ev.model || ""
        document.body.dataset.status = status; paintSub()
        ;(ev.history || []).forEach(function (h) { handle(h, true) })
        requestAnimationFrame(function () { log.scrollTop = log.scrollHeight })
        break
      case "state": status = ev.status; document.body.dataset.status = status; paintSub(); break
      case "model": model = ev.name; paintSub(); break
      case "user": line("user", ev.text); break
      case "assistant_delta":
        if (!live[ev.id]) live[ev.id] = line("jarvis", "")
        live[ev.id].textContent += ev.delta
        if (nearBottom()) log.scrollTop = log.scrollHeight
        break
      case "assistant_end":
        if (live[ev.id]) { if (ev.text) live[ev.id].textContent = ev.text; delete live[ev.id] }
        else if (ev.text) line("jarvis", ev.text)
        if (!replay) speak(ev.text)
        break
      case "notice": line(ev.level === "error" ? "alert error" : "alert", ev.message); break
      case "ack": if (!replay) speak(ev.text); break
      case "panel_show": panel(ev.panel); break
      case "globe_focus": globe(ev.place); break
      case "forge": forgeCard(ev.job, replay); break
      case "alarm_alert":
        line("alert", "ALARME : " + ev.label)
        if (navigator.vibrate) navigator.vibrate([400, 200, 400])
        speak("Alarme, monsieur : " + ev.label)
        break
    }
  }

  var es = new EventSource("/events" + q)
  es.onopen = function () { document.body.dataset.online = "true" }
  es.onerror = function () { document.body.dataset.online = "false" }
  es.onmessage = function (e) {
    document.body.dataset.online = "true"
    var ev; try { ev = JSON.parse(e.data) } catch (err) { return }
    handle(ev, false)
  }
})()
</script>
</body>
</html>`
