/**
 * Interface de l'appli Android (Galaxy Z Fold). Servie par le PC sur /app,
 * affichee dans la WebView de l'appli : elle est donc toujours a jour sans
 * reinstaller l'APK.
 *
 * Trois mises en page, choisies par la largeur et par la posture du Fold que
 * l'appli transmet (JV.posture) :
 * - ecran exterieur (etroit) : conversation, reacteur en bandeau, ecoute plein ecran ;
 * - ecran interieur deplie : reacteur et commandes a gauche, conversation a droite ;
 * - a moitie plie, pose sur la table : reacteur au-dessus de la charniere,
 *   commandes et conversation en dessous.
 *
 * La voix n'est jamais jouee par cette page : c'est l'appli qui lit les
 * reponses avec la voix du PC (/tts), une seule source, ecran allume ou non.
 * Tout le contenu recu est insere via textContent (aucun HTML injecte).
 */
import { FONT_CSS } from "./fonts"

export const ANDROID_PAGE = String.raw`<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1">
<meta name="theme-color" content="#03070c">
<meta name="referrer" content="no-referrer">
<title>JARVIS</title>
<style>${FONT_CSS}</style>
<style>
:root{--bg:#03070c;--cyan:#35e8ff;--cyan-dim:rgba(53,232,255,.35);--faint:rgba(53,232,255,.1);--text:#d8f4ff;--muted:rgba(216,244,255,.55);--gold:#ffc75a;--red:#ff5a6a;--hinge-y:50vh;--hinge-h:0px;--hinge-x:42vw;--hinge-w:0px}
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
html,body{height:100%;background:var(--bg);color:var(--text);font-family:system-ui,"Segoe UI",Roboto,sans-serif;overflow:hidden}
button{font:inherit;color:inherit}
body{background:radial-gradient(ellipse at 50% 0%,rgba(53,232,255,.08),transparent 60%),var(--bg)}

/* ---------- decor */
.bg-hud{position:fixed;inset:0;z-index:0;pointer-events:none;overflow:hidden}
.bg-hud .ring{position:absolute;left:50%;top:40%;width:150vmax;height:150vmax;max-width:900px;max-height:900px;transform:translate(-50%,-50%)}
.bg-hud svg{width:100%;height:100%;fill:none;stroke:var(--cyan);overflow:visible}
.bg-hud .r1{opacity:.12;animation:spinc 110s linear infinite}
.bg-hud .r2{opacity:.09;animation:spinc-r 70s linear infinite}
@keyframes spinc{from{transform:translate(-50%,-50%) rotate(0)}to{transform:translate(-50%,-50%) rotate(360deg)}}
@keyframes spinc-r{from{transform:translate(-50%,-50%) rotate(0)}to{transform:translate(-50%,-50%) rotate(-360deg)}}
@keyframes spin{to{transform:rotate(360deg)}}

/* ---------- squelette : ecran exterieur par defaut */
#app{position:relative;z-index:1;height:100%;display:grid;grid-template-columns:100%;grid-template-rows:auto auto 1fr auto auto;grid-template-areas:"stage" "notice" "convo" "deck" "form"}
#stage{grid-area:stage;display:flex;align-items:center;gap:12px;padding:10px 14px;border-bottom:1px solid var(--faint);position:relative;overflow:hidden}
#notice{grid-area:notice}
#convo{grid-area:convo;min-height:0;display:flex;flex-direction:column}
#deck{grid-area:deck}
#form{grid-area:form}

/* ---------- reacteur */
.reactor{position:relative;width:46px;height:46px;flex:none}
.reactor svg{position:absolute;inset:0;width:100%;height:100%;fill:none;overflow:visible}
.reactor .ra{transform-origin:50% 50%;animation:spin 14s linear infinite}
.reactor .rb{transform-origin:50% 50%;animation:spin 22s linear infinite reverse}
.reactor .core{position:absolute;inset:31%;border-radius:50%;background:radial-gradient(circle,#e9fdff 0,#8ff4ff 30%,var(--cyan) 60%,rgba(53,232,255,0) 72%);box-shadow:0 0 18px var(--cyan),0 0 40px rgba(53,232,255,.35)}
.reactor .wave{position:absolute;inset:18%;border-radius:50%;border:2px solid var(--gold);opacity:0}
body[data-status=thinking] .reactor .ra{animation-duration:1.6s}
body[data-status=thinking] .reactor .rb{animation-duration:2.6s}
body[data-listen=true] .reactor .ra{animation-duration:1s}
body[data-listen=true] .reactor .core{background:radial-gradient(circle,#fff7e0 0,#ffe3a0 30%,var(--gold) 60%,rgba(255,199,90,0) 72%);box-shadow:0 0 22px var(--gold),0 0 50px rgba(255,199,90,.35)}
body[data-listen=true] .reactor .wave{animation:wave 1.3s ease-out infinite}
body[data-listen=true] .reactor .wave+.wave{animation-delay:.65s}
body[data-speak=true] .reactor .core{animation:talk .42s ease-in-out infinite alternate}
@keyframes wave{from{transform:scale(1);opacity:.8}to{transform:scale(2.1);opacity:0}}
@keyframes talk{from{transform:scale(.9)}to{transform:scale(1.12)}}
body[data-online=false] .reactor .core{background:radial-gradient(circle,#fff 0,var(--gold) 45%,rgba(255,199,90,0) 72%);box-shadow:none;opacity:.6}

.titles{flex:1;min-width:0}
.brand{font-weight:600;letter-spacing:.28em;font-size:14px;color:var(--cyan)}
#line{font-size:11px;color:var(--muted);letter-spacing:.05em;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#line b{color:var(--gold);font-weight:500}
#caption{display:none}
#talk{display:none}
.icon{flex:none;width:38px;height:38px;border-radius:50%;border:1px solid var(--cyan-dim);background:rgba(53,232,255,.06);color:var(--cyan);font-size:17px;display:grid;place-items:center}

/* ---------- conversation */
#log{flex:1;min-height:0;overflow-y:auto;padding:14px 14px 8px;display:flex;flex-direction:column;gap:10px;scrollbar-width:none}
#log::-webkit-scrollbar{display:none}
.msg{max-width:86%;padding:10px 13px;border-radius:14px;font-size:15px;line-height:1.42;white-space:pre-wrap;overflow-wrap:anywhere;animation:in .35s cubic-bezier(.2,.8,.2,1) both}
.msg.user{align-self:flex-end;background:rgba(53,232,255,.14);border:1px solid var(--cyan-dim);animation-name:in-r}
.msg.jarvis{align-self:flex-start;background:rgba(255,255,255,.04);border:1px solid var(--faint)}
.msg.alert{align-self:center;max-width:94%;color:var(--gold);border:1px solid rgba(255,199,90,.4);background:rgba(255,199,90,.06);font-size:13px}
.msg.error{color:var(--red);border-color:rgba(255,90,106,.4);background:rgba(255,90,106,.06)}
@keyframes in{from{opacity:0;transform:translateX(-12px)}to{opacity:1;transform:none}}
@keyframes in-r{from{opacity:0;transform:translateX(12px)}to{opacity:1;transform:none}}
.panel{align-self:stretch;border:1px solid var(--cyan-dim);border-radius:12px;padding:12px 14px;background:rgba(53,232,255,.04);animation:in .35s both;flex:none}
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
pre{font-family:ui-monospace,monospace;font-size:11px;white-space:pre-wrap;overflow-wrap:anywhere;background:rgba(0,0,0,.35);padding:8px;border-radius:6px;margin:6px 0}
blockquote{border-left:2px solid var(--cyan);padding-left:10px;margin:6px 0;font-size:14px;white-space:pre-wrap}
hr{border:none;border-top:1px solid var(--faint);margin:8px 0}

/* ---------- commandes rapides */
#deck{display:flex;gap:8px;overflow-x:auto;padding:8px 14px;scrollbar-width:none}
#deck::-webkit-scrollbar{display:none}
.tile{flex:none;display:flex;align-items:center;gap:7px;background:rgba(53,232,255,.06);border:1px solid var(--cyan-dim);border-radius:16px;padding:8px 13px;font-size:13px;white-space:nowrap}
.tile i{font-style:normal;color:var(--cyan);font-size:15px;width:18px;text-align:center}
.tile.stop{border-color:rgba(255,90,106,.5);color:var(--red)}
.tile.stop i{color:var(--red)}
.tile:active{transform:scale(.96)}

/* ---------- saisie */
#form{display:flex;gap:8px;padding:8px 12px 10px;border-top:1px solid var(--faint)}
#input{flex:1;min-width:0;background:rgba(255,255,255,.05);border:1px solid var(--cyan-dim);border-radius:22px;color:var(--text);font-size:16px;padding:11px 15px;outline:none}
#input:focus{border-color:var(--cyan)}
.round{flex:none;width:44px;height:44px;border-radius:50%;border:1px solid var(--cyan);background:rgba(53,232,255,.12);color:var(--cyan);font-size:18px;display:grid;place-items:center}
#attach{font-size:22px;background:rgba(255,199,90,.08);border-color:var(--gold);color:var(--gold)}
#mic.on,body[data-listen=true] #mic{background:var(--gold);border-color:var(--gold);color:var(--bg)}
#attachbar{position:absolute;left:12px;right:12px;bottom:calc(100% + 6px);z-index:6;display:flex;align-items:center;gap:10px;padding:6px 8px;border:1px solid rgba(255,199,90,.55);border-radius:12px;background:rgba(24,17,5,.97);box-shadow:0 6px 22px rgba(0,0,0,.55);font-size:13px;line-height:1.3;color:var(--gold)}
#attachbar[hidden]{display:none}
#attachbar img{width:42px;height:42px;object-fit:cover;border-radius:8px;flex:none}
#attachbar span{flex:1}
#attachbar button{background:none;border:none;color:var(--gold);font-size:18px;padding:4px 8px}

/* ---------- bandeaux */
.banner{margin:8px 14px 0;padding:9px 12px;border-radius:12px;font-size:13px;display:flex;align-items:center;gap:10px;border:1px solid rgba(255,199,90,.45);background:rgba(255,199,90,.07);color:var(--gold)}
.banner[hidden]{display:none}
.banner span{flex:1}
.banner button{background:none;border:1px solid currentColor;border-radius:14px;padding:5px 11px;font-size:12px;color:inherit}
.banner.off{border-color:rgba(255,90,106,.45);background:rgba(255,90,106,.06);color:var(--red)}

/* ---------- ecoute plein ecran (ecran exterieur) */
#listen{position:fixed;inset:0;z-index:15;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:26px;padding:24px;background:rgba(3,7,12,.93);opacity:0;pointer-events:none;transition:opacity .25s}
body[data-listen=true] #listen{opacity:1;pointer-events:auto}
#listen .reactor{width:min(58vw,250px);height:min(58vw,250px)}
#heard{font-size:22px;line-height:1.35;text-align:center;min-height:2.7em;max-width:640px}
#heard.hint{color:var(--muted);font-size:16px;letter-spacing:.08em}

/* ---------- ecran interieur deplie : deux colonnes */
@media (min-width:600px){
  #app{grid-template-columns:minmax(300px,40%) 1fr;grid-template-rows:auto auto 1fr auto;grid-template-areas:"stage convo" "deck convo" "deck convo" "deck form";column-gap:0}
  #notice{position:absolute;top:0;right:0;width:60%;z-index:3}
  #stage{flex-direction:column;justify-content:center;gap:14px;padding:26px 22px 14px;border-bottom:none;border-right:1px solid var(--faint)}
  #stage .reactor{width:min(26vh,200px);height:min(26vh,200px)}
  #stage .titles{text-align:center;flex:none}
  #stage .brand{font-size:17px}
  #caption{display:block;font-size:15px;line-height:1.45;text-align:center;color:var(--text);min-height:3em;max-height:7.2em;overflow:hidden;opacity:.92}
  #caption.dim{color:var(--muted)}
  #talk{display:flex;align-items:center;gap:10px;justify-content:center;border:1px solid var(--cyan);background:rgba(53,232,255,.1);color:var(--cyan);border-radius:26px;padding:12px 26px;font-size:14px;letter-spacing:.16em}
  body[data-listen=true] #talk{background:var(--gold);color:var(--bg);border-color:var(--gold)}
  #stage .icon{position:absolute;top:14px;right:14px}
  #deck{flex-wrap:wrap;align-content:flex-start;overflow-y:auto;overflow-x:hidden;padding:6px 18px 18px;border-right:1px solid var(--faint);display:grid;grid-template-columns:repeat(auto-fill,minmax(128px,1fr));gap:9px}
  .tile{flex-direction:column;align-items:flex-start;gap:6px;border-radius:14px;padding:11px 12px;white-space:normal;font-size:13px;line-height:1.2}
  .tile i{font-size:18px;width:auto}
  #convo{border-left:none}
  #log{padding:18px 22px 10px}
  .msg{max-width:78%}
  .forge{max-width:440px}
  #form{padding:10px 18px 14px}
  #listen{display:none}
}

/* ---------- a moitie plie, pose : reacteur en haut, commandes en bas */
body[data-posture=tabletop] #app{grid-template-columns:100%;grid-template-rows:var(--hinge-y) var(--hinge-h) auto 1fr auto;grid-template-areas:"stage" "." "deck" "convo" "form"}
body[data-posture=tabletop] #notice{position:absolute;top:0;left:0;right:0;width:auto}
body[data-posture=tabletop] #stage{flex-direction:row;justify-content:center;gap:28px;padding:18px 28px;border:none;border-bottom:1px solid var(--faint)}
body[data-posture=tabletop] #stage .reactor{width:min(calc(var(--hinge-y) - 60px),240px);height:min(calc(var(--hinge-y) - 60px),240px)}
body[data-posture=tabletop] #stage .titles{text-align:left;flex:1;max-width:560px}
body[data-posture=tabletop] #caption{display:block;font-size:19px;line-height:1.4;text-align:left;max-height:9em;margin-top:10px}
body[data-posture=tabletop] #talk{display:none}
body[data-posture=tabletop] #deck{display:flex;flex-wrap:nowrap;overflow-x:auto;overflow-y:hidden;border:none;padding:10px 18px 4px}
body[data-posture=tabletop] .tile{flex-direction:row;align-items:center;white-space:nowrap}
body[data-posture=tabletop] #listen{display:none}

/* ---------- a moitie plie en livre : une page de chaque cote */
body[data-posture=book] #app{grid-template-columns:var(--hinge-x) var(--hinge-w) 1fr;grid-template-areas:"stage . convo" "deck . convo" "deck . convo" "deck . form"}
body[data-posture=book] #notice{width:calc(100% - var(--hinge-x) - var(--hinge-w))}

/* ---------- surcouches */
.sheet{position:fixed;inset:0;z-index:20;background:rgba(3,7,12,.97);display:flex;flex-direction:column;padding:18px 18px 22px;gap:14px;overflow-y:auto}
.sheet[hidden]{display:none}
.sheet h2{font-size:13px;letter-spacing:.22em;color:var(--cyan);font-weight:600}
.sheet .head{display:flex;align-items:center;gap:10px}
.sheet .head h2{flex:1}
.sheet .close{background:none;border:1px solid var(--cyan-dim);border-radius:16px;padding:6px 12px;color:var(--cyan);font-size:12px;letter-spacing:.1em}
.row{display:flex;align-items:center;gap:14px;padding:13px 2px;border-bottom:1px solid var(--faint);max-width:720px}
.row[hidden]{display:none}
.row div{flex:1}
.row b{display:block;font-weight:500;font-size:15px}
.row small{display:block;font-size:12px;color:var(--muted);margin-top:3px;line-height:1.35}
.switch{flex:none;width:50px;height:28px;border-radius:14px;border:1px solid var(--cyan-dim);background:rgba(255,255,255,.05);position:relative}
.switch::after{content:"";position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:var(--muted);transition:transform .2s}
.switch[aria-pressed=true]{background:rgba(53,232,255,.25);border-color:var(--cyan)}
.switch[aria-pressed=true]::after{transform:translateX(22px);background:var(--cyan)}
.go:disabled{opacity:.6;border-color:var(--faint)}
.go{flex:none;background:none;border:1px solid var(--cyan-dim);color:var(--cyan);border-radius:16px;padding:7px 13px;font-size:12px}
.chips{display:flex;flex-wrap:wrap;gap:8px;max-width:720px}
.chips[hidden],#wnew[hidden]{display:none}
#wnew{display:flex;flex-direction:column;gap:12px}
#sclist{display:flex;flex-direction:column;gap:6px;max-width:720px}
.sc{display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--faint);border-radius:12px}
.sc b{flex:none;min-width:92px;font:600 12px ui-monospace,monospace;letter-spacing:.08em;color:var(--text)}
.sc span{flex:1;min-width:0;font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sc button{flex:none;background:none;border:1px solid var(--faint);color:var(--cyan);border-radius:12px;min-width:34px;padding:6px 8px;font-size:12px}
.sc button.rm{color:var(--red);border-color:rgba(255,90,106,.35)}
.scadd{display:flex;flex-wrap:wrap;gap:8px;max-width:720px}
.scadd input{flex:1 1 150px;min-width:0;background:rgba(255,255,255,.05);border:1px solid var(--cyan-dim);border-radius:12px;color:var(--text);font-size:14px;padding:9px 11px}
.scadd input:first-child{flex:0 1 150px}
#notes{display:flex;flex-direction:column;gap:10px;max-width:720px}
#notes>small{font-size:12px;color:var(--muted)}
.note{border:1px solid var(--faint);border-radius:12px;padding:10px 12px}
.note.cur{border-color:var(--cyan-dim);background:rgba(53,232,255,.04)}
.note.new,.note.next{border-color:rgba(255,199,90,.5);background:rgba(255,199,90,.05)}
.note .nh{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 10px;margin-bottom:6px}
.note .nh b{font:600 13px ui-monospace,monospace;letter-spacing:.08em;color:var(--text)}
.note .nh span{font-size:11px;color:var(--muted)}
.note .nh i{margin-left:auto;font-style:normal;font-size:10px;letter-spacing:.14em;color:var(--cyan)}
.note.new .nh i,.note.next .nh i{color:var(--gold)}
.note ul{margin:0;padding-left:18px;font-size:13px;line-height:1.45;color:rgba(216,244,255,.86)}
.note li+li{margin-top:4px}
#viewer{position:fixed;inset:0;z-index:25;background:#000;display:flex;flex-direction:column}
#viewer[hidden]{display:none}
#vbody{flex:1;min-height:0;display:flex;align-items:center;justify-content:center}
#vbody img,#vbody video{max-width:100%;max-height:100%;object-fit:contain}
#vbar{display:flex;gap:8px;padding:10px 14px 16px;justify-content:center;flex-wrap:wrap}
#vbar button{background:rgba(53,232,255,.08);border:1px solid var(--cyan-dim);color:var(--cyan);border-radius:16px;padding:9px 14px;font-size:13px}
#fiximg{max-width:100%;max-height:100%;object-fit:contain}
#iout{flex:1;font-size:26px;line-height:1.3;overflow-y:auto;min-height:30vh}
#ilang{flex:1;background:rgba(255,255,255,.05);color:var(--text);border:1px solid var(--cyan-dim);border-radius:12px;padding:9px;font-size:16px}
#idir{font-size:12px;letter-spacing:.1em;color:var(--cyan);text-transform:uppercase}
#tdlist{flex:1;overflow-y:auto;color:var(--muted);font-size:14px}
#tdlist .row b{color:var(--text)}
#tdlist .row.done{opacity:.5}
#tdlist .row.done b{text-decoration:line-through}
#tdlist .row.late small{color:var(--amber, #ffb347)}
#iform,#tdform{display:flex;gap:8px}
#iform input,#tdform input{flex:1;min-width:0;background:rgba(255,255,255,.05);border:1px solid var(--cyan-dim);border-radius:22px;color:var(--text);font-size:16px;padding:11px 15px;outline:none}

/* ---------- atelier */
.forge{align-self:stretch;max-width:560px;border:1px solid var(--cyan-dim);border-radius:14px;overflow:hidden;background:rgba(53,232,255,.04);animation:in .4s both;flex:none}
.fz-view{position:relative;aspect-ratio:1/1;background:#02060a;overflow:hidden}
.fz-src{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:.5;filter:saturate(.3)}
.fz-grid{position:absolute;inset:-40px;background-image:linear-gradient(rgba(53,232,255,.13) 1px,transparent 1px),linear-gradient(90deg,rgba(53,232,255,.13) 1px,transparent 1px);background-size:20px 20px;animation:fz-drift 4s linear infinite}
.fz-scan{position:absolute;left:0;right:0;top:0;height:28%;background:linear-gradient(to bottom,transparent,rgba(53,232,255,.28) 80%,#8ff4ff 100%);box-shadow:0 2px 14px #35e8ff;animation:fz-scan 2.4s ease-in-out infinite alternate}
.fz-ring{position:absolute;left:50%;top:50%;width:52%;aspect-ratio:1;transform:translate(-50%,-50%)}
.fz-ring svg{position:absolute;inset:0;width:100%;height:100%;fill:none;overflow:visible}
.fz-ring .spin{animation:spin 6s linear infinite;transform-origin:50px 50px}
.fz-ring .spin2{animation:spin 11s linear infinite reverse;transform-origin:50px 50px}
.forge[data-state=running] .fz-ring .spin{animation-duration:2.2s}
.fz-pct{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);font:600 30px ui-monospace,monospace;color:var(--cyan);text-shadow:0 0 14px var(--cyan)}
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
.fz-stage{display:block;font:11px ui-monospace,monospace;letter-spacing:.08em;color:var(--gold);margin-top:5px}
.forge[data-state=done] .fz-stage{color:var(--cyan)}
.forge[data-state=error] .fz-stage{color:var(--red)}
.fz-bar{height:3px;margin:8px 12px 0;background:var(--faint);border-radius:2px;overflow:hidden}
.fz-bar i{display:block;height:100%;width:100%;background:linear-gradient(90deg,var(--cyan),#b8faff);transform-origin:left;transform:scaleX(0);transition:transform .8s ease}
.forge[data-state=done] .fz-bar{display:none}
.fz-actions{display:flex;gap:8px;padding:10px 12px 12px;flex-wrap:wrap}
.fz-actions[hidden]{display:none}
.fz-actions button{flex:1 1 30%;background:rgba(53,232,255,.08);border:1px solid var(--cyan-dim);color:var(--cyan);border-radius:16px;padding:9px 6px;font-size:13px}
@keyframes fz-drift{to{transform:translate(20px,20px)}}
@keyframes fz-scan{from{transform:translateY(-100%)}to{transform:translateY(357%)}}
@keyframes fz-uncover{from{transform:translateY(0)}to{transform:translateY(102%)}}
@keyframes fz-flash{0%{opacity:0}25%{opacity:.85}100%{opacity:0}}

/* ---------- reveil au mot « Jarvis » (mains libres) */
#awaken{position:fixed;inset:0;z-index:40;pointer-events:none;display:none;align-items:center;justify-content:center;flex-direction:column;background:radial-gradient(circle at 50% 46%,rgba(53,232,255,.18),rgba(3,7,12,.97) 58%)}
#awaken.on{display:flex;animation:aw-out .45s ease 1.75s forwards}
#awaken .aw-rings{position:relative;width:min(78vw,78vh,420px);aspect-ratio:1}
#awaken svg{position:absolute;inset:0;width:100%;height:100%;fill:none;overflow:visible}
#awaken .a1{animation:aw-ring 1s cubic-bezier(.2,.9,.2,1) both;transform-origin:50% 50%}
#awaken .a2{animation:aw-ring 1s cubic-bezier(.2,.9,.2,1) .12s both,aw-spin 3s linear infinite;transform-origin:50% 50%}
#awaken .a3{animation:aw-ring 1s cubic-bezier(.2,.9,.2,1) .24s both,aw-spin-r 2.2s linear infinite;transform-origin:50% 50%}
#awaken .a4{animation:aw-ring .9s cubic-bezier(.2,.9,.2,1) .36s both;transform-origin:50% 50%}
#awaken .aw-core{position:absolute;inset:38%;border-radius:50%;background:radial-gradient(circle,#fff 0,#bdfbff 25%,var(--cyan) 55%,rgba(53,232,255,0) 72%);box-shadow:0 0 40px var(--cyan),0 0 90px rgba(53,232,255,.5);animation:aw-core .7s ease .3s both}
#awaken .aw-scan{position:absolute;left:0;right:0;top:0;height:2px;background:linear-gradient(90deg,transparent,#b8faff,transparent);box-shadow:0 0 18px var(--cyan);animation:aw-scan 1.1s cubic-bezier(.5,0,.3,1) .1s both}
#awaken .aw-grid{position:absolute;inset:0;background-image:linear-gradient(rgba(53,232,255,.09) 1px,transparent 1px),linear-gradient(90deg,rgba(53,232,255,.09) 1px,transparent 1px);background-size:36px 36px;animation:aw-grid 1.2s ease both}
#awaken .aw-name{position:relative;margin-top:26px;font-weight:600;color:var(--cyan);font-size:22px;text-shadow:0 0 16px var(--cyan);animation:aw-name .9s cubic-bezier(.2,.8,.2,1) .45s both}
#awaken .aw-sub{position:relative;margin-top:10px;font-size:12px;letter-spacing:.32em;color:var(--gold);animation:aw-sub .5s ease 1s both}
@keyframes aw-ring{from{transform:scale(.15) rotate(-90deg);opacity:0}60%{opacity:1}to{transform:scale(1) rotate(0);opacity:1}}
@keyframes aw-spin{to{transform:rotate(360deg)}}
@keyframes aw-spin-r{to{transform:rotate(-360deg)}}
@keyframes aw-core{from{transform:scale(0);opacity:0}70%{transform:scale(1.25);opacity:1}to{transform:scale(1);opacity:1}}
@keyframes aw-scan{from{transform:translateY(0);opacity:1}to{transform:translateY(100vh);opacity:0}}
@keyframes aw-grid{0%{opacity:0}30%{opacity:1}100%{opacity:.25}}
@keyframes aw-name{from{letter-spacing:.9em;opacity:0;transform:scale(1.15)}to{letter-spacing:.38em;opacity:1;transform:none}}
@keyframes aw-sub{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@keyframes aw-out{to{opacity:0;visibility:hidden}}

/* ---------- telephone verrouille : reacteur seul, aucune conversation visible */
body[data-locked=true] #convo,body[data-locked=true] #deck,body[data-locked=true] #form,body[data-locked=true] #gear,body[data-locked=true] #notice{display:none!important}
body[data-locked=true] #app{grid-template-columns:100%!important;grid-template-rows:1fr!important;grid-template-areas:"stage"!important}
body[data-locked=true] #stage{flex-direction:column;justify-content:center;border:none;gap:18px}
body[data-locked=true] #stage .reactor{width:min(52vw,46vh,260px);height:min(52vw,46vh,260px)}
body[data-locked=true] #stage .titles{text-align:center;flex:none}
body[data-locked=true] #caption{display:block;font-size:19px;text-align:center;max-width:560px}
body[data-locked=true] #talk{display:flex}
/* ================= habillage holographique (refonte) ================= */
/* Cadre, balayage, trame hexagonale, flux de donnees : decor seul, aucune logique. */
.hud{position:fixed;inset:0;z-index:0;pointer-events:none;overflow:hidden}
.hud-hex{position:absolute;inset:-60px;opacity:.07;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='56' height='97' viewBox='0 0 56 97'%3E%3Cpath d='M28 0l28 16v32L28 64 0 48V16zM28 64v33' fill='none' stroke='%2335e8ff' stroke-width='1'/%3E%3C/svg%3E");animation:hex-drift 40s linear infinite}
@keyframes hex-drift{to{transform:translate(56px,97px)}}
.hud-scan{position:absolute;left:0;right:0;top:-20%;height:20%;background:linear-gradient(to bottom,transparent,rgba(53,232,255,.06) 85%,rgba(143,244,255,.35) 100%);animation:hud-sweep 9s linear infinite}
@keyframes hud-sweep{to{transform:translateY(600%)}}
.hud-corner{position:absolute;width:34px;height:34px;border:2px solid var(--cyan);opacity:.55;animation:corner 4s ease-in-out infinite}
.hud-corner.tl{top:6px;left:6px;border-right:none;border-bottom:none}
.hud-corner.tr{top:6px;right:6px;border-left:none;border-bottom:none}
.hud-corner.bl{bottom:6px;left:6px;border-right:none;border-top:none}
.hud-corner.br{bottom:6px;right:6px;border-left:none;border-top:none}
@keyframes corner{50%{opacity:.25}}
.hud-stream{position:absolute;top:0;width:52px;font:9px/1.45 ui-monospace,monospace;color:var(--cyan);opacity:.16;white-space:pre;animation:stream 26s linear infinite}
.hud-stream.l{left:8px}
.hud-stream.r{right:8px;text-align:right;animation-duration:33s;animation-direction:reverse}
@keyframes stream{from{transform:translateY(0)}to{transform:translateY(-50%)}}
.hud-radar{position:absolute;left:50%;top:40%;width:150vmax;height:150vmax;max-width:900px;max-height:900px;border-radius:50%;background:conic-gradient(from 0deg,rgba(53,232,255,.12),transparent 22%);transform:translate(-50%,-50%);animation:spinc 12s linear infinite;opacity:.5}
body[data-status=thinking] .hud-radar{animation-duration:3s;opacity:.9}
body[data-status=thinking] .hud-scan{animation-duration:3s}

/* ---------- reacteur enrichi */
.reactor .rt{transform-origin:50% 50%;animation:spin 40s linear infinite}
.reactor .rs{transform-origin:50% 50%;animation:spin 9s linear infinite reverse}
.reactor .core{animation:breathe 3.2s ease-in-out infinite}
@keyframes breathe{50%{transform:scale(1.08);filter:brightness(1.25)}}
.reactor .bars{position:absolute;inset:-14%;opacity:0;transition:opacity .3s}
.reactor .bars i{position:absolute;left:50%;top:0;width:2.4%;height:13%;margin-left:-1.2%;transform-origin:50% 385%;border-radius:2px;background:linear-gradient(to top,var(--cyan),#e6fdff)}
.reactor .bars i b{display:block;width:100%;height:100%;border-radius:2px;background:inherit;transform-origin:50% 100%;animation:bar .5s ease-in-out infinite alternate}
@keyframes bar{from{transform:scaleY(.2)}to{transform:scaleY(1)}}
body[data-listen=true] .reactor .bars,body[data-speak=true] .reactor .bars{opacity:1}
body[data-listen=true] .reactor .bars i{background:linear-gradient(to top,var(--gold),#fff3d0)}

/* ---------- telemetrie */
.telemetry{display:flex;flex-wrap:wrap;gap:6px 12px;margin-top:6px;font:10px ui-monospace,monospace;letter-spacing:.12em;color:rgba(53,232,255,.75)}
.telemetry span::before{content:"";display:inline-block;width:5px;height:5px;margin-right:5px;border-radius:50%;background:var(--cyan);box-shadow:0 0 6px var(--cyan);vertical-align:1px;animation:blink 2s ease-in-out infinite}
.telemetry span:nth-child(2)::before{animation-delay:.6s}
.telemetry span:nth-child(3)::before{animation-delay:1.2s;background:var(--gold);box-shadow:0 0 6px var(--gold)}
@keyframes blink{50%{opacity:.25}}
@media (max-width:599px){.telemetry{display:none}}
body[data-posture=tabletop] .telemetry,body[data-locked=true] .telemetry{display:flex;justify-content:center}

/* ---------- messages : cartes holographiques */
.msg{position:relative;border-radius:0!important;clip-path:polygon(0 0,calc(100% - 12px) 0,100% 12px,100% 100%,12px 100%,0 calc(100% - 12px));padding:20px 14px 11px!important}
.msg::before{position:absolute;top:5px;left:12px;font:600 9px ui-monospace,monospace;letter-spacing:.2em;opacity:.8}
.msg.user{background:linear-gradient(135deg,rgba(53,232,255,.2),rgba(53,232,255,.06))!important;border:none!important;box-shadow:inset 0 0 0 1px rgba(53,232,255,.45)}
.msg.user::before{content:"VOUS · " attr(data-at);color:var(--cyan)}
.msg.jarvis{background:linear-gradient(135deg,rgba(255,199,90,.08),rgba(3,12,20,.75) 40%)!important;border:none!important;box-shadow:inset 3px 0 0 var(--gold),inset 0 0 0 1px rgba(53,232,255,.18)}
.msg.jarvis::before{content:"J.A.R.V.I.S. · " attr(data-at);color:var(--gold)}
.msg.alert{padding:9px 13px!important}
.msg.alert::before{content:none}
.msg::after{content:"";position:absolute;inset:0;background:linear-gradient(100deg,transparent 30%,rgba(143,244,255,.22) 50%,transparent 70%);transform:translateX(-120%);animation:sheen 1.1s ease .15s 1 forwards;pointer-events:none}
@keyframes sheen{to{transform:translateX(120%)}}
.panel{clip-path:polygon(0 0,calc(100% - 16px) 0,100% 16px,100% 100%,16px 100%,0 calc(100% - 16px));border-radius:0!important;border:none!important;box-shadow:inset 0 0 0 1px rgba(53,232,255,.35);background:linear-gradient(160deg,rgba(53,232,255,.09),rgba(3,12,20,.8) 55%)!important}
.panel h3::before{content:"\25C8  ";color:var(--gold)}

/* ---------- commandes : tuiles biseautees, entree en cascade */
.tile{position:relative;border:none!important;border-radius:0!important;clip-path:polygon(0 0,calc(100% - 10px) 0,100% 10px,100% 100%,10px 100%,0 calc(100% - 10px));background:linear-gradient(145deg,rgba(53,232,255,.14),rgba(3,12,20,.85))!important;box-shadow:inset 0 0 0 1px rgba(53,232,255,.32);animation:tile-in .5s cubic-bezier(.2,.8,.2,1) both;transition:transform .12s,box-shadow .2s}
.tile i{text-shadow:0 0 10px var(--cyan)}
.tile:active{transform:scale(.95);box-shadow:inset 0 0 0 1px var(--cyan),inset 0 0 22px rgba(53,232,255,.45)}
.tile.stop{background:linear-gradient(145deg,rgba(255,90,106,.18),rgba(3,12,20,.85))!important;box-shadow:inset 0 0 0 1px rgba(255,90,106,.5)}
@keyframes tile-in{from{opacity:0;transform:translateY(10px) scale(.96)}to{opacity:1;transform:none}}

/* ---------- saisie */
#input{border-radius:0!important;clip-path:polygon(0 0,calc(100% - 10px) 0,100% 10px,100% 100%,10px 100%,0 calc(100% - 10px));border:none!important;box-shadow:inset 0 0 0 1px rgba(53,232,255,.4);background:linear-gradient(90deg,rgba(53,232,255,.08),rgba(255,255,255,.03))!important}
#input:focus{box-shadow:inset 0 0 0 1px var(--cyan),0 0 18px rgba(53,232,255,.25)}
.round{box-shadow:0 0 12px rgba(53,232,255,.25)}
#form{position:relative}
#form::before{content:"";position:absolute;left:0;right:0;top:-1px;height:1px;background:linear-gradient(90deg,transparent,var(--cyan),transparent);animation:edge 5s ease-in-out infinite}
@keyframes edge{0%,100%{opacity:.2}50%{opacity:1}}

/* ---------- bandeau du haut (ecran exterieur) */
#stage{background:linear-gradient(180deg,rgba(53,232,255,.07),transparent)}
#stage::after{content:"";position:absolute;left:0;bottom:-1px;width:35%;height:1px;background:linear-gradient(90deg,transparent,var(--cyan),transparent);animation:hud-run 5s ease-in-out infinite}
@keyframes hud-run{0%{transform:translateX(-100%)}50%{transform:translateX(290%)}100%{transform:translateX(-100%)}}
.brand{text-shadow:0 0 12px rgba(53,232,255,.6)}

/* ---------- ecoute plein ecran */
#listen{background:radial-gradient(circle at 50% 42%,rgba(255,199,90,.12),rgba(3,7,12,.95) 60%)!important}
#listen::before{content:"ANALYSE VOCALE EN COURS";position:absolute;top:calc(50% - min(29vw,125px) - 54px);font:600 11px ui-monospace,monospace;letter-spacing:.3em;color:var(--gold);animation:blink 1.2s ease-in-out infinite}
#heard{font-weight:300;text-shadow:0 0 14px rgba(53,232,255,.35)}

/* ---------- reglages */
/* Lueur dans l'angle posee sur un fond plein : sans lui, l'ecran du dessous (boutons, titre) transparaissait en haut a droite de la feuille. */
.sheet{background:radial-gradient(circle at 80% 0,rgba(53,232,255,.1),rgba(53,232,255,0) 50%),#040a11!important}
.row{animation:tile-in .4s both}

/* ================= ecran d'accueil HUD (reacteur au centre, modules autour) ================= */
#stage .reactor{display:none}
#hero{grid-area:hero;position:relative;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:6px 16px 4px;overflow:hidden}
.core-wrap{position:relative;width:min(92vw,44vh,400px);aspect-ratio:1;flex:none}
.core-wrap .reactor.big{position:absolute;inset:24%;width:auto;height:auto;cursor:pointer}
.orbit{position:absolute;border-radius:50%;border:1px solid rgba(53,232,255,.16)}
.orbit.o1{inset:13%;animation:spin 14s linear infinite}
.orbit.o2{inset:4%;border-style:dashed;border-color:rgba(255,199,90,.2);animation:spin 26s linear infinite reverse}
.orbit.o3{inset:19%;border-color:rgba(53,232,255,.08)}
.orbit i{position:absolute;left:50%;top:-4px;width:8px;height:8px;margin-left:-4px;border-radius:50%;background:#bdfbff;box-shadow:0 0 10px var(--cyan),0 0 22px var(--cyan)}
.orbit.o2 i{background:#ffe3a0;box-shadow:0 0 10px var(--gold),0 0 22px var(--gold)}
.links{position:absolute;inset:0;width:100%;height:100%;fill:none;stroke:rgba(53,232,255,.35);stroke-width:.3;stroke-dasharray:1 1.2}
.pod{position:absolute;width:31%;padding:7px 9px 8px;clip-path:polygon(0 0,calc(100% - 9px) 0,100% 9px,100% 100%,9px 100%,0 calc(100% - 9px));background:linear-gradient(150deg,rgba(53,232,255,.16),rgba(3,12,20,.88));box-shadow:inset 0 0 0 1px rgba(53,232,255,.38);animation:pod-in .7s cubic-bezier(.2,.8,.2,1) both,float 6s ease-in-out infinite}
.pod small{display:block;font:600 8.5px ui-monospace,monospace;letter-spacing:.2em;color:var(--gold)}
.pod b{display:block;font:600 19px ui-monospace,monospace;color:#e6fdff;text-shadow:0 0 10px rgba(53,232,255,.7);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pod span{display:block;font:9.5px ui-monospace,monospace;color:rgba(216,244,255,.6);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pod .pbar{height:3px;margin-top:6px;background:rgba(53,232,255,.15)}
.pod .pbar i{display:block;height:100%;width:0;background:linear-gradient(90deg,var(--cyan),#e6fdff);box-shadow:0 0 8px var(--cyan);transition:width .8s}
.p1{left:0;top:0;animation-delay:.1s,0s}
.p2{right:0;top:0;animation-delay:.2s,-1.5s;text-align:right}
.p3{left:0;bottom:0;animation-delay:.3s,-3s}
.p4{right:0;bottom:0;animation-delay:.4s,-4.5s;text-align:right}
.pod.warn b{color:var(--gold);text-shadow:0 0 10px rgba(255,199,90,.6)}
.pod.bad b{color:var(--red);text-shadow:0 0 10px rgba(255,90,106,.6)}
.pod.busy{box-shadow:inset 0 0 0 1px var(--gold),0 0 18px rgba(255,199,90,.25)}
@keyframes pod-in{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:none}}
@keyframes float{50%{translate:0 -4px}}
#said{min-height:1.2em;max-width:620px;font:11px ui-monospace,monospace;letter-spacing:.06em;color:rgba(53,232,255,.8);text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100%}
#said:not(:empty)::before{content:"\25B8  VOUS : ";color:var(--gold)}
#hero #caption{display:block!important;min-height:2.9em;max-height:5.8em;max-width:640px;overflow:hidden;font-size:16.5px;line-height:1.45;text-align:center;color:#e9fbff;text-shadow:0 0 14px rgba(53,232,255,.35);margin:0!important}
#hero #caption.dim{color:var(--muted);text-shadow:none}
#hero #caption.typing::after{content:"\258C";color:var(--cyan);animation:blink .7s steps(1) infinite}
#hero #talk{display:none}

/* ---------- bouton Journal + compteur */
#journalBtn{position:relative;font-size:16px}
#journalBtn em{position:absolute;top:-4px;right:-4px;min-width:17px;height:17px;padding:0 4px;border-radius:9px;background:var(--gold);color:var(--bg);font:700 10px/17px ui-monospace,monospace;font-style:normal;text-align:center;box-shadow:0 0 10px var(--gold)}
#journalBtn em[hidden]{display:none}
#convoHead{display:none}

/* ---------- ecran exterieur : HUD plein, Journal en panneau coulissant */
@media (max-width:599px){
  #app{grid-template-rows:auto auto minmax(0,1fr) auto auto!important;grid-template-areas:"stage" "notice" "hero" "deck" "form"!important}
  #stage{padding:8px 12px 8px 16px}
  #convo{position:fixed;left:0;right:0;bottom:0;top:9%;z-index:14;background:linear-gradient(180deg,rgba(6,18,28,.98),rgba(3,7,12,.99));box-shadow:0 -1px 0 var(--cyan),0 -14px 40px rgba(0,0,0,.6);clip-path:polygon(0 18px,18px 0,calc(100% - 18px) 0,100% 18px,100% 100%,0 100%);transform:translateY(103%);transition:transform .45s cubic-bezier(.2,.8,.2,1)}
  body.journal #convo{transform:none}
  #convoHead{display:flex;align-items:center;justify-content:space-between;padding:16px 18px 8px}
  #convoHead b{font:600 11px ui-monospace,monospace;letter-spacing:.24em;color:var(--cyan)}
  #convoHead button{background:none;border:1px solid var(--cyan-dim);color:var(--cyan);padding:6px 12px;font-size:11px;letter-spacing:.12em;clip-path:polygon(0 0,calc(100% - 7px) 0,100% 7px,100% 100%,7px 100%,0 calc(100% - 7px))}
}

/* ---------- ecran interieur : HUD a gauche, Journal a droite */
@media (min-width:600px){
  #app{grid-template-columns:minmax(330px,43%) 1fr!important;grid-template-rows:auto minmax(0,1fr) auto!important;grid-template-areas:"stage convo" "hero convo" "deck form"!important}
  #stage{flex-direction:row!important;justify-content:flex-start!important;gap:12px!important;padding:14px 18px!important;border-right:1px solid var(--faint)}
  #stage .titles{text-align:left!important;flex:1!important}
  #stage .icon{position:static!important}
  #journalBtn{display:none}
  #hero{border-right:1px solid var(--faint)}
  .core-wrap{width:min(38vw,50vh,430px)}
  #hero #talk{display:flex;padding:10px 24px;clip-path:polygon(0 0,calc(100% - 10px) 0,100% 10px,100% 100%,10px 100%,0 calc(100% - 10px));border-radius:0}
  #deck{max-height:30vh;align-self:end}
  #form{align-self:end}
}

/* ---------- a moitie plie, pose : HUD au-dessus de la charniere */
body[data-posture=tabletop] #app{grid-template-columns:100%!important;grid-template-rows:var(--hinge-y) var(--hinge-h) auto minmax(0,1fr) auto!important;grid-template-areas:"hero" "." "deck" "convo" "form"!important}
body[data-posture=tabletop] #stage{display:none}
body[data-posture=tabletop] #hero{flex-direction:row;gap:26px;border:none}
body[data-posture=tabletop] .core-wrap{width:min(calc(var(--hinge-y) - 24px),46vw)}
body[data-posture=tabletop] .hero-text{align-items:flex-start}
body[data-posture=tabletop] #said,body[data-posture=tabletop] #hero #caption{text-align:left}
body[data-posture=tabletop] #deck{max-height:none}

/* ---------- verrouille : HUD seul */
body[data-locked=true] #app{grid-template-columns:100%!important;grid-template-rows:1fr!important;grid-template-areas:"hero"!important}
body[data-locked=true] #stage,body[data-locked=true] #said{display:none!important}

.hero-text{display:flex;flex-direction:column;align-items:center;gap:8px;width:100%;max-width:640px}

/* ================= refonte « chaque forme a une fonction » =================
   Regles : rien de decoratif, un seul heros (le reacteur), hierarchie par
   l'epaisseur et l'opacite, cinq etats reconnaissables, pause complete au repos.
   Couleurs : cyan = systeme, blanc = valeur active, ambre = attention, rouge = alerte. */
:root{--cyan:#4fd8ff;--cyan-dim:rgba(79,216,255,.35);--faint:rgba(79,216,255,.12);--gold:#ffb000;--white:#f2fdff;--hot:#f2fdff;--red:#ff4d5e;--text:#dff6ff;--muted:rgba(223,246,255,.55);--sans:"Rajdhani",system-ui,"Segoe UI",Roboto,sans-serif;--mono:"Share Tech Mono",ui-monospace,monospace}
html,body{font-family:var(--sans);font-weight:500;font-variant-numeric:tabular-nums}
input,button,select{font-family:var(--sans)}

/* ---------- les cinq etats */
body[data-state=listen]{--hot:var(--gold)}
body[data-state=alert]{--cyan:#ff4d5e;--cyan-dim:rgba(255,77,94,.45);--faint:rgba(255,77,94,.16);--hot:#ffd9dc}
body.rest *,body.rest *::before,body.rest *::after{animation-play-state:paused!important}
body.rest .reactor .core{opacity:.72}

/* ---------- decor ramene a l'essentiel : plus rien ne bouge sans raison */
.bg-hud{display:none}
.hud-hex{animation:none;opacity:.045}
.hud-stream{display:none}
.hud-radar,.hud-scan{display:none}
body[data-state=think] .hud-radar{display:block;opacity:.55;animation-duration:3.2s}
body[data-state=think] .hud-scan{display:block;animation-duration:2.6s}
.hud-corner{animation:none;opacity:.45;border-width:1px;width:26px;height:26px}
body[data-state=alert] .hud-corner{opacity:1;border-width:2px;animation:alert-blink .5s steps(2) infinite}
@keyframes alert-blink{50%{opacity:.25}}
.fx-scan{position:fixed;inset:0;z-index:45;pointer-events:none;background:repeating-linear-gradient(to bottom,rgba(255,255,255,.028) 0 1px,transparent 1px 3px);mix-blend-mode:normal}

/* ---------- reacteur : trois epaisseurs, le blanc pour l'actif */
.reactor svg{color:var(--cyan)}
.reactor svg [stroke="#ffc75a"]{stroke:var(--hot)}
.reactor .rt circle{stroke-width:.5;opacity:.3}
.reactor .rb circle{stroke-width:1;opacity:.6}
.reactor .ra circle{stroke-width:.5;opacity:.45}
.reactor .ra path{stroke-width:2.6}
.reactor .rs path{stroke-width:1}
.reactor .core{background:radial-gradient(circle,#fff 0,#dffbff 26%,var(--cyan) 58%,transparent 72%);box-shadow:0 0 18px var(--cyan),0 0 44px var(--cyan-dim)}
body[data-state=listen] .reactor .core{background:radial-gradient(circle,#fff 0,#ffe9b8 28%,var(--gold) 60%,transparent 72%);box-shadow:0 0 22px var(--gold),0 0 50px rgba(255,176,0,.35)}
body[data-state=alert] .reactor .core{animation:alert-blink .5s steps(2) infinite}
body[data-state=idle] .reactor .ra{animation-duration:38s}
body[data-state=idle] .reactor .rb{animation-duration:64s}
body[data-state=idle] .reactor .rs{animation-duration:26s}
body[data-state=think] .reactor .ra{animation-duration:1.5s}
body[data-state=think] .reactor .rb{animation-duration:2.4s}
body[data-state=think] .reactor .rs{animation-duration:1.1s}
body[data-state=listen] .reactor.big{transform:scale(1.07);transition:transform .25s cubic-bezier(.2,.9,.2,1.2)}
.reactor.big{transition:transform .35s ease}
.reactor .bars i{background:linear-gradient(to top,var(--cyan),var(--white))}
.orbit.o1{border-color:rgba(79,216,255,.18);border-width:1px}
.orbit.o2{border-color:rgba(79,216,255,.1);border-style:dashed}
.orbit.o2 i{background:var(--white);box-shadow:0 0 8px var(--cyan)}
.orbit i{width:6px;height:6px;margin-left:-3px;top:-3px}
body[data-state=idle] .orbit i{opacity:.5}
.links{stroke:rgba(79,216,255,.3);stroke-width:.25}

/* ---------- modules : petits en peripherie, celui qui compte grandit */
.pod{width:29%;padding:6px 8px 7px;background:linear-gradient(150deg,rgba(79,216,255,.1),rgba(3,12,20,.86));box-shadow:inset 0 0 0 1px rgba(79,216,255,.3);transition:scale .35s cubic-bezier(.2,.9,.2,1.15),box-shadow .3s,opacity .3s;opacity:.86}
.pod small{font:400 8.5px var(--mono);letter-spacing:.22em;color:rgba(79,216,255,.7)}
.pod b{font:600 21px/1.05 var(--sans);letter-spacing:.02em;color:var(--white);text-shadow:none}
.pod span{font:400 9.5px var(--mono);letter-spacing:.06em;color:rgba(223,246,255,.5)}
.pod.focus{scale:1.16;opacity:1;z-index:2;box-shadow:inset 0 0 0 1px var(--cyan),0 0 22px var(--cyan-dim)}
.pod.warn{box-shadow:inset 0 0 0 1px var(--gold)}
.pod.warn b{color:var(--gold);text-shadow:none}
.pod.bad{box-shadow:inset 0 0 0 1px var(--red)}
.pod.bad b{color:var(--red);text-shadow:none}
.pod.busy{box-shadow:inset 0 0 0 1px var(--gold),0 0 18px rgba(255,176,0,.22)}
.pod .pbar i{background:var(--white);box-shadow:none}
.core-wrap.arrive .pod{animation-name:pod-in2,float}
@keyframes pod-in2{from{opacity:0;transform:scale(.6)}to{opacity:.86;transform:none}}
.core-wrap.arrive .reactor.big{animation:core-in .55s cubic-bezier(.2,.9,.2,1.1) both}
.core-wrap.arrive .links{animation:fade-in .5s ease .25s both}
@keyframes core-in{from{opacity:0;transform:scale(.55) rotate(-40deg)}to{opacity:1;transform:none}}
@keyframes fade-in{from{opacity:0}to{opacity:1}}

/* ---------- journal systeme : de vraies lignes, a la place du flux decoratif */
.sys{display:flex;gap:14px;width:100%;max-width:640px;justify-content:space-between;font:400 9.5px/1.5 var(--mono);letter-spacing:.08em;color:rgba(79,216,255,.55);min-height:4.5em}
#syslog,#sysid{display:flex;flex-direction:column;justify-content:flex-end;overflow:hidden;max-height:4.5em;min-width:0}
#sysid{text-align:right;color:rgba(223,246,255,.38)}
#syslog div{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#syslog div:last-child{color:var(--white)}
#syslog div:nth-last-child(2){color:rgba(79,216,255,.8)}
#syslog b{font-weight:400;color:rgba(223,246,255,.4);margin-right:8px}
@media (min-width:600px){.sys{min-height:4.5em}#syslog,#sysid{max-height:6em}.core-wrap{width:min(36vw,33vh,400px)!important}#hero{gap:6px;padding-top:2px}#deck{max-height:26vh!important}.pod{width:35%}.pod b{font-size:18px}.pod small{letter-spacing:.12em;white-space:nowrap}}
body[data-locked=true] .sys{display:none}
body[data-posture=tabletop] .sys{position:absolute;right:26px;bottom:12px;width:44%;max-width:none}

/* ---------- textes : sous-titres, messages, tuiles */
.brand{font:700 15px var(--sans);letter-spacing:.34em;color:var(--cyan);text-shadow:none}
#line{font:400 10.5px var(--mono);letter-spacing:.1em;text-transform:uppercase;color:rgba(223,246,255,.5)}
.telemetry{font:400 9.5px var(--mono);color:rgba(79,216,255,.6)}
.telemetry span::before,.telemetry span:nth-child(3)::before{background:var(--cyan);box-shadow:none;animation:none;opacity:.7}
#said{font:400 10.5px var(--mono);letter-spacing:.08em;color:rgba(223,246,255,.6)}
#said:not(:empty)::before{color:rgba(79,216,255,.7)}
#hero #caption{font:500 19px/1.35 var(--sans);letter-spacing:.01em;color:var(--white);text-shadow:none}
#hero #caption.dim{font:400 11px var(--mono);letter-spacing:.14em;text-transform:uppercase;color:rgba(223,246,255,.45)}
#hero #caption.typing::after{color:var(--white)}
.msg{font:500 16.5px/1.38 var(--sans)}
.msg::before{font:400 9px var(--mono)!important;letter-spacing:.2em;opacity:.75}
.msg.user{background:linear-gradient(135deg,rgba(79,216,255,.14),rgba(79,216,255,.04))!important;box-shadow:inset 0 0 0 1px rgba(79,216,255,.32)}
.msg.user::before{color:rgba(223,246,255,.6)}
.msg.jarvis{background:linear-gradient(135deg,rgba(79,216,255,.07),rgba(3,12,20,.78) 45%)!important;box-shadow:inset 2px 0 0 var(--white),inset 0 0 0 1px rgba(79,216,255,.16)}
.msg.jarvis::before{color:var(--cyan)}
.msg.alert{font:400 12px var(--mono);letter-spacing:.06em;color:var(--gold)}
.panel h3{font:600 13px var(--sans);letter-spacing:.22em}
.panel h3::before{color:var(--cyan)}
.panel .ps,.kv span:first-child,.stat small,.panel th{font-family:var(--mono)}
.stat b{font-family:var(--sans);font-weight:600;color:var(--white)}
.stat.accent b{color:var(--cyan)}
.tile{font:600 14.5px var(--sans);letter-spacing:.03em;background:linear-gradient(145deg,rgba(79,216,255,.1),rgba(3,12,20,.86))!important;box-shadow:inset 0 0 0 1px rgba(79,216,255,.26)}
.tile i{text-shadow:none;opacity:.85}
#input{font:500 17px var(--sans)}
#attach{background:rgba(79,216,255,.08);border-color:var(--cyan-dim);color:var(--cyan)}
.round{box-shadow:none}
#talk{font:600 14px var(--sans);letter-spacing:.24em}
.sheet h2{font:600 12px var(--mono);letter-spacing:.26em}
.row b{font:600 17px var(--sans)}
.row small{font:500 13.5px/1.35 var(--sans)}
.go,.sheet .close{font:400 11px var(--mono);letter-spacing:.12em}
.fz-meta b,.fz-stage,.fz-pct{font-family:var(--mono)}
.fz-label{font:600 16px var(--sans)}
#heard{font:500 24px/1.3 var(--sans);text-shadow:none}
#heard.hint{font:400 12px var(--mono);letter-spacing:.24em}
#listen::before{font:400 11px var(--mono)}
#convoHead b{font:400 11px var(--mono)}
#journalBtn em{font-family:var(--mono)}
#stage::after,#form::before{animation:none;opacity:.35;width:100%;left:0;transform:none}

/* ---------- charniere du Fold : une colonne vertebrale graduee */
#spine{position:fixed;z-index:3;pointer-events:none;display:none}
body[data-posture=tabletop] #spine{display:block;left:0;right:0;top:calc(var(--hinge-y) + var(--hinge-h) / 2 - 3px);height:6px;background:linear-gradient(var(--cyan),var(--cyan)) center/100% 1px no-repeat,repeating-linear-gradient(90deg,var(--cyan-dim) 0 1px,transparent 1px 14px);opacity:.7}
body[data-posture=book] #spine{display:block;top:0;bottom:0;left:calc(var(--hinge-x) + var(--hinge-w) / 2 - 3px);width:6px;background:linear-gradient(var(--cyan),var(--cyan)) center/1px 100% no-repeat,repeating-linear-gradient(0deg,var(--cyan-dim) 0 1px,transparent 1px 14px);opacity:.7}

/* ================= coeur holographique en volume =================
   Anneaux inclines en 3D (gyroscope), sphere de particules et spectre
   reactifs a la voix (canvas), profondeur et inclinaison du telephone.
   Tout s'arrete au repos (classe rest). */
#hero{perspective:900px}
.core-wrap{transform-style:preserve-3d;will-change:transform}
.orbit,.links{transform:translateZ(-40px)}
.pod{transform:translateZ(46px)}
@keyframes pod-in{from{opacity:0;transform:translateZ(46px) scale(.6)}to{opacity:.86;transform:translateZ(46px)}}
@keyframes pod-in2{from{opacity:0;transform:translateZ(46px) scale(.6)}to{opacity:.86;transform:translateZ(46px)}}
.holo3d{position:absolute;inset:17%;transform-style:preserve-3d;cursor:pointer;transition:scale .3s cubic-bezier(.2,.9,.2,1.2)}
body[data-state=listen] .holo3d{scale:1.08}
.core-wrap.arrive .holo3d{animation:core-in .6s cubic-bezier(.2,.9,.2,1.1) both}
#orb{position:absolute;inset:-34%;width:168%;height:168%;pointer-events:none}
.gyro{position:absolute;inset:0;transform-style:preserve-3d;color:var(--cyan)}
.gyro .g{position:absolute;transform-style:preserve-3d}
.gyro svg{position:absolute;inset:0;width:100%;height:100%;fill:none;overflow:visible;stroke:currentColor;filter:drop-shadow(0 0 3px currentColor)}
body[data-state=listen] .gyro{color:var(--gold)}
body[data-state=alert] .gyro{color:var(--red)}
.gyro .hot{stroke:var(--hot)}
.gyro .node{fill:var(--hot);stroke:none}
.g1{inset:-6%;animation:g-flat 60s linear infinite}
.g2{inset:2%;animation:g-x 11s linear infinite}
.g3{inset:6%;animation:g-y 15s linear infinite reverse}
.g4{inset:12%;animation:g-xy 19s linear infinite}
@keyframes g-flat{to{transform:rotateZ(360deg)}}
@keyframes g-x{from{transform:rotateX(68deg) rotateZ(0)}to{transform:rotateX(68deg) rotateZ(360deg)}}
@keyframes g-y{from{transform:rotateY(66deg) rotateZ(0)}to{transform:rotateY(66deg) rotateZ(360deg)}}
@keyframes g-xy{from{transform:rotateX(48deg) rotateY(-38deg) rotateZ(0)}to{transform:rotateX(48deg) rotateY(-38deg) rotateZ(360deg)}}
body[data-state=think] .g2{animation-duration:2.2s}
body[data-state=think] .g3{animation-duration:3s}
body[data-state=think] .g4{animation-duration:3.8s}
body[data-state=speak] .g2{animation-duration:6s}
body[data-state=speak] .g3{animation-duration:8s}
body[data-state=listen] .g2,body[data-state=listen] .g3,body[data-state=listen] .g4{animation-duration:5s}

/* Sol quadrille qui fuit vers l'horizon : donne la profondeur de la scene. */
.floor{position:absolute;left:-35%;right:-35%;bottom:-4%;height:44%;transform:perspective(520px) rotateX(74deg);transform-origin:50% 100%;overflow:hidden;opacity:.34;pointer-events:none;-webkit-mask-image:linear-gradient(to top,#000 10%,transparent 92%);mask-image:linear-gradient(to top,#000 10%,transparent 92%)}
.floor i{position:absolute;left:0;right:0;top:-44px;bottom:0;background-image:linear-gradient(var(--cyan-dim) 1px,transparent 1px),linear-gradient(90deg,var(--cyan-dim) 1px,transparent 1px);background-size:44px 44px;animation:floor-run 2.6s linear infinite}
@keyframes floor-run{to{transform:translateY(44px)}}
body[data-state=think] .floor i{animation-duration:.9s}
.core-wrap,.hero-text,.sys{position:relative;z-index:1}
#pSpark{display:block;width:100%;height:14px;margin-top:3px;fill:none;stroke:var(--cyan);stroke-width:1;opacity:.8}
/* L'ecoute se voit maintenant dans le coeur lui-meme : plus de voile plein ecran. */
#listen{display:none!important}
body[data-state=listen] #hero #caption{color:var(--gold)}

/* ================= hologrammes par sujet, panneaux en volume, salle de controle, demarrage ================= */
/* ---------- modules en mode hologramme : ils affichent les valeurs du sujet */
.pod .psub{display:none}
body.scene .pod .psub{display:block;font:400 9.5px var(--mono);letter-spacing:.06em;color:rgba(223,246,255,.55);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
body.scene .pod > span:not(.psub),body.scene #pSpark{display:none}
body.scene .pod{opacity:1;box-shadow:inset 0 0 0 1px var(--cyan-dim),0 0 18px rgba(79,216,255,.16)}
body.scene .pod.void{opacity:0;pointer-events:none}
.gyro{transition:opacity .6s}
body.scene .gyro{opacity:.22}
body.scene .orbit{opacity:.5}
#sceneTitle{position:absolute;left:50%;top:-2%;transform:translateX(-50%) translateZ(30px);font:400 10px var(--mono);letter-spacing:.22em;color:var(--white);white-space:nowrap;padding:3px 10px 4px;border-bottom:1px solid var(--cyan);opacity:0;transition:opacity .4s;pointer-events:none;max-width:44%;overflow:hidden;text-overflow:ellipsis}
body.scene #sceneTitle,body.control #sceneTitle{opacity:1}
body.control #sceneTitle{max-width:none;top:auto;bottom:-3%}

/* ---------- panneau flottant : une ligne, puis il se deploie */
#holoPanel{position:absolute;left:4%;right:4%;top:5%;z-index:6;max-height:88%;display:flex;flex-direction:column;transform-origin:50% 40%;pointer-events:none;opacity:0}
#holoPanel[hidden]{display:none}
#holoPanel.on{pointer-events:auto;animation:hp-open .6s cubic-bezier(.3,.9,.2,1) both}
#holoPanel.off{animation:hp-close .34s ease-in both}
#holoPanel.fling{opacity:0;transition:translate .32s ease-in,rotate .32s ease-in,opacity .3s ease-in}
#holoPanel.drag{transition:none}
#holoPanel:not(.drag){transition:translate .25s ease,rotate .25s ease}
@keyframes hp-open{0%{opacity:0;transform:translateZ(0) scale(.02,.006)}22%{opacity:1;transform:translateZ(40px) scale(1,.006)}100%{opacity:1;transform:translateZ(70px) scale(1,1)}}
@keyframes hp-close{0%{opacity:1;transform:translateZ(70px) scale(1,1)}65%{opacity:1;transform:translateZ(40px) scale(1,.006)}100%{opacity:0;transform:translateZ(0) scale(.02,.006)}}
#hpCard{position:relative;display:flex;flex-direction:column;min-height:0;clip-path:polygon(0 0,calc(100% - 18px) 0,100% 18px,100% 100%,18px 100%,0 calc(100% - 18px));background:linear-gradient(160deg,rgba(10,30,44,.96),rgba(3,10,16,.97));box-shadow:inset 0 0 0 1px var(--cyan),inset 0 0 40px rgba(79,216,255,.12)}
#hpCard::before{content:"";position:absolute;left:0;right:0;top:0;height:2px;background:linear-gradient(90deg,transparent,var(--white),transparent);z-index:2}
#hpCard::after{content:"";position:absolute;left:0;right:0;top:0;height:30%;background:linear-gradient(to bottom,transparent,rgba(143,244,255,.16));pointer-events:none;opacity:0}
#holoPanel.on #hpCard::after{animation:hp-scan .9s ease-out .35s 1}
@keyframes hp-scan{0%{opacity:1;transform:translateY(-100%)}100%{opacity:0;transform:translateY(340%)}}
.hp-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px 7px 16px;border-bottom:1px solid var(--faint);flex:none}
.hp-head span{font:400 10px var(--mono);letter-spacing:.26em;color:var(--cyan)}
.hp-head button{background:none;border:1px solid var(--cyan-dim);color:var(--cyan);width:30px;height:30px;font-size:18px;line-height:1;clip-path:polygon(0 0,calc(100% - 7px) 0,100% 7px,100% 100%,7px 100%,0 calc(100% - 7px))}
.hp-body{overflow-y:auto;min-height:0;padding:4px 4px 10px;scrollbar-width:none}
.hp-body::-webkit-scrollbar{display:none}
.hp-body .panel{background:none!important;box-shadow:none!important;clip-path:none;animation:none;padding:8px 12px}
#holoPanel.on .hp-body .panel > *{animation:hp-in .34s ease both;animation-delay:calc(.42s + var(--i,0) * 45ms)}
@keyframes hp-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
.hp-media{display:block;width:100%;max-height:46vh;object-fit:contain;background:#000}
.hp-body .fz-actions{padding:10px 8px 2px}
/* Le coeur recule quand un panneau vient au premier plan. */
.core-wrap{transition:scale .5s cubic-bezier(.2,.8,.2,1),opacity .5s}
body.paneled .core-wrap{scale:.8;opacity:.28}
body.paneled .hero-text{opacity:.25;transition:opacity .4s}

/* ---------- salle de controle */
#ctl{position:absolute;inset:0;z-index:4;display:none}
#ctlLinks{position:absolute;inset:0;width:100%;height:100%;z-index:3;display:none;pointer-events:none;fill:none}
body.control #ctl,body.control #ctlLinks{display:block}
#ctlLinks line{stroke:var(--cyan);stroke-width:1;opacity:.5;stroke-dasharray:1;stroke-dashoffset:1}
#ctlLinks.in line{stroke-dashoffset:0;transition:stroke-dashoffset .5s ease}
#ctlLinks line[data-state=off]{stroke:var(--red)}
#ctlLinks line[data-state=warn]{stroke:var(--gold)}
#ctlLinks line[data-state=unknown]{stroke:rgba(223,246,255,.35);stroke-dasharray:.02 .03}
.ctl-node{position:absolute;padding:8px 10px 9px 14px;clip-path:polygon(0 0,calc(100% - 10px) 0,100% 10px,100% 100%,10px 100%,0 calc(100% - 10px));background:linear-gradient(150deg,rgba(10,32,46,.97),rgba(3,10,16,.97));box-shadow:inset 0 0 0 1px var(--cyan-dim),inset 3px 0 0 var(--cyan);opacity:0;transform:translate(var(--fx,0),var(--fy,0)) scale(.25);transition:transform .55s cubic-bezier(.2,.9,.2,1.1),opacity .3s}
.ctl-node.in{opacity:1;transform:none}
.ctl-node small{display:block;font:400 9px var(--mono);letter-spacing:.24em;color:rgba(79,216,255,.8)}
.ctl-node b{display:block;font:600 17px/1.15 var(--sans);letter-spacing:.03em;color:var(--white);margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ctl-lines span{display:block;font:400 9.5px/1.45 var(--mono);letter-spacing:.05em;color:rgba(223,246,255,.55);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ctl-node[data-state=off]{box-shadow:inset 0 0 0 1px rgba(255,77,94,.5),inset 3px 0 0 var(--red)}
.ctl-node[data-state=off] b{color:var(--red)}
.ctl-node[data-state=warn]{box-shadow:inset 0 0 0 1px rgba(255,176,0,.5),inset 3px 0 0 var(--gold)}
.ctl-node[data-state=warn] b{color:var(--gold)}
.ctl-node[data-state=unknown]{box-shadow:inset 0 0 0 1px rgba(223,246,255,.2),inset 3px 0 0 rgba(223,246,255,.4)}
.ctl-node[data-state=unknown] b{color:rgba(223,246,255,.6)}
#ctlClose{position:absolute;right:10px;top:10px;z-index:5;display:none;background:rgba(3,10,16,.8);border:1px solid var(--cyan-dim);color:var(--cyan);font:400 10px var(--mono);letter-spacing:.14em;padding:6px 10px}
body.control #sceneTitle{pointer-events:auto;border:1px solid var(--cyan-dim);background:rgba(3,10,16,.85);padding:6px 12px}
body.control #deck,body.control #form,body.control #convo,body.control #notice,body.control .hero-text,body.control .sys,body.control .pod,body.control .links,body.control .floor{display:none!important}
body.control #app{grid-template-columns:100%!important;grid-template-rows:auto minmax(0,1fr)!important;grid-template-areas:"stage" "hero"!important}
body.control #hero{border:none}
body.control[data-posture=tabletop] #app{grid-template-rows:var(--hinge-y) minmax(0,1fr)!important;grid-template-areas:"hero" "."!important}
body.control .core-wrap{width:min(62vw,38vh,340px)!important}

/* ---------- sequence de demarrage : verifications reelles */
#bootseq{position:fixed;inset:0;z-index:60;background:radial-gradient(circle at 50% 30%,rgba(79,216,255,.1),var(--bg) 60%),var(--bg);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;transition:opacity .45s ease}
#bootseq.out{opacity:0;pointer-events:none}
.bs-core{position:relative;width:min(40vw,24vh,170px);aspect-ratio:1;flex:none}
#bsring{position:absolute;inset:0;width:100%;height:100%;fill:none;overflow:visible}
#bsring circle{stroke:var(--cyan-dim);stroke-width:.5}
#bsring path{stroke:rgba(79,216,255,.18);stroke-width:3;transition:stroke .25s}
#bsring path[data-tone=ok]{stroke:var(--cyan);filter:drop-shadow(0 0 3px var(--cyan))}
#bsring path[data-tone=warn]{stroke:var(--gold)}
#bsring path[data-tone=bad]{stroke:var(--red)}
#bscount{position:absolute;inset:0;display:grid;place-items:center;font:400 13px var(--mono);letter-spacing:.14em;color:var(--white)}
.bs-title{font:700 19px var(--sans);letter-spacing:.42em;color:var(--cyan);margin-right:-.42em}
#bslist{width:min(100%,400px);display:flex;flex-direction:column;gap:5px;min-height:13.4em}
.bs-row{display:flex;align-items:baseline;gap:8px;font:400 11px var(--mono);letter-spacing:.12em;color:rgba(223,246,255,.6);animation:hp-in .22s ease both}
.bs-row i{flex:1;border-bottom:1px dotted rgba(79,216,255,.25);transform:translateY(-3px)}
.bs-row b{font-weight:400;color:rgba(223,246,255,.45)}
.bs-row[data-tone=ok] b{color:var(--cyan)}
.bs-row[data-tone=warn] b{color:var(--gold)}
.bs-row[data-tone=bad] b{color:var(--red)}
#bsfinal{min-height:1.4em;font:400 12px var(--mono);letter-spacing:.2em;text-align:center;color:var(--white);opacity:0;transition:opacity .3s}
#bootseq.ready #bsfinal{opacity:1}
#bsfinal[data-tone=warn]{color:var(--gold)}
#bsfinal[data-tone=bad]{color:var(--red)}
.hp-body .panel h3{display:none}

#itsme{align-self:center;margin:2px 0 4px;border:1px solid var(--gold);background:rgba(255,176,0,.12);color:var(--gold);padding:12px 22px;font:600 13px var(--mono);letter-spacing:.14em;pointer-events:auto}
#itsme[hidden]{display:none}
#hero #caption.warn{color:var(--gold)}

/* ---------- demarrage */
.boot{position:fixed;inset:0;z-index:30;display:grid;place-items:center;pointer-events:none;background:var(--bg);animation:boot-out 2.2s ease forwards}
.boot svg{width:min(60vw,300px);fill:none;stroke:var(--cyan)}
.boot circle{stroke-dasharray:1;stroke-dashoffset:1;animation:draw 1s cubic-bezier(.6,0,.2,1) forwards}
.boot circle+circle{stroke:var(--gold);animation-delay:.18s}
.boot circle+circle+circle{stroke:var(--cyan);animation-delay:.36s}
@keyframes draw{to{stroke-dashoffset:0}}
@keyframes boot-out{0%,70%{opacity:1}100%{opacity:0;visibility:hidden}}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}.boot{display:none}}
</style>
</head>
<body data-status="idle" data-online="true" data-posture="flat" data-listen="false" data-speak="false">
<div class="bg-hud" aria-hidden="true">
  <div class="ring r1"><svg viewBox="0 0 200 200"><circle cx="100" cy="100" r="96" stroke-dasharray="1 4"/><circle cx="100" cy="100" r="90" stroke-width=".4"/><path d="M100 2v8M100 190v8M2 100h8M190 100h8" stroke-width="1.2"/></svg></div>
  <div class="ring r2"><svg viewBox="0 0 200 200"><circle cx="100" cy="100" r="78" stroke-dasharray="18 6" stroke-width=".8"/></svg></div>
</div>
<div class="hud" aria-hidden="true"><div class="hud-radar"></div><div class="hud-hex"></div><div class="hud-scan"></div><div class="hud-stream l" id="streamL"></div><div class="hud-stream r" id="streamR"></div><i class="hud-corner tl"></i><i class="hud-corner tr"></i><i class="hud-corner bl"></i><i class="hud-corner br"></i></div>
<div class="fx-scan" aria-hidden="true"></div><div id="spine" aria-hidden="true"></div>
<div id="bootseq"><div class="bs-core"><svg id="bsring" viewBox="0 0 100 100"><circle cx="50" cy="50" r="36"/></svg><div id="bscount"></div></div><div class="bs-title">J.A.R.V.I.S.</div><div id="bslist"></div><div id="bsfinal"></div></div>

<div id="app">
  <section id="stage">
    <div class="reactor" data-reactor></div>
    <div class="titles">
      <div class="brand">J.A.R.V.I.S.</div>
      <div id="line">Connexion...</div>
      <div class="telemetry"><span id="tclock">--:--:--</span><span id="tlink">LIAISON</span><span id="tmode">SYSTEME</span></div>
    </div>
    <button type="button" class="icon" id="journalBtn" aria-label="Journal">&#9776;<em id="jcount" hidden>0</em></button>
    <button type="button" class="icon" id="gear" aria-label="Reglages">&#9881;</button>
  </section>
  <section id="hero">
    <div class="floor" aria-hidden="true"><i></i></div>
    <div class="core-wrap">
      <div class="orbit o1"><i></i></div><div class="orbit o2"><i></i></div><div class="orbit o3"></div>
      <svg class="links" viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M22 20L40 40M78 20L60 40M22 80L40 60M78 80L60 60"/></svg>
      <div class="holo3d" id="heroCore">
        <canvas id="orb"></canvas>
        <div class="gyro">
          <div class="g g1"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="49" stroke-width=".5" stroke-dasharray=".5 2.07" opacity=".7"/><path class="hot" d="M50 4a46 46 0 0 1 32.5 13.5" stroke-width="1.6"/><path class="hot" d="M50 96a46 46 0 0 1-32.5-13.5" stroke-width="1.6"/><path d="M50 0v5M50 95v5M0 50h5M95 50h5" stroke-width=".8"/></svg></div>
          <div class="g g2"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="47" stroke-width="1.2" stroke-dasharray="24 7" opacity=".85"/><path class="hot" d="M50 3a47 47 0 0 1 23.5 6.3" stroke-width="2.2"/></svg></div>
          <div class="g g3"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="47" stroke-width=".7" opacity=".7"/><circle class="node" cx="50" cy="3" r="1.8"/><circle class="node" cx="50" cy="97" r="1.8"/><circle class="node" cx="3" cy="50" r="1.2"/><circle class="node" cx="97" cy="50" r="1.2"/></svg></div>
          <div class="g g4"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="47" stroke-width="1" stroke-dasharray="3 3.15" opacity=".75"/><path class="hot" d="M3 50a47 47 0 0 1 6.3-23.5" stroke-width="2"/></svg></div>
        </div>
      </div>
      <div class="pod p1"><small>HEURE</small><b id="pTime">--:--</b><span id="pDate"></span><span class="psub"></span></div>
      <div class="pod p2"><small>BATTERIE</small><b id="pBatt">--</b><span class="pbar"><i id="pBattBar"></i></span><span class="psub"></span></div>
      <div class="pod p3"><small>LIAISON PC</small><b id="pLink">--</b><span id="pLinkSub"></span><svg id="pSpark" viewBox="0 0 60 14" preserveAspectRatio="none"><polyline id="pSparkLine" points=""/></svg><span class="psub"></span></div>
      <div class="pod p4"><small id="pFourLbl">CERVEAU</small><b id="pFour">--</b><span id="pFourSub"></span><span class="psub"></span></div>
      <div id="sceneTitle"></div>
    </div>
    <div class="hero-text">
      <div id="said"></div>
      <div id="caption" class="dim"></div>
      <button type="button" id="itsme" hidden>C'EST MOI &#9656; EXECUTER</button>
      <button type="button" id="talk"><span>&#9673;</span> PARLER</button>
    </div>
    <div class="sys"><div id="syslog"></div><div id="sysid"></div></div>
    <svg id="ctlLinks" aria-hidden="true"></svg><div id="ctl"></div><button type="button" id="ctlClose">FERMER</button>
    <div id="holoPanel" hidden><div id="hpCard"></div></div>
  </section>
  <div id="notice">
    <div class="banner off" id="offline" hidden><span>Liaison avec le PC perdue, reconnexion...</span></div>
    <div class="banner" id="upd" hidden><span id="updtxt">Mise a jour disponible.</span><button type="button" id="updgo">INSTALLER</button></div>
    <div class="banner" id="nonative" hidden><span>Page ouverte hors de l'appli : la voix et le mot « Jarvis » ne fonctionnent que dans l'appli JARVIS.</span></div>
  </div>
  <section id="convo">
    <div id="convoHead"><b>JOURNAL DE BORD</b><button type="button" id="journalClose">FERMER</button></div>
    <div id="log"></div>
  </section>
  <nav id="deck"></nav>
  <form id="form">
    <div id="attachbar" hidden><img id="attimg" alt=""><span>Photo jointe. Dites « Jarvis », puis ce qu'il faut en faire, ou ecrivez-le.</span><button type="button" id="attx" aria-label="Retirer la photo">&#10005;</button></div>
    <button type="button" class="round" id="attach" aria-label="Joindre une photo">+</button>
    <input id="input" placeholder="Votre ordre, monsieur ?" autocomplete="off" enterkeyhint="send">
    <button type="button" class="round" id="mic" aria-label="Parler">&#9673;</button>
    <button type="submit" class="round" aria-label="Envoyer">&#10148;</button>
  </form>
</div>

<div id="awaken" aria-hidden="true"><div class="aw-grid"></div><div class="aw-scan"></div><div class="aw-rings"><svg class="a1" viewBox="0 0 100 100"><circle cx="50" cy="50" r="49" stroke="#35e8ff" stroke-width=".5" stroke-dasharray="1 2.4"/></svg><svg class="a2" viewBox="0 0 100 100"><circle cx="50" cy="50" r="43" stroke="#35e8ff" stroke-width="1.4" stroke-dasharray="30 8 6 8"/></svg><svg class="a3" viewBox="0 0 100 100"><path d="M50 14a36 36 0 0 1 31.2 18" stroke="#ffc75a" stroke-width="3"/><path d="M50 86a36 36 0 0 1-31.2-18" stroke="#ffc75a" stroke-width="3"/><path d="M14 50a36 36 0 0 1 4.8-18" stroke="#ffc75a" stroke-width="3"/></svg><svg class="a4" viewBox="0 0 100 100"><circle cx="50" cy="50" r="28" stroke="#35e8ff" stroke-width=".8"/><path d="M50 18v6M50 76v6M18 50h6M76 50h6" stroke="#35e8ff" stroke-width="1"/></svg><div class="aw-core"></div></div><div class="aw-name">J.A.R.V.I.S.</div><div class="aw-sub">A VOTRE ECOUTE, MONSIEUR</div></div>
<div id="listen"><div class="reactor" data-reactor></div><div id="heard" class="hint">JE VOUS ECOUTE, MONSIEUR</div></div>

<input type="file" id="forgepick" accept="image/*" hidden>
<input type="file" id="letterpick" accept="image/*" capture="environment" hidden>

<div class="sheet" id="settings" hidden>
  <div class="head"><h2>REGLAGES</h2><button type="button" class="close" data-close>FERMER</button></div>
  <div class="row"><div><b>Ecoute « Jarvis »</b><small id="wakeinfo">Dites « Jarvis » a tout moment, meme ecran eteint. Detection sur le telephone, rien ne part tant que le mot n'est pas dit.</small></div><button type="button" class="switch" id="swake" aria-pressed="false"></button></div>
  <div class="row" id="earrow" hidden><div><b>Transcription sur le telephone</b><small id="earinfo">Le telephone transcrit lui-meme vos phrases : plus rapide et plus juste que par le PC.</small></div><button type="button" class="switch" id="sear" aria-pressed="false"></button></div>
  <div class="row" id="eargetrow" hidden><div><b id="eargetname">Modele de transcription</b><small id="eargetinfo">A telecharger une fois, directement par le telephone.</small></div><button type="button" class="go" id="searget">TELECHARGER</button></div>
  <div class="row"><div><b>Ouvrir JARVIS a chaque appel</b><small id="sopeninfo">Au mot « Jarvis », l'appli s'ouvre avec son animation, meme ecran eteint. Telephone verrouille : seul le reacteur s'affiche, jamais la conversation.</small></div><button type="button" class="switch" id="sopen" aria-pressed="false"></button></div>
  <div class="row"><div><b>Sons d'interface</b><small>Petits sons tres brefs a l'ecoute, a la reception d'un ordre, a la fin d'une creation, en cas d'erreur. Baisses quand JARVIS parle.</small></div><button type="button" class="switch" id="ssfx" aria-pressed="true"></button></div>
  <div class="row"><div><b>Voix sur le telephone</b><small>JARVIS repond avec sa voix du PC, identique a l'ordinateur.</small></div><button type="button" class="switch" id="svoice" aria-pressed="false"></button></div>
  <div class="row"><div><b>Bulle flottante</b><small>Le reacteur reste par-dessus les autres applis : toucher pour parler, appui long pour ouvrir.</small></div><button type="button" class="switch" id="sbubble" aria-pressed="false"></button></div>
  <div class="row" id="batrow"><div><b>Rester actif en arriere-plan</b><small>Evite que le telephone coupe l'ecoute pour economiser la batterie.</small></div><button type="button" class="go" id="sbattery">AUTORISER</button></div>
  <h2 style="margin-top:10px">SECURITE</h2>
  <div class="row"><div><b>Mon empreinte vocale</b><small id="voiceinfo">Touchez le bouton : JARVIS affiche cinq phrases a lire a voix haute, l'une apres l'autre. Une minute, au calme.</small></div><button type="button" class="go" id="senroll">ENREGISTRER</button></div>
  <div class="row"><div><b>Verrou vocal</b><small>Apres « Jarvis », seule votre voix est obeie. Si elle n'est pas reconnue (voiture, bruit), touchez C'EST MOI : l'ordre part et JARVIS retient cette voix. Lecture, volume et lampe restent ouverts a tous.</small></div><button type="button" class="switch" id="svlock" aria-pressed="false"></button></div>
  <div class="row" id="vrefsrow" hidden><div><b>Voix apprises</b><small id="vrefsinfo"></small></div><button type="button" class="go" id="svforget">OUBLIER</button></div>
  <div class="row" id="vresetrow"><div><b>Effacer mon empreinte</b><small>Pour recommencer l'enregistrement.</small></div><button type="button" class="go" id="svreset">EFFACER</button></div>
  <h2 style="margin-top:10px">CONTEXTE</h2>
  <div class="row"><div><b>Voiture</b><small id="carinfo">En voiture (Bluetooth de la Tesla), JARVIS repond en une phrase et lit vos messages.</small></div><button type="button" class="go" id="scar">CETTE VOITURE</button></div>
  <div class="row" id="btrow"><div><b>Bluetooth</b><small>Necessaire pour reconnaitre la voiture.</small></div><button type="button" class="go" id="sbt">AUTORISER</button></div>
  <div class="row"><div><b>Maison</b><small id="homeinfo">Au retour sur le Wi-Fi de la maison : sentinelle coupee et routine « arrivee maison », sans un mot.</small></div><button type="button" class="go" id="shome">CE WI-FI</button></div>
  <div class="row"><div><b>Lire mes messages en voiture</b><small>Les messages recus sont lus a voix haute, seulement en mode voiture.</small></div><button type="button" class="switch" id="sread" aria-pressed="false"></button></div>
  <div class="row"><div><b>Annoncer les appels</b><small>« Monsieur, ... vous appelle », seulement si le telephone est en mode sonnerie. Repondez « Jarvis, decroche » ou « refuse ».</small></div><button type="button" class="switch" id="scalls" aria-pressed="false"></button></div>
  <div class="row"><div><b>Infos sur l'ecran de verrouillage</b><small>Prochain rendez-vous, colis, creation prete, etat du PC fixe.</small></div><button type="button" class="switch" id="sglance" aria-pressed="false"></button></div>
  <div class="row" id="pushrow" hidden><div><b>Notifications de JARVIS</b><small id="pushinfo">Alerte de la sentinelle, alarme, creation prete, remarques : elles s'affichent sur ce telephone, sans voix. JARVIS ne parle que pour repondre a une demande.</small></div><button type="button" class="go" id="spush">ESSAYER</button></div>
  <h2 style="margin-top:10px">PILOTAGE DU TELEPHONE</h2>
  <div class="row"><div><b>Controle des applis</b><small id="agentinfo">JARVIS lit l'ecran et agit dans les applis a votre demande (Tesla, Audible, WhatsApp...). A activer dans Accessibilite.</small></div><button type="button" class="go" id="sagent">ACTIVER</button></div>
  <div class="row"><div><b>Notifications et lecture</b><small id="notifinfo">Lire et repondre aux messages depuis leur notification, reprendre la lecture d'Audible ou Spotify.</small></div><button type="button" class="go" id="snotif">ACTIVER</button></div>
  <div class="row"><div><b>Appels et SMS directs</b><small id="callinfo">« Jarvis, appelle ... » ou « envoie un message a ... » : appel et SMS partent sans toucher l'ecran (apres votre confirmation).</small></div><button type="button" class="go" id="scall">AUTORISER</button></div>
  <div class="row"><div><b>Contacts et position</b><small>« Appelle maman », « ou suis-je ? » : JARVIS cherche le numero dans vos contacts et lit votre position (appli ouverte).</small></div><button type="button" class="go" id="sextra">AUTORISER</button></div>
  <div class="row" id="restrow"><div><b>Reglage grise ?</b><small>Android bloque l'accessibilite des applis installees hors Play Store : Infos de l'appli > menu ⋮ > « Autoriser les parametres restreints ».</small></div><button type="button" class="go" id="sinfo">INFOS APPLI</button></div>
  <h2 style="margin-top:10px">WIDGETS</h2>
  <div class="row" id="wold" hidden><div><b>Widgets de l'ecran d'accueil</b><small>Reacteur, Commandes et Tableau de bord arrivent avec la mise a jour de l'appli : touchez VERIFIER ET INSTALLER, plus bas.</small></div></div>
  <div id="wnew" hidden>
    <div class="row"><div><b>Poser un widget</b><small>Sur l'ecran d'accueil : le reacteur pour parler, vos commandes en un toucher, le tableau de bord (rendez-vous, colis, meteo, PC fixe, sentinelle), ou la barre avec la derniere reponse.</small></div></div>
    <div class="chips" id="wadd"><button type="button" class="go" data-w="orb">REACTEUR</button><button type="button" class="go" data-w="deck">COMMANDES</button><button type="button" class="go" data-w="board">TABLEAU DE BORD</button><button type="button" class="go" data-w="talk">PARLER</button></div>
    <div class="row" id="wlock" hidden><div><b>Sur l'ecran verrouille</b><small>Le widget « Ecran verrouille » montre le reacteur, l'etat de JARVIS et vos infos ; un toucher pour parler. Appui long sur l'ecran verrouille, puis Widgets : prenez JARVIS s'il y figure. Sinon Good Lock, module LockStar, pose n'importe quel widget sur l'ecran verrouille. Telephone verrouille, verrou vocal en service : la voix est verifiee meme apres un toucher, et un bouton attend le deverrouillage.</small></div><button type="button" class="go" id="wgl">GOOD LOCK</button></div>
    <div class="row"><div><b>Boutons du widget Commandes</b><small>Huit au plus. Un toucher lance la phrase comme si vous la disiez, sans ouvrir l'appli. Les quatre premiers restent quand le widget ne fait qu'une rangee.</small></div><button type="button" class="go" id="screset">REMETTRE</button></div>
    <div id="sclist"></div>
    <div class="scadd"><input id="scname" placeholder="Nom court (DODO)" maxlength="14" autocomplete="off"><input id="scsay" placeholder="Phrase dite a JARVIS (Protocole dodo)" maxlength="160" autocomplete="off"><button type="button" class="go" id="scadd">AJOUTER</button></div>
  </div>
  <h2 style="margin-top:10px">APPLI</h2>
  <div class="row"><div><b>Mise a jour</b><small id="ver">-</small></div><button type="button" class="go" id="supd">VERIFIER ET INSTALLER</button></div>
  <h2 style="margin-top:10px" id="notestitle">NOUVEAUTES</h2>
  <div id="notes"><small>Lecture des notes de mise a jour...</small></div>
</div>

<div class="sheet" id="enroll" hidden style="align-items:center;justify-content:center;text-align:center;gap:22px">
  <h2>EMPREINTE VOCALE</h2>
  <div id="enstep" style="font:600 13px ui-monospace,monospace;letter-spacing:.24em;color:var(--gold)">PHRASE 1 / 5</div>
  <div id="endots" style="display:flex;gap:10px"></div>
  <div id="enphrase" style="font-size:25px;line-height:1.4;max-width:620px;color:#e9fbff;text-shadow:0 0 16px rgba(53,232,255,.4);min-height:4.2em"></div>
  <div id="eninfo" style="font-size:14px;color:var(--muted);max-width:520px;min-height:2.8em">Lisez la phrase a voix haute, normalement, apres la vibration.</div>
  <button type="button" class="close" id="encancel">ANNULER</button>
</div>

<div class="sheet" id="todo" hidden>
  <div class="head"><h2>A FAIRE</h2><button type="button" class="close" data-close>FERMER</button></div>
  <div id="tdlist">Chargement...</div>
  <form id="tdform"><input id="tdtext" placeholder="Demain appeler monsieur X" autocomplete="off" enterkeyhint="send"><button type="submit" class="round" aria-label="Ajouter">&#10148;</button></form>
</div>

<div class="sheet" id="interp" hidden>
  <div class="head"><h2>INTERPRETE</h2><button type="button" class="close" data-close>FERMER</button></div>
  <div style="display:flex;gap:8px"><select id="ilang"></select><button type="button" class="go" id="iswap">&#8644;</button></div>
  <div id="idir"></div>
  <div id="iout">Tapez une phrase : je la traduis et la prononce.</div>
  <button type="button" class="go" id="ireplay" style="align-self:flex-start">REECOUTER</button>
  <form id="iform"><input id="itext" placeholder="Votre phrase" autocomplete="off" enterkeyhint="send"><button type="submit" class="round" aria-label="Traduire">&#10148;</button></form>
</div>

<div class="sheet" id="fixview" hidden style="background:#000">
  <div class="head"><h2>ECRANS DES PC</h2><button type="button" class="close" data-close>FERMER</button></div>
  <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:center"><img id="fiximg" alt="Ecran du PC fixe"></div>
  <div id="fixinfo" style="font-size:12px;color:var(--muted);text-align:center">Liaison...</div>
  <div id="pctabs" style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap"></div>
</div>

<div id="viewer" hidden><div id="vbody"></div><div id="vbar"></div></div>

<script>
(function () {
  var key = new URLSearchParams(location.search).get("k") || ""
  var q = "?k=" + encodeURIComponent(key)
  var N = window.JarvisNative || null
  var $ = function (id) { return document.getElementById(id) }
  var body = document.body, log = $("log"), input = $("input")
  var live = {}, forges = {}, status = "idle", model = "", nat = {}, online = true, lastAnswer = "", updMsg = "", lastAwaken = 0

  function el(tag, cls, text) {
    var n = document.createElement(tag)
    if (cls) n.className = cls
    if (text != null) n.textContent = String(text)
    return n
  }

  // Reacteur : meme dessin pour le bandeau et pour l'ecoute plein ecran.
  var BARS = ""
  for (var bi = 0; bi < 28; bi++) BARS += '<i style="transform:rotate(' + (bi * 360 / 28) + 'deg)"><b style="animation-delay:-' + ((bi * 37) % 50) / 100 + 's;animation-duration:' + (0.35 + ((bi * 13) % 30) / 100) + 's"></b></i>'
  var REACTOR = '<div class="bars">' + BARS + '</div><svg viewBox="0 0 100 100"><g class="rt"><circle cx="50" cy="50" r="49.5" stroke="#35e8ff" stroke-width="1.6" stroke-dasharray=".6 2.6" opacity=".55"/></g><g class="rs"><path d="M50 9a41 41 0 0 1 20.5 5.5" stroke="#ffc75a" stroke-width="1.6"/><path d="M85.5 29.5a41 41 0 0 1 0 41" stroke="#ffc75a" stroke-width="1.6"/><path d="M29.5 85.5a41 41 0 0 1-20.5-35.5" stroke="#ffc75a" stroke-width="1.6"/></g><g class="ra"><circle cx="50" cy="50" r="47" stroke="#35e8ff" stroke-width="1" stroke-dasharray="2 4" opacity=".7"/><path d="M50 3a47 47 0 0 1 40.7 23.5" stroke="#ffc75a" stroke-width="3"/><path d="M50 97a47 47 0 0 1-40.7-23.5" stroke="#ffc75a" stroke-width="3"/></g><g class="rb"><circle cx="50" cy="50" r="38" stroke="#35e8ff" stroke-width="2" stroke-dasharray="26 10" opacity=".6"/></g><circle cx="50" cy="50" r="30" stroke="#35e8ff" stroke-width=".6" opacity=".45"/></svg><div class="wave"></div><div class="wave"></div><div class="core"></div>'
  Array.prototype.forEach.call(document.querySelectorAll("[data-reactor]"), function (n) { n.innerHTML = REACTOR.replace(/#35e8ff/g, "currentColor") })
  // L'ecran de demarrage disparait meme si l'animation est suspendue.
  setTimeout(function () { var b = document.querySelector(".boot"); if (b) b.remove() }, 2400)

  // ---------- etat
  var LABELS = { idle: "En ligne", thinking: "Analyse en cours", speaking: "En ligne", listening: "En ligne", boot: "Demarrage", error: "Erreur" }
  function paintLine() {
    var parts = []
    if (!online) parts.push("Hors ligne")
    else parts.push(LABELS[status] || status)
    if (N) {
      if (nat.listening) parts = ["Ecoute"]
      else if (nat.speaking) parts = ["Parole"]
      if (nat.wake) {
        if (nat.model >= 0 && nat.model < 100) parts.push("modele vocal " + nat.model + " %")
        else if (nat.wakeError) parts.push(nat.wakeError)
        else if (nat.wakeReady) parts.push("« Jarvis » actif")
      }
    } else if (model) parts.push(model)
    $("line").textContent = parts.join(" · ")
  }
  function paintCaption() {
    var c = $("caption"), ph = nat.phase || "", confirm = false
    if (nat.listening) { c.textContent = nat.partial || "Je vous ecoute, monsieur."; c.className = nat.partial ? "" : "dim" }
    else if (ph === "refused") { c.textContent = nat.note || "Voix non reconnue : ordre non execute."; c.className = "warn"; confirm = !!nat.confirmable }
    else if (ph === "nothing") { c.textContent = "Je n'ai rien entendu, monsieur."; c.className = "dim" }
    else if (ph === "unlock") { c.textContent = "La commande partira au deverrouillage."; c.className = "warn" }
    else if (ph === "error") { c.textContent = nat.note || "Ordre non transmis."; c.className = "warn" }
    else if (ph === "local") { c.textContent = nat.note || "C'est fait."; c.className = "" }
    else if (status === "thinking") { c.textContent = "Analyse en cours..."; c.className = "dim" }
    else if (ph === "send" && !lastAnswer) { c.textContent = "Transmission au PC..."; c.className = "dim" }
    else if (lastAnswer) { $("itsme").hidden = true; typeOut(lastAnswer.length > 260 ? lastAnswer.slice(0, 257) + "..." : lastAnswer); return paintHeard() }
    else { c.textContent = N ? "Dites « Jarvis », ou touchez PARLER." : ""; c.className = "dim" }
    // Une reponse deja ecrite ne se retape pas quand elle revient a l'ecran.
    clearInterval(typer); typing = false
    $("itsme").hidden = !confirm
    // La phrase entendue s'affiche des la fin de l'ecoute, avant meme la reponse du PC.
    if (!pcSaid && (ph === "send" || ph === "refused" || ph === "local" || ph === "error") && nat.heard) $("said").textContent = nat.heard
    paintHeard()
  }
  // Nouvelle demande : l'echange precedent quitte l'ecran (il reste dans le journal).
  var turnAt = 0, turnOpen = false, wasListening = false, lastPhase = "", pcSaid = false
  function freshTurn() {
    turnOpen = true
    pcSaid = false
    lastAnswer = ""; typed = ""
    clearInterval(typer); typing = false
    $("said").textContent = ""
  }
  function paintHeard() {
    var h = $("heard")
    if (nat.partial) { h.textContent = nat.partial; h.className = "" } else { h.textContent = "JE VOUS ECOUTE, MONSIEUR"; h.className = "hint" }
  }

  // Sous-titre ecrit lettre par lettre (une seule fois par reponse).
  var typed = "", typer = null, typing = false
  function typeOut(text) {
    var c = $("caption")
    if (text === typed) { if (!typing) { c.textContent = text; c.className = "" } return }
    typed = text
    clearInterval(typer)
    typing = true
    c.className = "typing"
    var i = 0, step = Math.max(1, Math.round(text.length / 90))
    typer = setInterval(function () {
      i = Math.min(text.length, i + step)
      c.textContent = text.slice(0, i)
      if (i >= text.length) { clearInterval(typer); typing = false; c.className = "" }
    }, 22)
  }

  // ---------- Journal (ecran exterieur) : panneau coulissant et compteur
  var unread = 0
  function compact() { return window.innerWidth < 600 && body.dataset.posture !== "tabletop" }
  function journal(open) {
    if (open !== body.classList.contains("journal")) sfx(open ? "open" : "close")
    body.classList.toggle("journal", open)
    if (open) { unread = 0; $("jcount").hidden = true; requestAnimationFrame(function () { log.scrollTop = log.scrollHeight }) }
  }
  function notify(important) {
    if (!compact() || body.classList.contains("journal")) return
    if (important) { journal(true); return }
    unread++; $("jcount").textContent = String(unread); $("jcount").hidden = false
  }
  $("journalBtn").addEventListener("click", function () { journal(!body.classList.contains("journal")) })
  $("journalClose").addEventListener("click", function () { journal(false) })

  // ---------- modules autour du reacteur
  var forgeLive = null
  function pods() {
    // Hologramme en cours : les modules affichent ses valeurs, puis reviennent.
    if (scene.name !== "sphere") { if (Date.now() > scene.until) { setScene("sphere"); return } return }
    var d = new Date()
    $("pTime").textContent = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
    $("pDate").textContent = d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" }).toUpperCase()
    var b = nat.batteryLevel
    setVal($("pBatt"), b >= 0 ? b + " %" : "--")
    $("pBattBar").style.width = (b >= 0 ? b : 0) + "%"
    document.querySelector(".p2").className = "pod p2" + (b >= 0 && b < 15 ? " bad focus" : b >= 0 && b < 30 ? " warn" : "")
    setVal($("pLink"), online ? (latMs >= 0 ? latMs + " ms" : "ACTIVE") : "PERDUE")
    if (online !== lastOnline) { lastOnline = online; logLine(online ? "LIAISON ETABLIE" : "LIAISON PERDUE"); if (!online) sfx("error") }
    paintSysId()
    $("pLinkSub").textContent = status === "thinking" ? "ANALYSE EN COURS" : nat.agent ? "PILOTAGE ACTIF" : "TAILSCALE"
    document.querySelector(".p3").className = "pod p3" + (online ? "" : " bad focus")
    var p4 = document.querySelector(".p4")
    if (forgeLive) {
      $("pFourLbl").textContent = "ATELIER"
      $("pFour").textContent = forgeLive.status === "queued" ? "EN FILE" : Math.round((forgeLive.progress || 0) * 100) + " %"
      $("pFourSub").textContent = String(forgeLive.label || "").toUpperCase()
      p4.className = "pod p4 busy focus"
    } else {
      $("pFourLbl").textContent = "CERVEAU"
      $("pFour").textContent = ((model || "JARVIS").split("/").pop().split(" ")[0].replace(/-free$/i, "").replace(/^claude[- ]?/i, "").toUpperCase() || "CLAUDE").slice(0, 16)
      $("pFourSub").textContent = nat.wake ? "« JARVIS » ACTIF" : "ECOUTE COUPEE"
      p4.className = "pod p4"
    }
  }

  // ---------- sons d'interface : synthetises, tres brefs, sous le niveau de la voix
  var AC = null, bus = null, sfxOn = true
  try { sfxOn = localStorage.getItem("jv-sfx") !== "0" } catch (e) {}
  function audio() {
    if (!sfxOn) return null
    try {
      if (!AC) {
        AC = new (window.AudioContext || window.webkitAudioContext)()
        bus = AC.createGain(); bus.gain.value = 0.5; bus.connect(AC.destination)
      }
      if (AC.state === "suspended") AC.resume()
    } catch (e) { AC = null }
    return AC
  }
  // Une note : attaque de 6 ms, extinction douce, glissement de hauteur facultatif.
  function note(freq, at, dur, vol, to, type) {
    var o = AC.createOscillator(), g = AC.createGain(), t = AC.currentTime + at
    o.type = type || "sine"
    o.frequency.setValueAtTime(freq, t)
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(vol, t + 0.006)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    o.connect(g); g.connect(bus); o.start(t); o.stop(t + dur + 0.02)
  }
  var SFX = {
    wake: function () { note(1175, 0, 0.09, 0.2); note(1760, 0.085, 0.13, 0.18) },
    ack: function () { note(2093, 0, 0.045, 0.14) },
    tick: function () { note(1865, 0, 0.03, 0.06) },
    fail: function () { note(330, 0, 0.18, 0.13, 220) },
    ready: function () { note(1175, 0, 0.12, 0.13); note(1760, 0.11, 0.24, 0.13) },
    done: function () { note(1568, 0, 0.16, 0.14); note(2349, 0.02, 0.12, 0.05) },
    open: function () { note(420, 0, 0.24, 0.06, 980) },
    close: function () { note(900, 0, 0.2, 0.05, 380) },
    error: function () { note(659, 0, 0.12, 0.16); note(466, 0.13, 0.17, 0.16) },
    alert: function () { note(392, 0, 0.3, 0.3, 0, "triangle"); note(392, 0.42, 0.3, 0.3, 0, "triangle") },
    boot: function () {
      note(98, 0, 0.9, 0.12, 196)
      for (var i = 0; i < 6; i++) note(2093 + i * 180, 0.35 + i * 0.07, 0.035, 0.06)
      note(1175, 0.95, 0.12, 0.14); note(1760, 1.06, 0.22, 0.14)
    }
  }
  function sfx(name) { if (audio() && SFX[name]) { try { SFX[name]() } catch (e) {} } }

  // ---------- journal systeme : uniquement des evenements reels
  var sysLines = []
  function logLine(text) {
    var d = new Date()
    sysLines.push([d.toLocaleTimeString("fr-FR"), text])
    if (sysLines.length > 8) sysLines.shift()
    var box = $("syslog"); box.textContent = ""
    sysLines.forEach(function (l) { var row = el("div"); row.appendChild(el("b", "", l[0])); row.appendChild(document.createTextNode(l[1])); box.appendChild(row) })
  }
  var sysIdText = ""
  function paintSysId() {
    var p = body.dataset.posture
    var lines = [
      "JARVIS MOBILE " + (nat.version || "WEB"),
      "POSTURE " + (p === "tabletop" ? "POSE" : p === "book" ? "LIVRE" : nat.folded ? "PLIE" : "OUVERT"),
      "LIAISON " + (online ? "ETABLIE" : "PERDUE"),
      "CERVEAU " + ((model || "?").split("/").pop().split(" ")[0].toUpperCase()),
      "VERROU VOCAL " + (nat.voiceLock ? "ACTIF" : "INACTIF"),
      "PILOTAGE " + (nat.agent ? "ACTIF" : "INACTIF"),
      "SCENARIOS " + (nat.scenarios || 0)
    ]
    var text = lines.join("\n")
    if (text === sysIdText) return
    sysIdText = text
    var box = $("sysid"); box.textContent = ""
    lines.forEach(function (l) { box.appendChild(el("div", "", l)) })
  }

  // Valeur qui change : bref « decodage » (jamais en boucle, seulement au changement).
  var GLYPHS = "0123456789ABCDEF#%/"
  function setVal(node, text) {
    text = String(text)
    if (node.dataset.v === text) return
    var first = node.dataset.v === undefined
    node.dataset.v = text
    if (first || document.hidden) { node.textContent = text; return }
    var step = 0
    clearInterval(node._t)
    node._t = setInterval(function () {
      step++
      if (step >= 6) { clearInterval(node._t); node.textContent = text; return }
      var s = ""
      for (var i = 0; i < text.length; i++) s += i < step * text.length / 6 || text[i] === " " ? text[i] : GLYPHS[Math.floor(Math.random() * GLYPHS.length)]
      node.textContent = s
    }, 40)
  }

  // ---------- les cinq etats : repos, ecoute, reflexion, parole, alerte
  var state = "", alertUntil = 0, restTimer = null, lastOnline = true
  function applyState() {
    var s = Date.now() < alertUntil ? "alert" : nat.listening ? "listen" : nat.speaking ? "speak" : status === "thinking" || nat.phase === "send" ? "think" : "idle"
    if (s === state) return
    var prev = state
    state = s
    body.dataset.state = s
    body.classList.remove("rest"); orbStart()
    clearTimeout(restTimer)
    if (s === "idle") restTimer = setTimeout(function () { if (state === "idle") body.classList.add("rest") }, 8000)
    if (s === "listen") { sfx("wake"); logLine("ECOUTE") }
    else if (prev === "listen" && (nat.partial || nat.phase === "send" || nat.phase === "local")) { sfx("ack"); logLine("ORDRE RECU") }
    if (s === "think") logLine("ANALYSE EN COURS")
    if (s === "speak") logLine("REPONSE")
    if (bus && AC) bus.gain.setTargetAtTime(s === "speak" ? 0.1 : 0.5, AC.currentTime, 0.05)
  }
  function alertFor(ms) {
    alertUntil = Date.now() + ms
    applyState()
    setTimeout(applyState, ms + 60)
  }
  function stir() {
    if (!body.classList.contains("rest")) return
    body.classList.remove("rest"); orbStart()
    clearTimeout(restTimer)
    restTimer = setTimeout(function () { if (state === "idle") body.classList.add("rest") }, 8000)
  }
  document.addEventListener("touchstart", stir, { passive: true })
  // Entree choregraphiee du tableau de bord (au lancement et a chaque reveil).
  function arrive() {
    var w = document.querySelector(".core-wrap")
    w.classList.remove("arrive"); void w.offsetWidth; w.classList.add("arrive")
  }

  // ---------- coeur holographique : particules, hologrammes par sujet, spectre reactif a la voix
  // Les particules de la sphere se reassemblent pour dessiner le sujet dont on
  // parle (voiture, maison, tour du PC, globe). Modeles originaux, en fil de fer.
  var orb = $("orb"), ox = orb.getContext("2d")
  var NPTS = 300, PTS = [], SPHERE = [], rotY = 0, tiltCur = 0.38, amp = 0, ampT = 0, ampAt = 0, spec = null, specAt = 0, orbRun = false, orbLast = 0
  for (var pi = 0; pi < NPTS; pi++) {
    var py = 1 - 2 * (pi + 0.5) / NPTS, pr = Math.sqrt(1 - py * py), pth = pi * 2.399963
    SPHERE.push([Math.cos(pth) * pr, py, Math.sin(pth) * pr])
    PTS.push({ x: SPHERE[pi][0], y: SPHERE[pi][1], z: SPHERE[pi][2], tx: SPHERE[pi][0], ty: SPHERE[pi][1], tz: SPHERE[pi][2], ph: Math.random() * 6.283 })
  }

  // --- construction des modeles (coordonnees : x a droite, y vers le haut, z vers soi)
  function ring(cx, cy, cz, r, n, plane) {
    var p = []
    for (var i = 0; i <= n; i++) {
      var a = i / n * 6.2832
      p.push(plane === "x" ? [cx, cy + Math.sin(a) * r, cz + Math.cos(a) * r] : plane === "y" ? [cx + Math.cos(a) * r, cy, cz + Math.sin(a) * r] : [cx + Math.cos(a) * r, cy + Math.sin(a) * r, cz])
    }
    return p
  }
  function box(L, x0, x1, y0, y1, z0, z1, tag) {
    L.push({ p: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [x0, y0, z0]], tag: tag })
    L.push({ p: [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [x0, y1, z0]], tag: tag })
    ;[[x0, z0], [x1, z0], [x1, z1], [x0, z1]].forEach(function (c) { L.push({ p: [[c[0], y0, c[1]], [c[0], y1, c[1]]], tag: tag }) })
  }
  function rect(L, pts, tag, fill) { L.push({ p: pts.concat([pts[0]]), tag: tag, fill: fill }) }

  function carModel(active) {
    var L = [], W = 0.42
    // La caisse se resserre vers le toit.
    var wz = function (y) { return W - Math.max(0, y - 0.44) * 0.5 }
    var top = [[-0.98, 0.17], [-1, 0.3], [-0.97, 0.39], [-0.86, 0.43], [-0.78, 0.45], [-0.6, 0.54], [-0.4, 0.6], [-0.15, 0.635], [0.08, 0.62], [0.25, 0.54], [0.4, 0.45], [0.62, 0.41], [0.82, 0.37], [0.96, 0.31], [1, 0.24], [0.99, 0.16]]
    var low = [[0.82, 0.14]]
    var arch = function (cx) { for (var a = 0; a <= 8; a++) low.push([cx + 0.2 * Math.cos(a / 8 * Math.PI), 0.14 + 0.2 * Math.sin(a / 8 * Math.PI)]) }
    arch(0.6); low.push([0.38, 0.14], [-0.36, 0.14]); arch(-0.58); low.push([-0.8, 0.14])
    var prof = top.concat(low)
    ;[-1, 1].forEach(function (s) {
      L.push({ p: prof.concat([prof[0]]).map(function (q2) { return [q2[0], q2[1], s * wz(q2[1])] }) })
      L.push({ p: [[-0.78, 0.45, s * W], [0.4, 0.45, s * W]] })
      L.push({ p: [[-0.14, 0.45, s * W], [-0.16, 0.625, s * wz(0.625)]] })
      ;[[0.3, 0.45, 0.32, 0.2], [-0.14, 0.45, -0.14, 0.18], [-0.52, 0.45, -0.5, 0.3]].forEach(function (d) { L.push({ p: [[d[0], d[1], s * W], [d[2], d[3], s * W]], tag: "portes" }) })
      L.push({ p: [[0.32, 0.2, s * W], [-0.14, 0.18, s * W], [-0.5, 0.3, s * W]], tag: "portes" })
      ;[0.6, -0.58].forEach(function (cx) { L.push({ p: ring(cx, 0.15, s * 0.43, 0.15, 16) }); L.push({ p: ring(cx, 0.15, s * 0.43, 0.06, 8) }) })
    })
    ;[1, 2, 8, 10, 12, 13, 14].forEach(function (i) { L.push({ p: [[top[i][0], top[i][1], -wz(top[i][1])], [top[i][0], top[i][1], wz(top[i][1])]] }) })
    // Hayon (lunette comprise) : il pivote autour de sa charniere de toit quand le coffre est ouvert.
    var open = active.indexOf("coffre") >= 0, hx = -0.4, hy = 0.6, th = open ? -0.82 : 0
    var hatch = [[-0.97, 0.39], [-0.78, 0.45], [-0.4, 0.6]].map(function (q2) { var dx = q2[0] - hx, dy = q2[1] - hy; return [hx + dx * Math.cos(th) - dy * Math.sin(th), hy + dx * Math.sin(th) + dy * Math.cos(th), wz(q2[1])] })
    rect(L, [[hatch[0][0], hatch[0][1], -hatch[0][2]], [hatch[1][0], hatch[1][1], -hatch[1][2]], [hatch[2][0], hatch[2][1], -hatch[2][2]], [hatch[2][0], hatch[2][1], hatch[2][2]], [hatch[1][0], hatch[1][1], hatch[1][2]], [hatch[0][0], hatch[0][1], hatch[0][2]]], "coffre", true)
    L.push({ p: [[hatch[1][0], hatch[1][1], -hatch[1][2]], [hatch[1][0], hatch[1][1], hatch[1][2]]], tag: "coffre" })
    rect(L, [[-0.88, 0.33, W + 0.005], [-0.8, 0.33, W + 0.005], [-0.8, 0.39, W + 0.005], [-0.88, 0.39, W + 0.005]], "charge", true)
    // Batterie sous le plancher : dix cellules, allumees selon le niveau.
    rect(L, [[-0.36, 0.12, -0.34], [0.4, 0.12, -0.34], [0.4, 0.12, 0.34], [-0.36, 0.12, 0.34]], "pack")
    for (var c = 0; c < 10; c++) { var x = -0.36 + (c + 0.5) * 0.076; L.push({ p: [[x, 0.12, -0.34], [x, 0.12, 0.34]], cell: c }) }
    return { lines: L, cy: 0.34, scale: 1.6, tilt: -0.34, spin: 0.007 }
  }

  function houseModel() {
    var L = []
    box(L, -0.7, 0.7, 0, 0.5, -0.48, 0.48)
    L.push({ p: [[-0.7, 0.88, 0], [0.7, 0.88, 0]] })
    ;[-0.7, 0.7].forEach(function (x) { L.push({ p: [[x, 0.5, -0.48], [x, 0.88, 0], [x, 0.5, 0.48]] }) })
    var front = function (x0, x1, y0, y1, tag, bars) {
      rect(L, [[x0, y0, 0.485], [x1, y0, 0.485], [x1, y1, 0.485], [x0, y1, 0.485]], tag, true)
      if (bars) { L.push({ p: [[(x0 + x1) / 2, y0, 0.485], [(x0 + x1) / 2, y1, 0.485]], tag: tag }); L.push({ p: [[x0, (y0 + y1) / 2, 0.485], [x1, (y0 + y1) / 2, 0.485]], tag: tag }) }
    }
    front(-0.1, 0.12, 0, 0.32, "porte")
    front(-0.58, -0.26, 0.16, 0.38, "salon", true)
    front(0.3, 0.58, 0.16, 0.38, "chambre", true)
    rect(L, [[0.705, 0.18, -0.25], [0.705, 0.18, 0.2], [0.705, 0.38, 0.2], [0.705, 0.38, -0.25]], "cuisine", true)
    // Garage accole
    box(L, 0.7, 1.15, 0, 0.36, -0.4, 0.4, "garage")
    for (var g = 1; g < 4; g++) L.push({ p: [[0.76, g * 0.08, 0.405], [1.09, g * 0.08, 0.405]], tag: "garage" })
    // Cloture et portail
    L.push({ p: [[-0.95, 0.14, 0.98], [-0.2, 0.14, 0.98]] }); L.push({ p: [[0.25, 0.14, 0.98], [1.2, 0.14, 0.98]] })
    ;[-0.95, -0.58, -0.2, 0.25, 0.72, 1.2].forEach(function (x) { L.push({ p: [[x, 0, 0.98], [x, 0.18, 0.98]] }) })
    rect(L, [[-0.2, 0, 0.98], [0.25, 0, 0.98], [0.25, 0.16, 0.98], [-0.2, 0.16, 0.98]], "portail")
    for (var b = 1; b < 6; b++) L.push({ p: [[-0.2 + b * 0.075, 0, 0.98], [-0.2 + b * 0.075, 0.16, 0.98]], tag: "portail" })
    rect(L, [[-0.95, 0, -0.62], [1.2, 0, -0.62], [1.2, 0, 0.98], [-0.95, 0, 0.98]], "sol")
    return { lines: L, cx: 0.12, cy: 0.4, scale: 1.3, tilt: -0.36, spin: 0.006 }
  }

  function pcModel() {
    var L = [], fans = []
    box(L, -0.36, 0.36, 0, 1.1, -0.6, 0.6)
    ;[0.22, 0.55, 0.88].forEach(function (y) { L.push({ p: ring(0, y, 0.605, 0.15, 16), tag: "ventilateurs" }); fans.push([0, y, 0.605, 0.14, "z"]) })
    L.push({ p: ring(0, 0.84, -0.605, 0.13, 14), tag: "ventilateurs" }); fans.push([0, 0.84, -0.605, 0.12, "z"])
    box(L, -0.32, 0.22, 0.42, 0.5, -0.46, 0.36, "gpu")
    ;[-0.2, 0.08].forEach(function (z) { L.push({ p: ring(-0.05, 0.415, z, 0.1, 12, "y"), tag: "gpu" }); fans.push([-0.05, 0.415, z, 0.09, "y"]) })
    box(L, -0.3, -0.04, 0.68, 0.92, -0.3, 0, "cpu")
    rect(L, [[-0.345, 0.12, -0.56], [-0.345, 1.02, -0.56], [-0.345, 1.02, 0.34], [-0.345, 0.12, 0.34]], "carte")
    box(L, -0.33, 0.33, 0.02, 0.2, -0.56, -0.1, "alim")
    for (var r = 0; r < 4; r++) L.push({ p: [[-0.34, 0.6 + r * 0.03, 0.06], [-0.34, 0.9, 0.06 + r * 0.05]], tag: "memoire" })
    return { lines: L, fans: fans, cy: 0.55, scale: 1.2, tilt: -0.3, spin: 0.008 }
  }

  var LAND = null, landAsked = false
  function sph(lat, lon) { var f = lat * 0.0174533, l = lon * 0.0174533; return [Math.cos(f) * Math.sin(l), Math.sin(f), Math.cos(f) * Math.cos(l)] }
  function globeModel() {
    var L = []
    for (var lat = -60; lat <= 60; lat += 30) { var pp = []; for (var lo = 0; lo <= 360; lo += 10) pp.push(sph(lat, lo)); L.push({ p: pp, tag: "grille" }) }
    for (var lon = 0; lon < 360; lon += 30) { var pm = []; for (var la = -90; la <= 90; la += 10) pm.push(sph(la, lon)); L.push({ p: pm, tag: "grille" }) }
    if (LAND) LAND.forEach(function (flat) { var p2 = []; for (var i = 0; i + 1 < flat.length; i += 2) p2.push(sph(flat[i + 1], flat[i])); L.push({ p: p2, tag: "terre" }) })
    if (!LAND && !landAsked) {
      landAsked = true
      fetch("/land" + q).then(function (r) { return r.ok ? r.json() : [] }).then(function (d) { if (d && d.length) { LAND = d; if (scene.name === "globe") setScene("globe", scene.data, true) } }).catch(function () {})
    }
    return { lines: L, scale: 1.45, tilt: 0, spin: 0, globe: true }
  }

  // --- scene courante
  var distCur = 2.6
  var scene = { name: "sphere", dist: 2.6, lines: null, fans: null, tilt: 0.38, spin: 0, scale: 1, active: [], level: -1, data: null, mix: 0, until: 0, pin: null, globe: false }
  var SCENE_POD = { p1: "HEURE", p2: "BATTERIE", p3: "LIAISON PC" }
  function setScene(name, data, keep) {
    data = data || {}
    var m = name === "voiture" ? carModel(data.active || []) : name === "maison" ? houseModel() : name === "pc" ? pcModel() : name === "globe" ? globeModel() : null
    scene.name = m ? name : "sphere"
    scene.data = data
    scene.active = data.active || []
    scene.level = typeof data.level === "number" ? data.level : -1
    scene.until = m ? Date.now() + 50000 : 0
    scene.fans = m && m.fans || null
    scene.globe = !!(m && m.globe)
    scene.spin = m ? m.spin : 0
    scene.tilt = m ? m.tilt : 0.38
    scene.dist = m ? 2.6 * Math.max(1, (m.scale || 1) * 1.7) : 2.6
    scene.pin = scene.globe && typeof data.lat === "number" && typeof data.lon === "number" ? { v: sph(data.lat, data.lon), lat: data.lat, lon: data.lon } : null
    if (scene.pin) scene.tilt = -data.lat * 0.0174533 * 0.75
    if (!keep) scene.mix = 0
    if (m) {
      var cx = m.cx || 0, cy = m.cy || 0, sc = m.scale || 1, total = 0, segs = []
      // Passage en coordonnees d'ecran (y vers le bas), centrage et echelle.
      scene.lines = m.lines.map(function (l) {
        var p = l.p.map(function (v) { return [(v[0] - cx) * sc, -(v[1] - cy) * sc, v[2] * sc] })
        for (var i = 0; i + 1 < p.length; i++) { var d = Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1], p[i + 1][2] - p[i][2]); if (l.tag !== "grille" && l.tag !== "sol") { segs.push([p[i], p[i + 1], d]); total += d } }
        return { p: p, tag: l.tag, fill: l.fill, cell: l.cell }
      })
      if (scene.fans) scene.fans = scene.fans.map(function (f) { return [(f[0] - cx) * sc, -(f[1] - cy) * sc, f[2] * sc, f[3] * sc, f[4]] })
      // Les particules viennent se poser le long des aretes du modele.
      if ((scene.globe && !LAND) || !segs.length) for (var g = 0; g < NPTS; g++) { PTS[g].tx = SPHERE[g][0] * sc; PTS[g].ty = SPHERE[g][1] * sc; PTS[g].tz = SPHERE[g][2] * sc }
      else {
        var si = 0, acc = 0
        for (var k = 0; k < NPTS; k++) {
          var want = (k + 0.5) / NPTS * total
          while (si < segs.length - 1 && acc + segs[si][2] < want) { acc += segs[si][2]; si++ }
          var s = segs[si], f2 = s[2] > 0 ? (want - acc) / s[2] : 0
          PTS[k].tx = s[0][0] + (s[1][0] - s[0][0]) * f2; PTS[k].ty = s[0][1] + (s[1][1] - s[0][1]) * f2; PTS[k].tz = s[0][2] + (s[1][2] - s[0][2]) * f2
        }
      }
    } else {
      scene.lines = null
      for (var j = 0; j < NPTS; j++) { PTS[j].tx = SPHERE[j][0]; PTS[j].ty = SPHERE[j][1]; PTS[j].tz = SPHERE[j][2] }
    }
    body.classList.toggle("scene", !!m)
    $("sceneTitle").textContent = m ? String(data.title || name).toUpperCase() : ctlOpen ? "SALLE DE CONTROLE · FERMER \u00d7" : ""
    if (m) scenePods(); else restorePods()
    orbStart()
  }
  function scenePods() {
    var fields = scene.data && scene.data.fields || []
    for (var i = 0; i < 4; i++) {
      var pod = document.querySelector(".p" + (i + 1)), f = fields[i]
      pod.className = "pod p" + (i + 1) + (f ? (f.tone === "bad" ? " bad" : f.tone === "warn" ? " warn" : "") : " void")
      pod.querySelector("small").textContent = f ? f.k : ""
      var b = pod.querySelector("b"); b.textContent = f ? f.v : ""; delete b.dataset.v
      pod.querySelector(".psub").textContent = f && f.sub ? f.sub : ""
    }
  }
  function restorePods() {
    for (var i = 1; i <= 3; i++) document.querySelector(".p" + i + " small").textContent = SCENE_POD["p" + i]
    Array.prototype.forEach.call(document.querySelectorAll(".pod"), function (p) { p.classList.remove("void") })
    pods()
  }

  var tiltX = 0, tiltY = 0, tiltTX = 0, tiltTY = 0, tiltReal = false
  window.addEventListener("deviceorientation", function (e) {
    if (e.gamma == null) return
    tiltReal = true
    tiltTX = Math.max(-1, Math.min(1, e.gamma / 28))
    tiltTY = Math.max(-1, Math.min(1, (e.beta - 42) / 28))
  })
  function sizeOrb() {
    var r = orb.getBoundingClientRect(), d = Math.min(2, window.devicePixelRatio || 1)
    var w = Math.max(64, Math.round(r.width * d)), h = Math.max(64, Math.round(r.height * d))
    if (orb.width !== w || orb.height !== h) { orb.width = w; orb.height = h }
  }
  function drawOrb(now) {
    var t = now / 1000, W = orb.width, H = orb.height, cx = W / 2, cy = H / 2
    var col = state === "alert" ? [255, 77, 94] : state === "listen" ? [255, 176, 0] : [79, 216, 255]
    var rgb = col[0] + "," + col[1] + "," + col[2], hot = state === "listen" ? "255,214,120" : "242,253,255"
    var wire = !!scene.lines
    if (now - ampAt > 260) ampT = state === "speak" ? 0.3 + 0.22 * Math.sin(t * 9) * Math.sin(t * 3.1) : ampT * 0.9
    amp += (ampT - amp) * 0.28
    scene.mix += (1 - scene.mix) * 0.06
    tiltCur += (scene.tilt - tiltCur) * 0.07
    distCur += (scene.dist - distCur) * 0.08
    var R = W * 0.2 * (1 + amp * (wire ? 0.05 : 0.14)), d = W / 420
    ox.clearRect(0, 0, W, H)
    ox.globalCompositeOperation = "lighter"
    // Halo du coeur (plus discret derriere un modele)
    var g = ox.createRadialGradient(cx, cy, 0, cx, cy, R * 1.25)
    g.addColorStop(0, "rgba(255,255,255," + ((wire ? 0.12 : 0.5) + amp * 0.45) + ")")
    g.addColorStop(0.28, "rgba(" + rgb + "," + ((wire ? 0.16 : 0.42) + amp * 0.3) + ")")
    g.addColorStop(1, "rgba(" + rgb + ",0)")
    ox.fillStyle = g
    ox.beginPath(); ox.arc(cx, cy, R * 1.25, 0, 6.2832); ox.fill()
    // Rotation : libre pour la sphere, lente pour un modele, tournee vers le lieu pour le globe.
    if (scene.pin) { var want = -scene.pin.lon * 0.0174533 + 0.22 * Math.sin(t * 0.45), dr = want - rotY; dr = Math.atan2(Math.sin(dr), Math.cos(dr)); rotY += dr * 0.05 }
    else rotY += wire ? (scene.spin || 0.004) * (state === "think" ? 2.4 : 1) : (state === "think" ? 0.05 : state === "speak" ? 0.022 : state === "listen" ? 0.03 : 0.008)
    var cs = Math.cos(rotY), sn = Math.sin(rotY), ct = Math.cos(tiltCur), st = Math.sin(tiltCur)
    var proj = function (x, y, z, o) {
      var x1 = x * cs + z * sn, z1 = -x * sn + z * cs
      var y1 = y * ct - z1 * st; z1 = y * st + z1 * ct
      var per = distCur / (distCur - z1 * 0.9)
      o[0] = cx + x1 * R * per; o[1] = cy + y1 * R * per; o[2] = z1
      return o
    }
    var a = [0, 0, 0], b = [0, 0, 0]
    // Fil de fer du modele : devant net, derriere estompe, parties actives en blanc chaud.
    if (wire) {
      var front = new Path2D(), back = new Path2D(), lit = new Path2D(), fillp = new Path2D(), cells = Math.round(scene.level / 10), pulse = 0.6 + 0.4 * Math.sin(t * 5)
      for (var li = 0; li < scene.lines.length; li++) {
        var ln = scene.lines[li], pts = ln.p
        var isLit = (ln.tag && scene.active.indexOf(ln.tag) >= 0) || (ln.cell != null && scene.level >= 0 && ln.cell < cells)
        var soft = ln.tag === "grille" || ln.tag === "sol" || (ln.cell != null && !isLit)
        proj(pts[0][0], pts[0][1], pts[0][2], a)
        if (isLit && ln.fill) fillp.moveTo(a[0], a[1])
        for (var k = 1; k < pts.length; k++) {
          proj(pts[k][0], pts[k][1], pts[k][2], b)
          var path = isLit ? lit : (soft || (a[2] + b[2]) < (scene.globe ? 0 : -0.5)) ? back : front
          path.moveTo(a[0], a[1]); path.lineTo(b[0], b[1])
          if (isLit && ln.fill) fillp.lineTo(b[0], b[1])
          a[0] = b[0]; a[1] = b[1]; a[2] = b[2]
        }
      }
      // Ventilateurs : trois pales qui tournent, plus vite quand la charge monte.
      if (scene.fans) for (var fi = 0; fi < scene.fans.length; fi++) {
        var fn = scene.fans[fi], sp = t * (3 + (scene.level > 0 ? scene.level / 12 : 2)) + fi
        for (var bl = 0; bl < 3; bl++) {
          var an = sp + bl * 2.0944, ex = Math.cos(an) * fn[3], ey = Math.sin(an) * fn[3]
          proj(fn[0], fn[1], fn[2], a)
          if (fn[4] === "y") proj(fn[0] + ex, fn[1], fn[2] + ey, b); else proj(fn[0] + ex, fn[1] + ey, fn[2], b)
          front.moveTo(a[0], a[1]); front.lineTo(b[0], b[1])
        }
      }
      ox.lineCap = "round"; ox.lineJoin = "round"
      ox.lineWidth = d * 0.7; ox.strokeStyle = "rgba(" + rgb + "," + (0.2 * scene.mix) + ")"; ox.stroke(back)
      ox.lineWidth = d * 1.25; ox.strokeStyle = "rgba(" + rgb + "," + (0.85 * scene.mix) + ")"; ox.stroke(front)
      ox.fillStyle = "rgba(" + hot + "," + (0.22 * scene.mix * pulse) + ")"; ox.fill(fillp)
      ox.lineWidth = d * 2.2; ox.strokeStyle = "rgba(" + hot + "," + ((0.55 + 0.45 * pulse) * scene.mix) + ")"; ox.stroke(lit)
    }
    // Particules : elles glissent vers leur place (sphere ou aretes du modele)
    var jit = wire ? 0.06 : 0.42
    for (var i = 0; i < NPTS; i++) {
      var p = PTS[i]
      p.x += (p.tx - p.x) * 0.075; p.y += (p.ty - p.y) * 0.075; p.z += (p.tz - p.z) * 0.075
      var kk = 1 + amp * jit * (0.5 + 0.5 * Math.sin(p.ph + t * 7))
      proj(p.x * kk, p.y * kk, p.z * kk, a)
      var depth = Math.max(0, Math.min(1, (a[2] + 1.3) / 2.6)), s2 = d * (0.9 + 2.1 * depth) * (wire ? 0.8 : 1)
      ox.fillStyle = "rgba(" + (depth > 0.8 ? "235,252,255" : rgb) + "," + ((0.18 + 0.8 * depth) * (wire ? 0.75 : 1)) + ")"
      ox.fillRect(a[0] - s2 / 2, a[1] - s2 / 2, s2, s2)
    }
    // Sphere seule : trois meridiens
    if (!wire) {
      ox.lineWidth = d * 0.7
      ox.strokeStyle = "rgba(" + rgb + ",0.3)"
      for (var m = 0; m < 3; m++) {
        var ma = m * 1.047 + rotY * -0.4, mc = Math.cos(ma), ms = Math.sin(ma)
        ox.beginPath()
        for (var s3 = 0; s3 <= 48; s3++) {
          var ang2 = s3 / 48 * 6.2832
          proj(Math.cos(ang2) * mc * 1.02, Math.sin(ang2) * 1.02, Math.cos(ang2) * ms * 1.02, a)
          if (s3 === 0) ox.moveTo(a[0], a[1]); else ox.lineTo(a[0], a[1])
        }
        ox.stroke()
      }
    }
    // Globe : repere du lieu, avec son faisceau et son nom
    if (scene.pin) {
      var sc2 = 1.45, pv = scene.pin.v
      proj(pv[0] * sc2, -pv[1] * sc2, pv[2] * sc2, a)
      proj(pv[0] * sc2 * 1.32, -pv[1] * sc2 * 1.32, pv[2] * sc2 * 1.32, b)
      if (a[2] > -0.1) {
        var pr2 = d * (5 + 9 * ((t * 0.9) % 1))
        ox.strokeStyle = "rgba(" + hot + "," + (1 - (t * 0.9) % 1) * scene.mix + ")"; ox.lineWidth = d * 1.4
        ox.beginPath(); ox.arc(a[0], a[1], pr2, 0, 6.2832); ox.stroke()
        ox.strokeStyle = "rgba(" + hot + "," + 0.9 * scene.mix + ")"
        ox.beginPath(); ox.moveTo(a[0], a[1]); ox.lineTo(b[0], b[1]); ox.stroke()
        ox.fillStyle = "rgba(" + hot + "," + scene.mix + ")"
        ox.beginPath(); ox.arc(a[0], a[1], d * 2.6, 0, 6.2832); ox.fill()
        ox.font = Math.round(d * 11) + "px 'Share Tech Mono', monospace"
        ox.textAlign = b[0] > cx ? "left" : "right"
        ox.fillText(String(scene.data.title || "").toUpperCase(), b[0] + (b[0] > cx ? d * 5 : -d * 5), b[1] + d * 3)
      }
    }
    // Spectre circulaire : vraies bandes de frequences si l'appli les fournit
    var live = state === "speak" || state === "listen" || amp > 0.04
    var bars = 72, r0 = R * (wire ? 1.86 : 1.62), useSpec = spec && now - specAt < 400
    ox.lineCap = "round"
    for (var bi2 = 0; bi2 < bars; bi2++) {
      var v
      if (useSpec) { var idx = bi2 < bars / 2 ? bi2 : bars - 1 - bi2; v = spec[Math.floor(idx / (bars / 2) * spec.length)] || 0 }
      else v = live ? amp * (0.35 + 0.65 * Math.abs(Math.sin(bi2 * 1.71 + t * 7.3) * Math.sin(bi2 * 0.37 - t * 2.1))) : 0
      var len = R * (0.05 + v * 0.62), ang = bi2 / bars * 6.2832 - 1.5708
      ox.lineWidth = d * (live ? 2.2 : 1)
      ox.strokeStyle = "rgba(" + (v > 0.55 ? "242,253,255" : rgb) + "," + (live ? 0.35 + v * 0.65 : wire ? 0.12 : 0.22) + ")"
      ox.beginPath()
      ox.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0)
      ox.lineTo(cx + Math.cos(ang) * (r0 + len), cy + Math.sin(ang) * (r0 + len))
      ox.stroke()
    }
    ox.globalCompositeOperation = "source-over"
    // Profondeur : la scene s'incline avec le telephone (ou tres lentement toute seule).
    if (!tiltReal) { tiltTX = Math.sin(t * 0.31) * 0.35; tiltTY = Math.cos(t * 0.23) * 0.25 }
    tiltX += (tiltTX - tiltX) * 0.08; tiltY += (tiltTY - tiltY) * 0.08
    coreWrap.style.transform = "rotateY(" + (tiltX * 11).toFixed(2) + "deg) rotateX(" + (-tiltY * 8).toFixed(2) + "deg)"
  }
  var coreWrap = document.querySelector(".core-wrap")
  function orbLoop(now) {
    // Une erreur de dessin ne doit jamais figer le coeur.
    if (body.classList.contains("rest") || document.hidden) { orbRun = false; try { drawOrb(now) } catch (e) {} return }
    if (now - orbLast >= 33) { orbLast = now; try { drawOrb(now) } catch (e) {} }
    requestAnimationFrame(orbLoop)
  }
  function orbStart() { if (orbRun) return; orbRun = true; sizeOrb(); requestAnimationFrame(orbLoop) }
  window.addEventListener("resize", function () { sizeOrb(); orbStart(); if (ctlOpen) ctlLayout(false) })
  document.addEventListener("visibilitychange", orbStart)
  setTimeout(orbStart, 60)

  // ---------- hologrammes par sujet : declenchement
  function plain(s) { return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "") }
  // Sujet reconnu dans la demande : le coeur se transforme tout de suite, les
  // valeurs arrivent ensuite (mesures du PC, ou hologramme projete par JARVIS).
  function sceneFor(text) {
    var t = " " + plain(text) + " "
    if (/ (etat des systemes|salle de controle|diagnostic complet|tous les systemes) /.test(t)) return "controle"
    if (/ (tesla|voiture|coffre|autonomie|recharge) /.test(t)) return "voiture"
    if (/ (pc fixe|le fixe|carte graphique|gpu) /.test(t)) return "pc"
    if (/ (maison|lumieres?|portail|garage|chauffage|volets?) /.test(t)) return "maison"
    return ""
  }
  function lastCar() { try { return JSON.parse(localStorage.getItem("jv-car2") || "null") } catch (e) { return null } }
  function fieldsFrom(lines) {
    return (lines || []).slice(0, 4).map(function (l) {
      var m = /^(EN JEU|ACTIF DEPUIS|[A-Z0-9]+)\s*:?\s+(.*)$/.exec(l)
      if (!m) return { k: "ETAT", v: l }
      var parts = m[2].split(" · ")
      return { k: m[1], v: parts[0], sub: parts.slice(1).join(" · ") }
    })
  }
  function sceneFromSystems(name, id, title) {
    fetch("/systems" + q + "&fast=1").then(function (r) { return r.json() }).then(function (list) {
      var s = list.filter(function (x) { return x.id === id })[0]
      if (!s || scene.name !== name) return
      var fields = s.state === "ok" || s.state === "warn" ? fieldsFrom(s.lines) : [{ k: title, v: s.status, tone: s.state === "off" ? "bad" : "warn", sub: s.lines[0] || "" }]
      var gpu = /GPU .*· (\d+) %/.exec((s.lines || []).join(" | "))
      setScene(name, { title: title + " · " + s.status, fields: fields, level: gpu ? Number(gpu[1]) : -1, active: gpu && Number(gpu[1]) > 60 ? ["gpu", "ventilateurs"] : [] }, true)
    }).catch(function () {})
  }
  function topic(text) {
    var name = sceneFor(text)
    if (!name) return
    if (name === "controle") { openControl(); return }
    if (ctlOpen) closeControl()
    if (name === "voiture") {
      var c = lastCar()
      setScene("voiture", c ? { title: (c.title || "VOITURE") + " · RELEVE " + c.at, fields: c.fields, level: c.level, active: c.active } : { title: "VOITURE", fields: [{ k: "VOITURE", v: "LECTURE", sub: "EN ATTENTE DES DONNEES" }] })
    } else if (name === "pc") { setScene("pc", { title: "PC FIXE", fields: [{ k: "PC FIXE", v: "MESURE", sub: "INTERROGATION EN COURS" }] }); sceneFromSystems("pc", "fix", "PC FIXE") }
    else if (name === "maison") { setScene("maison", { title: "MAISON", fields: [{ k: "MAISON", v: "LECTURE", sub: "INTERROGATION EN COURS" }] }); sceneFromSystems("maison", "maison", "MAISON") }
    logLine("HOLOGRAMME " + name.toUpperCase())
  }
  // Hologramme projete par JARVIS, avec les valeurs qu'il vient de lire.
  function holoEvent(h) {
    if (!h) return
    if (h.scene === "controle") { openControl(); return }
    if (h.scene === "aucun") { closeControl(); setScene("sphere"); return }
    if (ctlOpen) closeControl()
    var same = scene.name === h.scene
    if (h.scene === "voiture") { try { localStorage.setItem("jv-car2", JSON.stringify({ at: stamp(), title: h.title, fields: h.fields, level: h.level, active: h.active })) } catch (e) {} }
    setScene(h.scene, h, same)
    if (!same) sfx("open")
    logLine("HOLOGRAMME " + String(h.title || h.scene).toUpperCase())
  }
  function globeScene(p) {
    if (typeof p.lat !== "number" || typeof p.lon !== "number") return
    var fields = [{ k: "LIEU", v: String(p.name || "").toUpperCase(), sub: [p.region, p.country].filter(Boolean).join(", ").toUpperCase() }]
    if (p.timezone) { try { fields.push({ k: "HEURE LOCALE", v: new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: p.timezone }).format(new Date()) }) } catch (e) {} }
    if (p.temp != null) fields.push({ k: "TEMPERATURE", v: p.temp + " °C", sub: String(p.condition || "").toUpperCase() })
    fields.push({ k: "POSITION", v: Math.abs(p.lat).toFixed(1) + "° " + (p.lat >= 0 ? "N" : "S"), sub: Math.abs(p.lon).toFixed(1) + "° " + (p.lon >= 0 ? "E" : "O") })
    if (ctlOpen) closeControl()
    setScene("globe", { title: p.name, lat: p.lat, lon: p.lon, fields: fields })
    sfx("open"); logLine("GLOBE : " + String(p.name || "").toUpperCase())
  }

  // ---------- panneau flottant : il se deploie depuis le coeur, se balaie pour le ranger
  var hp = $("holoPanel"), hpCard = $("hpCard"), hpTimer = null, hpOpen = false
  function floatNode(node, title) {
    hpCard.textContent = ""
    var head = el("div", "hp-head"); head.appendChild(el("span", "", title || "PROJECTION"))
    var x = el("button", "", "×"); x.type = "button"; x.setAttribute("aria-label", "Ranger"); x.addEventListener("click", function () { closeFloat() }); head.appendChild(x)
    hpCard.appendChild(head)
    var bodyBox = el("div", "hp-body"); bodyBox.appendChild(node); hpCard.appendChild(bodyBox)
    Array.prototype.forEach.call(node.children, function (c, i) { c.style.setProperty("--i", String(Math.min(i, 14))) })
    hp.style.translate = ""; hp.style.rotate = ""
    hp.hidden = false
    hp.className = ""; void hp.offsetWidth; hp.className = "on"
    hpOpen = true
    body.classList.add("paneled")
    sfx("open")
    clearTimeout(hpTimer)
    hpTimer = setTimeout(function () { closeFloat() }, 75000)
  }
  function closeFloat(dx) {
    if (!hpOpen) return
    hpOpen = false
    clearTimeout(hpTimer)
    if (dx) { hp.style.translate = (dx > 0 ? 130 : -130) + "% 0"; hp.style.rotate = (dx > 0 ? 9 : -9) + "deg" }
    hp.className = dx ? "fling" : "off"
    body.classList.remove("paneled")
    sfx("close")
    setTimeout(function () { if (!hpOpen) { hp.hidden = true; hp.className = ""; hp.style.translate = ""; hp.style.rotate = "" } }, 380)
  }
  ;(function () {
    var sx = 0, sy = 0, dx = 0, drag = false
    hp.addEventListener("touchstart", function (e) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; drag = false }, { passive: true })
    hp.addEventListener("touchmove", function (e) {
      var mx = e.touches[0].clientX - sx, my = e.touches[0].clientY - sy
      if (!drag && Math.abs(mx) > 14 && Math.abs(mx) > Math.abs(my) * 1.4) { drag = true; hp.classList.add("drag") }
      if (drag) { dx = mx; hp.style.translate = mx + "px 0"; hp.style.rotate = (mx / 45) + "deg" }
    }, { passive: true })
    hp.addEventListener("touchend", function () {
      hp.classList.remove("drag")
      if (drag && Math.abs(dx) > 90) closeFloat(dx)
      else { hp.style.translate = ""; hp.style.rotate = "" }
      drag = false
    })
  })()

  // ---------- salle de controle : tous les systemes autour du coeur, etat reel
  var ctlOpen = false, ctlTimer = null, ctlNodes = {}, ctlList = [], pressFired = false
  var CTL_ORDER = ["jarvis", "fix", "serveur", "maison", "cerveau", "telephone", "voiture"]
  function localSystems() {
    var b = nat.batteryLevel, p = body.dataset.posture, c = lastCar()
    var phone = { id: "telephone", name: "TELEPHONE", state: b >= 0 && b < 15 ? "warn" : "ok", status: N ? "EN LIGNE" : "PAGE WEB", lines: [
      b >= 0 ? "BATTERIE " + b + " %" : "BATTERIE INCONNUE",
      "POSTURE " + (p === "tabletop" ? "POSE" : p === "book" ? "LIVRE" : nat.folded ? "PLIE" : "OUVERT"),
      "VERROU VOCAL " + (nat.voiceLock ? "ACTIF" : "INACTIF"),
      "PILOTAGE " + (nat.agent ? "ACTIF" : "INACTIF")] }
    var car = c ? { id: "voiture", name: "VOITURE", state: "ok", status: typeof c.level === "number" && c.level >= 0 ? c.level + " %" : "RELEVE", lines: ["RELEVE A " + c.at].concat((c.fields || []).slice(0, 3).map(function (f) { return f.k + " " + f.v })) }
      : { id: "voiture", name: "VOITURE", state: "unknown", status: "PAS DE RELEVE", lines: ["DEMANDEZ L'ETAT DE LA VOITURE"] }
    return [phone, car]
  }
  function ctlLayout(animate) {
    var hero = $("hero").getBoundingClientRect(), cw = coreWrap.getBoundingClientRect()
    var W = hero.width, H = hero.height, ccx = cw.left + cw.width / 2 - hero.left, ccy = cw.top + cw.height / 2 - hero.top
    var mode = W / H > 1.5 ? "cols" : W >= 600 ? "ring" : "bands"
    var pos, nw
    if (mode === "bands") { nw = W * 0.46; pos = [[0.02, 0.01], [0.52, 0.01], [0.02, 0.135], [0.52, 0.135], [0.02, 0.75], [0.52, 0.75], [0.27, 0.875]] }
    else if (mode === "cols") { nw = W * 0.24; pos = [[0.012, 0.03], [0.748, 0.08], [0.012, 0.27], [0.748, 0.38], [0.012, 0.51], [0.748, 0.68], [0.012, 0.75]] }
    else { nw = 210; pos = CTL_ORDER.map(function (_, i) { var a = -1.5708 + i * 6.2832 / 7; return [0.5 + 0.37 * Math.cos(a) - nw / 2 / W, 0.5 + 0.37 * Math.sin(a) - 0.06] }) }
    var svg = $("ctlLinks"); svg.setAttribute("viewBox", "0 0 " + Math.round(W) + " " + Math.round(H)); svg.textContent = ""
    CTL_ORDER.forEach(function (id, i) {
      var s = ctlList.filter(function (x) { return x.id === id })[0]
      if (!s) return
      var n = ctlNodes[id]
      if (!n) {
        n = ctlNodes[id] = el("div", "ctl-node")
        n.appendChild(el("small")); n.appendChild(el("b")); n.appendChild(el("div", "ctl-lines"))
        n.addEventListener("click", function () { if (id === "jarvis" || id === "fix") { pcId = id; pcName = id === "fix" ? "PC fixe" : "PC JARVIS"; openFix() } })
        $("ctl").appendChild(n)
      }
      var x = pos[i][0] * W, y = pos[i][1] * H
      n.style.left = x + "px"; n.style.top = y + "px"; n.style.width = nw + "px"
      n.dataset.state = s.state
      n.querySelector("small").textContent = s.name
      n.querySelector("b").textContent = s.status
      var box2 = n.querySelector(".ctl-lines"); box2.textContent = ""
      s.lines.slice(0, mode === "cols" ? 2 : 3).forEach(function (l) { box2.appendChild(el("span", "", l)) })
      var nx = x + nw / 2, ny = y + (n.offsetHeight || 80) / 2
      var line = document.createElementNS("http://www.w3.org/2000/svg", "line")
      line.setAttribute("x1", ccx); line.setAttribute("y1", ccy); line.setAttribute("x2", nx); line.setAttribute("y2", ny)
      line.setAttribute("pathLength", "1"); line.setAttribute("data-state", s.state)
      line.style.transitionDelay = (i * 0.07) + "s"
      svg.appendChild(line)
      if (animate) {
        n.style.setProperty("--fx", (ccx - nx) + "px"); n.style.setProperty("--fy", (ccy - ny) + "px"); n.style.setProperty("--i", String(i))
        n.classList.remove("in")
        ;(function (node, k) { setTimeout(function () { node.classList.add("in"); if (ctlOpen) sfx("tick") }, 60 + k * 70) })(n, i)
      } else n.classList.add("in")
    })
    requestAnimationFrame(function () { svg.classList.add("in") })
  }
  function ctlFetch(first) {
    fetch("/systems" + q + (first ? "&fast=1" : "")).then(function (r) { return r.json() }).then(function (list) {
      if (!ctlOpen) return
      ctlList = list.concat(localSystems()); ctlLayout(false)
    }).catch(function () { if (ctlOpen) { ctlList = ctlList.filter(function (s) { return s.id !== "telephone" && s.id !== "voiture" }).concat(localSystems()); ctlLayout(false) } })
  }
  function openControl() {
    if (ctlOpen) return
    ctlOpen = true
    closeFloat(); journal(false)
    if (scene.name !== "sphere") setScene("sphere")
    body.classList.add("control")
    $("sceneTitle").textContent = "SALLE DE CONTROLE · FERMER \u00d7"
    $("ctlLinks").classList.remove("in")
    sfx("open"); logLine("SALLE DE CONTROLE")
    // Premier affichage immediat avec ce qui est connu, puis les mesures reelles.
    ctlList = ["jarvis", "fix", "serveur", "maison", "cerveau"].map(function (id) { return { id: id, name: { jarvis: "PC JARVIS", fix: "PC FIXE", serveur: "SERVEUR", maison: "MAISON", cerveau: "CERVEAU" }[id], state: "unknown", status: "VERIFICATION", lines: [] } }).concat(localSystems())
    requestAnimationFrame(function () { requestAnimationFrame(function () { sizeOrb(); ctlLayout(true); ctlFetch(true) }) })
    clearInterval(ctlTimer); ctlTimer = setInterval(function () { ctlFetch(false) }, 5000)
    orbStart()
  }
  function closeControl() {
    if (!ctlOpen) return
    ctlOpen = false
    clearInterval(ctlTimer)
    body.classList.remove("control")
    $("sceneTitle").textContent = ""
    $("ctl").textContent = ""; ctlNodes = {}; $("ctlLinks").textContent = ""
    sfx("close")
    requestAnimationFrame(function () { sizeOrb(); orbStart() })
  }
  // Appui long sur le coeur : salle de controle. Appui court : parler (ou refermer).
  ;(function () {
    var core = $("heroCore"), timer = null
    core.addEventListener("touchstart", function () { pressFired = false; timer = setTimeout(function () { pressFired = true; if (N) N.vibrate(30); if (ctlOpen) closeControl(); else openControl() }, 550) }, { passive: true })
    var cancel = function () { clearTimeout(timer) }
    core.addEventListener("touchend", cancel); core.addEventListener("touchmove", cancel, { passive: true }); core.addEventListener("touchcancel", cancel)
    core.addEventListener("click", function () {
      if (pressFired) { pressFired = false; return }
      if (ctlOpen) { closeControl(); return }
      if (scene.name !== "sphere") { setScene("sphere"); return }
      listen()
    })
    $("ctlClose").addEventListener("click", closeControl)
    $("sceneTitle").addEventListener("click", function () { if (ctlOpen) closeControl() })
  })()

  // ---------- demarrage : chaque systeme est reellement verifie, un par un
  function bootSequence(done) {
    var root = $("bootseq"), list = $("bslist"), ringEl = $("bsring"), finalEl = $("bsfinal")
    var recent = 0
    try { recent = Number(localStorage.getItem("jv-boot") || 0) } catch (e) {}
    var skip = function () { if (root.parentNode) root.parentNode.removeChild(root) }
    // Reveil a la voix, enregistrement en cours ou demarrage tout recent : pas d'attente.
    if (nat.listening || nat.enrollActive || Date.now() - recent < 120000) { skip(); done(false); return }
    try { localStorage.setItem("jv-boot", String(Date.now())) } catch (e) {}
    var sys = null, pingMs = -1, t0 = performance.now(), finished = false
    fetch("/android/version" + q, { cache: "no-store" }).then(function () { pingMs = Math.round(performance.now() - t0) }).catch(function () { pingMs = -2 })
    fetch("/systems" + q + "&fast=1").then(function (r) { return r.json() }).then(function (l) { sys = l }).catch(function () { sys = [] })
    var sysOf = function (id) {
      if (!sys) return null
      var s = sys.filter(function (x) { return x.id === id })[0]
      return s ? [s.status, s.state === "ok" ? "ok" : s.state === "off" ? "bad" : "warn"] : ["SANS REPONSE", "bad"]
    }
    var checks = [
      ["LIAISON AVEC LE PC", function () { return pingMs === -1 ? null : pingMs === -2 ? ["PERDUE", "bad"] : [pingMs + " MS", "ok"] }],
      ["CERVEAU", function () { return helloSeen ? [model ? model.split("/").pop().split(" ")[0].replace(/-free$/i, "").toUpperCase() : "INCONNU", model ? "ok" : "warn"] : null }],
      ["VOIX", function () { return N ? (nat.voice ? ["ACTIVE", "ok"] : ["COUPEE", "warn"]) : ["HORS APPLI", "warn"] }],
      ["MOT D'ACTIVATION", function () { return !N ? ["HORS APPLI", "warn"] : !nat.wake ? ["COUPE", "warn"] : nat.wakeReady ? ["ACTIF", "ok"] : [nat.wakeError ? "ERREUR" : "CHARGEMENT", "warn"] }],
      ["VERROU VOCAL", function () { return nat.voiceLock ? ["ACTIF", "ok"] : ["INACTIF", "warn"] }],
      ["PILOTAGE", function () { return nat.agent ? ["ACTIF", "ok"] : ["INACTIF", "warn"] }],
      ["PC FIXE", function () { return sysOf("fix") }],
      ["SERVEUR", function () { return sysOf("serveur") }],
      ["MAISON", function () { return sysOf("maison") }]
    ]
    for (var sk = 0; sk < checks.length; sk++) {
      var s0 = sk / checks.length * 6.2832 - 1.5708 + 0.05, s1 = (sk + 1) / checks.length * 6.2832 - 1.5708 - 0.05
      var seg = document.createElementNS("http://www.w3.org/2000/svg", "path")
      seg.setAttribute("d", "M" + (50 + 45 * Math.cos(s0)).toFixed(2) + " " + (50 + 45 * Math.sin(s0)).toFixed(2) + "A45 45 0 0 1 " + (50 + 45 * Math.cos(s1)).toFixed(2) + " " + (50 + 45 * Math.sin(s1)).toFixed(2))
      ringEl.appendChild(seg)
    }
    var rows = [], okCount = 0, badCount = 0, doneCount = 0, segs = ringEl.querySelectorAll("path")
    var settle = function (i, res) {
      var row = rows[i]
      if (!row || row.done) return
      row.done = true; doneCount++
      row.val.textContent = res[0]; row.el.dataset.tone = res[1]
      if (segs[i]) segs[i].setAttribute("data-tone", res[1])
      if (res[1] === "ok") okCount++
      else if (res[1] === "bad") { badCount++; sfx("fail") }
      $("bscount").textContent = doneCount + " / " + checks.length
      if (doneCount === checks.length) finish()
    }
    var poll = setInterval(function () {
      var late = performance.now() - t0 > 3000
      rows.forEach(function (row, i) { if (!row.done) { var r = checks[i][1](); if (r) settle(i, r); else if (late) settle(i, ["SANS REPONSE", "bad"]) } })
    }, 90)
    checks.forEach(function (c, i) {
      setTimeout(function () {
        if (finished) return
        var row = el("div", "bs-row"), val = el("b", "", "...")
        row.appendChild(el("span", "", c[0])); row.appendChild(el("i")); row.appendChild(val)
        list.appendChild(row)
        rows[i] = { el: row, val: val, done: false }
        sfx("tick")
      }, 140 + i * 150)
    })
    function finish() {
      if (finished) return
      finished = true
      clearInterval(poll)
      var idle = checks.length - okCount - badCount
      finalEl.textContent = badCount ? badCount + (badCount > 1 ? " SYSTEMES HORS LIGNE" : " SYSTEME HORS LIGNE") : idle ? "SYSTEMES EN LIGNE · " + idle + (idle > 1 ? " INACTIFS" : " INACTIF") : "TOUS LES SYSTEMES SONT EN LIGNE"
      finalEl.dataset.tone = badCount ? "bad" : idle ? "warn" : "ok"
      root.classList.add("ready")
      sfx("ready")
      setTimeout(function () { root.classList.add("out"); done(true); setTimeout(skip, 500) }, 950)
    }
    // Un toucher passe la sequence.
    root.addEventListener("click", function () { if (!finished) { finished = true; clearInterval(poll); root.classList.add("out"); done(true); setTimeout(skip, 400) } })
  }

  var helloSeen = false
  function floatCreation(job) {
    var r = job.result || {}, video = r.kind === "video", ext = r.ext || (video ? "mp4" : "png")
    var mime = video ? "video/mp4" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png"
    var src = creation(job.id), box = el("div", "panel")
    var m = video ? el("video", "hp-media") : el("img", "hp-media")
    m.src = src
    if (video) { m.loop = true; m.muted = true; m.autoplay = true; m.setAttribute("playsinline", "") } else m.alt = job.label
    box.appendChild(m); box.appendChild(el("p", "", job.label))
    var act = el("div", "fz-actions"); actions(act, job, src, video, mime, ext); box.appendChild(act)
    floatNode(box, "CREATION TERMINEE")
  }

  // ---------- latence reelle de la liaison avec le PC, avec sa courbe
  var lat = [], latMs = -1
  function ping() {
    if (body.classList.contains("rest") || document.hidden) return
    var t0 = performance.now()
    fetch("/android/version" + q, { cache: "no-store" }).then(function () {
      latMs = Math.round(performance.now() - t0)
      lat.push(latMs); if (lat.length > 28) lat.shift()
      var max = Math.max.apply(null, lat.concat([60])), pts = ""
      for (var i = 0; i < lat.length; i++) pts += (i * 60 / 27).toFixed(1) + "," + (13 - lat[i] / max * 12).toFixed(1) + " "
      $("pSparkLine").setAttribute("points", pts)
    }).catch(function () { latMs = -1 })
  }
  setInterval(ping, 5000); setTimeout(ping, 1200)

  // ---------- telemetrie
  function tick() {
    $("tclock").textContent = new Date().toLocaleTimeString("fr-FR")
    $("tlink").textContent = online ? "LIAISON PC OK" : "LIAISON PERDUE"
    $("tmode").textContent = (nat.folded ? "FOLD PLIE" : "FOLD OUVERT") + (nat.batteryLevel >= 0 ? " · BATT " + nat.batteryLevel + "%" : "")
  }
  setInterval(function () { tick(); pods() }, 1000); tick()

  // ---------- reveil : animation au mot « Jarvis » (relancee a chaque appel)
  function awakenFx() {
    var a = $("awaken")
    a.classList.remove("on")
    void a.offsetWidth
    a.classList.add("on")
    arrive()
    if (N) N.vibrate(25)
    clearTimeout(awakenFx.t)
    awakenFx.t = setTimeout(function () { a.classList.remove("on") }, 2400)
  }

  // ---------- pont avec l'appli
  window.JV = {
    // Niveau du micro (0 a 1) et bandes de frequences de la voix de JARVIS, envoyes par l'appli.
    amp: function (v) { ampT = Math.max(0, Math.min(1, v)); ampAt = performance.now(); orbStart() },
    spec: function (a) {
      spec = a; specAt = performance.now()
      var sum = 0; for (var i = 0; i < a.length; i++) sum += a[i]
      ampT = Math.min(1, sum / a.length * 1.6); ampAt = specAt
    },
    native: function (s) {
      nat = s || {}
      body.dataset.listen = String(!!nat.listening)
      body.dataset.speak = String(!!nat.speaking)
      $("swake").setAttribute("aria-pressed", String(!!nat.wake))
      $("svoice").setAttribute("aria-pressed", String(!!nat.voice))
      $("sbubble").setAttribute("aria-pressed", String(!!nat.bubble))
      $("batrow").hidden = !!nat.battery
      if (!updMsg) $("ver").textContent = "Version " + (nat.version || "?") + (nat.mic === false ? " · micro non autorise" : "")
      $("sagent").textContent = nat.agent ? "ACTIF" : "ACTIVER"; $("sagent").disabled = !!nat.agent
      $("snotif").textContent = nat.notif ? "ACTIF" : "ACTIVER"; $("snotif").disabled = !!nat.notif
      $("scall").textContent = nat.call ? "AUTORISE" : "AUTORISER"; $("scall").disabled = !!nat.call
      $("restrow").hidden = !!nat.agent
      $("svlock").setAttribute("aria-pressed", String(!!nat.voiceLock))
      $("svlock").disabled = !nat.voiceEnrolled
      $("enroll").hidden = !nat.enrollActive
      if (nat.enrollActive) {
        var done = nat.enrollCount || 0
        $("enstep").textContent = "PHRASE " + Math.min(5, done + 1) + " / 5"
        $("enphrase").textContent = "« " + (nat.enrollPhrase || "") + " »"
        $("enphrase").style.opacity = nat.listening ? "1" : ".55"
        $("eninfo").textContent = nat.listening ? "Je vous ecoute : lisez la phrase a voix haute." : (nat.voiceInfo || "Preparez-vous a lire la phrase.")
        var dots = $("endots"); dots.textContent = ""
        for (var di = 0; di < 5; di++) { var dot = el("i"); dot.style.cssText = "width:14px;height:14px;border-radius:50%;border:1px solid var(--cyan);" + (di < done ? "background:var(--cyan);box-shadow:0 0 10px var(--cyan)" : ""); dots.appendChild(dot) }
      }
      $("vresetrow").hidden = !nat.voiceEnrolled
      $("senroll").textContent = nat.voiceEnrolled ? "REFAIRE" : "ENREGISTRER"
      if (nat.voiceInfo) $("voiceinfo").textContent = nat.voiceInfo
      $("sread").setAttribute("aria-pressed", String(nat.readInCar !== false))
      $("scalls").setAttribute("aria-pressed", String(nat.announceCalls !== false))
      $("sglance").setAttribute("aria-pressed", String(nat.glanceOn !== false))
      $("pushrow").hidden = !nat.push
      // Oreille embarquee (appli qui sait transcrire elle-meme) : etat du modele, et bouton tant qu'il reste a telecharger.
      var ear = nat.ear
      $("earrow").hidden = !ear
      $("eargetrow").hidden = !(ear && ear.on && (ear.state === "ask" || ear.state === "error"))
      if (ear) {
        $("sear").setAttribute("aria-pressed", String(!!ear.on))
        var other = ear.inUse && ear.inUse !== ear.label ? " " + ear.inUse + " reste en service en attendant." : ""
        $("earinfo").textContent = !ear.on ? "Coupee : vos phrases partent au PC, qui les transcrit."
          : ear.state === "none" ? "Le PC n'a pas encore propose de modele."
          : ear.state === "ask" ? "Le telephone transcrit lui-meme vos phrases : plus rapide et plus juste que par le PC. Il lui faut son modele." + other
          : ear.state === "fetch" ? "Telechargement de " + ear.label + " : " + Math.max(0, ear.progress) + " %." + other
          : ear.state === "error" ? (ear.note || "Telechargement interrompu.") + other
          : ear.label + " est sur le telephone (" + ear.mb + " Mo) : vos phrases sont transcrites ici, sans le PC." + (ear.ms ? " Derniere phrase : " + ear.ms + " ms." : "")
        $("eargetname").textContent = ear.label || "Modele de transcription"
        $("eargetinfo").textContent = ear.mb + " Mo, telecharges une fois, directement par le telephone."
        $("searget").textContent = ear.state === "error" ? "REPRENDRE" : "TELECHARGER"
      }
      $("btrow").hidden = !!nat.btGranted
      $("carinfo").textContent = (nat.carMode ? "EN VOITURE · " : "") + (nat.carDevice ? "Voiture : " + nat.carDevice + ". " : "Voiture : toute Tesla (Bluetooth). ") + (nat.lastBt ? "Dernier appareil : " + nat.lastBt + "." : "Connectez-vous a la voiture puis touchez le bouton.")
      $("homeinfo").textContent = (nat.homeSsid ? "Wi-Fi de la maison : " + nat.homeSsid + (nat.atHome ? " (vous y etes)" : "") + ". " : "Pas encore defini. ") + (nat.currentSsid && nat.currentSsid !== nat.homeSsid ? "Wi-Fi actuel : " + nat.currentSsid + "." : "")
      $("sopen").setAttribute("aria-pressed", String(nat.openOnWake !== false))
      $("sextra").textContent = nat.extra ? "AUTORISE" : "AUTORISER"; $("sextra").disabled = !!nat.extra
      body.dataset.locked = String(!!nat.locked)
      // Debut d'une demande (nouvelle appli : horodatage ; ancienne : passage a l'ecoute).
      if (nat.turnAt ? nat.turnAt !== turnAt : nat.listening && !wasListening) { turnAt = nat.turnAt || 0; freshTurn() }
      wasListening = !!nat.listening
      var ph = nat.phase || ""
      if (ph !== lastPhase) {
        if (ph === "refused") { sfx("fail"); logLine("VOIX NON RECONNUE") }
        else if (ph === "error") { sfx("error"); logLine("ORDRE NON TRANSMIS") }
        else if (ph === "nothing") { sfx("close"); logLine("RIEN ENTENDU") }
        else if (ph === "local") logLine("EXECUTE SUR LE TELEPHONE")
        lastPhase = ph
      }
      $("sopeninfo").textContent = nat.flow >= 2
        ? "Active : l'appli s'ouvre a chaque « Jarvis » avec son animation, meme ecran eteint. Coupe : l'ordre est execute sans rien afficher ; pour voir JARVIS, dites « Jarvis, ouvre-toi »."
        : "Au mot « Jarvis », l'appli s'ouvre avec son animation, meme ecran eteint."
      $("vrefsrow").hidden = !(nat.voiceRefs > 0)
      if (nat.voiceRefs > 0) $("vrefsinfo").textContent = nat.voiceRefs + (nat.voiceRefs > 1 ? " voix confirmees" : " voix confirmee") + " du doigt apres un refus (voiture, bruit). Elles sont acceptees comme la votre."
      if (nat.awakenAt && nat.awakenAt !== lastAwaken) {
        var fresh = Date.now() - nat.awakenAt < 6000
        lastAwaken = nat.awakenAt
        if (fresh) awakenFx()
      }
      paintShortcuts(); paintNotes(); whatsNew()
      $("wakeinfo").textContent = nat.wakeError ? nat.wakeError : "Dites « Jarvis » a tout moment, meme ecran eteint. Detection sur le telephone, rien ne part tant que le mot n'est pas dit."
      paintLine(); paintCaption(); applyState(); paintSysId()
    },
    posture: function (p) {
      p = p || {}
      body.dataset.posture = p.posture || "flat"
      var h = p.hinge
      if (h) {
        var r = document.documentElement.style
        r.setProperty("--hinge-y", Math.max(140, Math.round(h.y)) + "px")
        r.setProperty("--hinge-h", Math.round(h.h) + "px")
        r.setProperty("--hinge-x", Math.max(260, Math.round(h.x)) + "px")
        r.setProperty("--hinge-w", Math.round(h.w) + "px")
      }
      requestAnimationFrame(function () { log.scrollTop = log.scrollHeight })
    },
    shared: function (dataUrl) {
      fetch(dataUrl).then(function (r) { return r.blob() }).then(function (blob) { attachPhoto(blob, dataUrl) })
    },
    // Photo choisie ou prise par l'appli elle-meme (deja en JPEG) : atelier ou courrier.
    picked: function (kind, dataUrl) {
      fetch(dataUrl).then(function (r) { return r.blob() }).then(function (blob) {
        if (kind === "letter") sendLetter(blob)
        else attachPhoto(blob, dataUrl)
      }).catch(function () { line("alert error", "Photo illisible.") })
    },
    pickFailed: function (kind, why) { line("alert error", "Photo illisible" + (why ? " (" + why + ")." : ".")) },
    prefill: function (text) { input.value = text; input.focus() },
    update: function (name) { $("updtxt").textContent = "Mise a jour " + name + " disponible. Touchez pour voir ce qui change."; $("upd").hidden = false; loadNotes() },
    updateStatus: function (msg) { updMsg = msg; $("ver").textContent = msg; $("updtxt").textContent = msg },
    back: function () {
      var open = ["viewer", "settings", "interp", "fixview"].filter(function (id) { return !$(id).hidden })
      if (!open.length && hpOpen) { closeFloat(); return true }
      if (!open.length && ctlOpen) { closeControl(); return true }
      if (!open.length && scene.name !== "sphere") { setScene("sphere"); return true }
      if (!open.length && body.classList.contains("journal")) { journal(false); return true }
      if (!open.length) return false
      open.forEach(function (id) { closeSheet(id) })
      return true
    }
  }
  if (N) {
    try { JV.native(JSON.parse(N.state())); JV.posture(JSON.parse(N.posture())) } catch (e) {}
  } else {
    $("nonative").hidden = false
  }

  // ---------- envoi
  function post(path, data) {
    return fetch(path + q, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data || {}) })
  }
  function send(text) {
    text = String(text || "").trim()
    if (!text) return
    if (N) N.sent()
    post("/send", { text: text, phone: !!N }).catch(function () { line("alert error", "Ordre non transmis : liaison indisponible.") })
  }
  function listen() {
    if (N) { N.listen(); return }
    line("alert", "Le micro fonctionne dans l'appli JARVIS.")
  }
  $("form").addEventListener("submit", function (e) {
    e.preventDefault()
    if (photo) { createWithPhoto(input.value); input.value = ""; return }
    send(input.value); input.value = ""; input.blur()
  })
  $("mic").addEventListener("click", listen)
  $("talk").addEventListener("click", listen)
  $("listen").addEventListener("click", function () { if (N) N.hush() })

  // ---------- conversation
  function nearBottom() { return log.scrollHeight - log.scrollTop - log.clientHeight < 160 }
  // Les derniers messages restent toujours a l'ecran : on suit le bas, sauf si
  // monsieur vient de remonter lui-meme pour relire (pause de 8 s).
  var readingUntil = 0
  log.addEventListener("touchmove", function () { if (!nearBottom()) readingUntil = Date.now() + 8000 }, { passive: true })
  function add(node, force) {
    var stick = force || Date.now() > readingUntil || nearBottom()
    log.appendChild(node)
    while (log.children.length > 150) log.removeChild(log.firstChild)
    if (stick) requestAnimationFrame(function () { log.scrollTop = log.scrollHeight })
  }
  function stamp() { return new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) }
  function line(kind, text) { var n = el("div", "msg " + kind, text); n.setAttribute("data-at", stamp()); add(n, kind === "user"); return n }

  function panelNode(p) {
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
    return box
  }
  // Chaque panneau va au journal, et se deploie aussi depuis le coeur.
  function panel(p, quiet) {
    add(panelNode(p))
    if (!quiet) floatNode(panelNode(p), String(p.title || "PROJECTION").toUpperCase())
  }
  function globe(p) {
    var items = []
    if (p.timezone) {
      try { items.push({ label: "heure locale", value: new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: p.timezone }).format(new Date()), accent: true }) } catch (e) {}
    }
    if (p.temp != null) items.push({ label: "temperature", value: p.temp + " C" })
    if (p.condition) items.push({ label: "ciel", value: p.condition })
    panel({ title: String(p.name || "").toUpperCase(), subtitle: [p.region, p.country].filter(Boolean).join(", "), blocks: [{ type: "stats", items: items }] }, true)
  }

  // ---------- atelier : photo jointe
  var photo = null
  // La photo jointe attend aussi sur le PC : la consigne peut etre dite (« Jarvis, ... »),
  // touchee sur un widget ou ecrite ici. La premiere demande du telephone l'emporte.
  function clearPhoto(kept) {
    photo = null; $("attachbar").hidden = true
    if (!kept) fetch("/attach" + q + "&clear=1", { method: "POST" }).catch(function () {})
  }
  function attachPhoto(blob, src) {
    photo = blob
    $("attimg").src = src
    $("attachbar").hidden = false
    fetch("/attach" + q, { method: "POST", headers: { "content-type": "image/jpeg" }, body: blob }).catch(function () {})
    // Dans l'appli on parle : le clavier ne s'ouvre pas tout seul.
    if (!N) input.focus()
  }
  // Une demande vient d'etre prise : si elle a emporte la photo, sa barre se retire.
  function photoTaken() {
    if (!photo) return
    fetch("/attach" + q).then(function (r) { return r.json() }).then(function (d) { if (d && d.pending === false && photo) clearPhoto(true) }).catch(function () {})
  }
  // Rien n'est joint a l'ouverture de la page : une photo oubliee sur le PC ne doit pas partir avec la prochaine demande.
  if (N) fetch("/attach" + q + "&clear=1", { method: "POST" }).catch(function () {})
  // Reduction par la page (navigateur, ou appli pas encore a jour). L'appli a
  // jour choisit et decode la photo elle-meme : voir pickPhoto et JV.picked.
  function shrink(file, max, quality, done) {
    function draw(src, w, h) {
      var scale = Math.min(1, max / Math.max(w, h))
      var c = document.createElement("canvas")
      c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale))
      c.getContext("2d").drawImage(src, 0, 0, c.width, c.height)
      c.toBlob(function (blob) {
        if (blob) done(blob, c.toDataURL("image/jpeg", .6))
        else unreadable("image trop grande")
      }, "image/jpeg", quality)
    }
    // Le pourquoi est affiche et note au journal du PC : format et poids du fichier refuse.
    function unreadable(why) {
      var kind = file.type || String(file.name || "").split(".").pop() || "format inconnu"
      var heic = /hei[cf]/i.test(kind + " " + (file.name || ""))
      var size = Math.round((file.size || 0) / 1024 / 102.4) / 10 + " Mo"
      line("alert error", "Photo illisible (" + (why ? why + ", " : "") + kind + ", " + size + ")." + (heic ? " C'est une photo HEIC d'iPhone : installez la mise a jour de l'appli, qui sait les lire." : ""))
      post("/applog", { version: "page", lines: [stamp() + " photo illisible dans la page : " + kind + ", " + size + ", " + (file.name || "sans nom") + (why ? ", " + why : "")] }).catch(function () {})
    }
    function second() {
      if (!window.createImageBitmap) { unreadable(""); return }
      createImageBitmap(file).then(function (bmp) { draw(bmp, bmp.width, bmp.height) }, function () { unreadable("") })
    }
    var img = new Image(), url = URL.createObjectURL(file)
    img.onload = function () { URL.revokeObjectURL(url); if (img.width && img.height) draw(img, img.width, img.height); else second() }
    img.onerror = function () { URL.revokeObjectURL(url); second() }
    img.src = url
  }
  function pickPhoto(kind) {
    if (N && N.pick) N.pick(kind)
    else $(kind === "letter" ? "letterpick" : "forgepick").click()
  }
  $("attach").addEventListener("click", function () { pickPhoto("forge") })
  $("attx").addEventListener("click", function () { clearPhoto() })
  $("forgepick").addEventListener("change", function () {
    var file = this.files && this.files[0]
    this.value = ""
    if (file) shrink(file, 1600, .9, attachPhoto)
  })
  function createWithPhoto(text) {
    var blob = photo
    clearPhoto(true)
    if (N) N.sent()
    fetch("/create" + q + (N ? "&phone=1" : "") + "&text=" + encodeURIComponent(String(text || "").trim()), { method: "POST", headers: { "content-type": "image/jpeg" }, body: blob })
      .then(function (r) { if (!r.ok) line("alert error", "Photo refusee par JARVIS.") })
      .catch(function () { line("alert error", "Envoi impossible : liaison indisponible.") })
  }

  // ---------- atelier : cartes de creation
  var MODES = { image: "CREATION", visage: "TRANSFORMATION", retouche: "RETOUCHE", video: "VIDEO" }
  var RING = '<svg viewBox="0 0 100 100"><g class="spin"><circle cx="50" cy="50" r="48" stroke="#35e8ff" stroke-width=".8" stroke-dasharray="2 5" opacity=".7"/><path d="M50 2a48 48 0 0 1 41.6 24" stroke="#ffc75a" stroke-width="2.2"/></g><g class="spin2"><circle cx="50" cy="50" r="40" stroke="#35e8ff" stroke-width="1.6" stroke-dasharray="30 12" opacity=".55"/></g><circle cx="50" cy="50" r="33" stroke="#35e8ff" stroke-width=".5" opacity=".4"/></svg>'
  function creation(id, extra) { return "/creation" + q + "&id=" + encodeURIComponent(id) + (extra || "") }
  function forgeCard(job, replay) {
    var f = forges[job.id]
    if (!f) {
      f = { root: el("div", "forge") }
      var view = el("div", "fz-view")
      if (job.hasSource) { var s = el("img", "fz-src"); s.alt = ""; s.src = creation(job.id, "&src=1"); view.appendChild(s) }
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
    var p = Math.round((job.progress || 0) * 100)
    f.bar.style.transform = "scaleX(" + (job.progress || 0) + ")"
    if (job.status === "queued") { f.pct.textContent = "..."; f.stage.textContent = job.ahead ? "EN FILE D'ATTENTE · " + job.ahead + " travail(s) avant" : "EN FILE D'ATTENTE" }
    else if (job.status === "running") { f.pct.textContent = p + " %"; f.stage.textContent = (job.stage || "TRAITEMENT") + " · " + p + " %" }
    else if (job.status === "error") { f.pct.textContent = "Echec"; f.stage.textContent = "ECHEC · " + (job.error || "") }
    else if (job.status === "done" && !f.out) {
      var r = job.result || {}
      var video = r.kind === "video"
      var ext = r.ext || (video ? "mp4" : "png")
      var mime = video ? "video/mp4" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png"
      var src = creation(job.id)
      if (video) {
        f.out = el("video", "fz-out"); f.out.src = src; f.out.loop = true; f.out.muted = true; f.out.autoplay = true
        f.out.setAttribute("playsinline", ""); f.view.style.aspectRatio = "832 / 480"
      } else {
        f.out = el("img", "fz-out"); f.out.alt = job.label; f.out.src = src
        if (r.width && r.height) f.view.style.aspectRatio = r.width + " / " + r.height
      }
      f.view.appendChild(f.out)
      f.view.addEventListener("click", function () { view_(job, src, video, mime, ext) })
      if (!replay) { f.view.appendChild(el("div", "fz-cover")); f.view.appendChild(el("div", "fz-flash")); f.root.classList.add("reveal"); if (N) N.vibrate(120) }
      var secs = job.endedAt && job.startedAt ? Math.round((job.endedAt - job.startedAt) / 1000) : 0
      f.stage.textContent = "TERMINE" + (secs ? " · " + secs + " s" : "")
      actions(f.actions, job, src, video, mime, ext)
      f.actions.hidden = false
    }
  }
  function actions(box, job, src, video, mime, ext) {
    var name = "jarvis-" + job.id + "." + ext
    function btn(label, fn) { var b = el("button", "", label); b.type = "button"; b.addEventListener("click", fn); box.appendChild(b) }
    btn("Enregistrer", function () {
      if (N) N.save(src + "&dl=1", name, mime)
      else { var a = el("a"); a.href = src + "&dl=1"; a.download = name; a.click() }
    })
    if (N) btn("Partager", function () { N.share(src, name, mime) })
    btn("Plein ecran", function () { view_(job, src, video, mime, ext) })
    if (!video) btn("Animer", function () { send("Anime la creation " + job.id + " en video") })
  }
  function view_(job, src, video, mime, ext) {
    var vb = $("vbody"), bar = $("vbar")
    vb.textContent = ""; bar.textContent = ""
    var m = video ? el("video") : el("img")
    m.src = src
    if (video) { m.controls = true; m.autoplay = true; m.loop = true; m.setAttribute("playsinline", "") } else m.alt = job.label
    vb.appendChild(m)
    actions(bar, job, src, video, mime, ext)
    var close = el("button", "", "Fermer"); close.type = "button"; close.addEventListener("click", function () { closeSheet("viewer") }); bar.appendChild(close)
    $("viewer").hidden = false
  }

  // ---------- surcouches
  function openSheet(id) { $(id).hidden = false; sfx("open") }
  function closeSheet(id) {
    $(id).hidden = true
    if (id === "fixview") clearInterval(fixTimer)
    if (id === "viewer") { $("vbody").textContent = "" }
  }
  Array.prototype.forEach.call(document.querySelectorAll("[data-close]"), function (b) {
    b.addEventListener("click", function () { closeSheet(b.closest(".sheet").id) })
  })
  // Liste de choses a faire : la meme que celle que JARVIS tient a la voix. Un toucher coche, le champ ajoute.
  function drawTodo(d) {
    var box = $("tdlist")
    box.textContent = ""
    var any = false
    ;[["EN RETARD", d.late, "late"], ["AUJOURD'HUI", d.today, ""], ["DEMAIN", d.tomorrow, ""], ["ENSUITE", d.later, ""], ["SANS DATE", d.someday, ""], ["FAIT", d.done, "done"]].forEach(function (g) {
      if (!g[1] || !g[1].length) return
      any = true
      var h = document.createElement("h2")
      h.textContent = g[0]
      h.style.marginTop = "10px"
      box.appendChild(h)
      g[1].forEach(function (t) {
        var row = document.createElement("div")
        row.className = "row" + (g[2] ? " " + g[2] : "")
        var left = document.createElement("div")
        var name = document.createElement("b")
        name.textContent = t.text
        left.appendChild(name)
        if (t.when) { var when = document.createElement("small"); when.textContent = t.when; left.appendChild(when) }
        var act = document.createElement("button")
        act.type = "button"
        act.className = "go"
        act.textContent = t.done ? "REMETTRE" : "FAIT"
        act.addEventListener("click", function () { if (N) N.vibrate(15); act.disabled = true; todoPost({ op: t.done ? "undo" : "done", id: t.id }) })
        row.appendChild(left)
        row.appendChild(act)
        box.appendChild(row)
      })
    })
    if (!any) box.textContent = "Rien a faire. Dites « Jarvis, demain appeler monsieur X », ou ecrivez-le ci-dessous."
  }
  function loadTodo() {
    fetch("/todo" + q, { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null }).then(function (d) {
      if (d) drawTodo(d); else $("tdlist").textContent = "Liste indisponible : le PC est a mettre a jour."
    }).catch(function () { $("tdlist").textContent = "Liste indisponible : le PC ne repond pas." })
  }
  function todoPost(body) {
    return post("/todo", body).then(function (r) { return r.ok ? r.json() : null }).then(function (d) { if (d) drawTodo(d) }).catch(function () { loadTodo() })
  }
  function openTodo() { openSheet("todo"); loadTodo() }
  $("tdform").addEventListener("submit", function (e) {
    e.preventDefault()
    var text = $("tdtext").value.trim()
    if (!text) return
    $("tdtext").value = ""
    todoPost({ op: "add", text: text })
  })

  $("gear").addEventListener("click", function () { openSheet("settings"); loadNotes() })
  $("updtxt").addEventListener("click", function () {
    openSheet("settings"); loadNotes()
    setTimeout(function () { var t = $("notestitle"); if (t && t.scrollIntoView) t.scrollIntoView({ block: "start" }) }, 80)
  })

  // ---------- widgets : pose, et boutons du widget « Commandes »
  var scKey = ""
  function shortcuts() { return (nat.shortcuts || []).map(function (x) { return { label: String(x.label || ""), say: String(x.say || "") } }) }
  function saveShortcuts(list) { if (N && N.setShortcuts) N.setShortcuts(JSON.stringify(list)) }
  function sayText(say) { return say === "#parler" ? "Ecouter une phrase" : say === "#stop" ? "Faire taire et interrompre JARVIS" : say === "#ouvrir" ? "Ouvrir l'appli" : "« " + say + " »" }
  function paintShortcuts() {
    var modern = !!(N && N.setShortcuts)
    $("wold").hidden = modern || !N
    $("wnew").hidden = !modern
    $("wlock").hidden = !(N && N.goodLock)
    if (!modern) return
    var list = shortcuts(), key = JSON.stringify(list)
    if (key === scKey) return
    scKey = key
    var box = $("sclist"); box.textContent = ""
    list.forEach(function (item, i) {
      var row = el("div", "sc")
      row.appendChild(el("b", "", item.label)); row.appendChild(el("span", "", sayText(item.say)))
      var up = el("button", "", "\u2191"); up.type = "button"; up.disabled = i === 0; up.setAttribute("aria-label", "Monter " + item.label)
      up.addEventListener("click", function () { var l = shortcuts(); var x = l.splice(i, 1)[0]; l.splice(i - 1, 0, x); saveShortcuts(l) })
      var rm = el("button", "rm", "\u2715"); rm.type = "button"; rm.setAttribute("aria-label", "Retirer " + item.label)
      rm.addEventListener("click", function () { var l = shortcuts(); l.splice(i, 1); saveShortcuts(l) })
      row.appendChild(up); row.appendChild(rm); box.appendChild(row)
    })
    if (!list.length) box.appendChild(el("small", "", "Aucun bouton : ajoutez-en un ci-dessous."))
    $("scadd").disabled = list.length >= 8
  }
  $("scadd").addEventListener("click", function () {
    var name = $("scname").value.trim().toUpperCase(), say = $("scsay").value.trim()
    if (!say) { $("scsay").focus(); return }
    if (!name) name = say.split(/\s+/).slice(0, 2).join(" ").toUpperCase().slice(0, 14)
    var l = shortcuts()
    if (l.length >= 8) return
    l.push({ label: name, say: say }); saveShortcuts(l)
    $("scname").value = ""; $("scsay").value = ""
  })
  $("screset").addEventListener("click", function () { if (N && N.setShortcuts && confirm("Remettre les huit boutons de depart ?")) N.setShortcuts("reset") })
  $("wgl").addEventListener("click", function () { if (N && N.goodLock) { N.vibrate(15); N.goodLock() } })
  Array.prototype.forEach.call(document.querySelectorAll("#wadd button"), function (b) {
    b.addEventListener("click", function () { if (N && N.addWidget) { N.vibrate(15); N.addWidget(b.getAttribute("data-w")) } })
  })

  // ---------- nouveautes : notes de mise a jour, version par version
  var notes = null, notesAll = false, notesKey = "", notesAt = 0
  function paintNotes() {
    if (!notes) return
    var key = (nat.version || "") + notesAll + JSON.stringify(notes)
    if (key === notesKey) return
    notesKey = key
    var box = $("notes"); box.textContent = ""
    if (!notes.length) { box.appendChild(el("small", "", "Aucune note de mise a jour pour l'instant.")); return }
    var cur = -1
    notes.forEach(function (note, i) { if (cur < 0 && note.name && note.name === nat.version) cur = i })
    var shown = notesAll ? notes : notes.slice(0, Math.max(3, cur + 1))
    shown.forEach(function (note, i) {
      var state = !note.name ? "next" : cur < 0 ? "" : i < cur ? "new" : i === cur ? "cur" : ""
      var card = el("div", "note" + (state ? " " + state : "")), head = el("div", "nh")
      head.appendChild(el("b", "", note.name ? "VERSION " + note.name : "PROCHAINE VERSION"))
      if (note.date) head.appendChild(el("span", "", note.date))
      var tag = state === "new" ? "A INSTALLER" : state === "cur" ? "INSTALLEE" : state === "next" ? "EN PREPARATION" : ""
      if (tag) head.appendChild(el("i", "", tag))
      var ul = el("ul"); (note.items || []).forEach(function (t) { ul.appendChild(el("li", "", t)) })
      card.appendChild(head); card.appendChild(ul); box.appendChild(card)
    })
    if (notes.length > shown.length) {
      var more = el("button", "go", "VERSIONS PRECEDENTES (" + (notes.length - shown.length) + ")"); more.type = "button"; more.style.alignSelf = "flex-start"
      more.addEventListener("click", function () { notesAll = true; paintNotes() })
      box.appendChild(more)
    }
  }
  function loadNotes() {
    if (Date.now() - notesAt < 4000) return
    notesAt = Date.now()
    fetch("/notes" + q).then(function (r) { return r.ok ? r.json() : [] }).then(function (list) {
      notes = Array.isArray(list) ? list : []
      paintNotes(); whatsNew()
    }).catch(function () {
      notesAt = 0
      if (notes) return
      var box = $("notes"); box.textContent = ""
      box.appendChild(el("small", "", "Notes indisponibles : liaison coupee."))
    })
  }
  // Apres une mise a jour de l'appli : ce qui a change est annonce une fois, a l'ouverture.
  function whatsNew() {
    if (!notes || !nat.version) return
    var seen = ""
    try { seen = localStorage.getItem("jv-ver") || "" } catch (e) { return }
    if (seen === nat.version) return
    try { localStorage.setItem("jv-ver", nat.version) } catch (e) {}
    // Premiere ouverture de l'appli : rien a annoncer.
    if (!seen) return
    var note = null
    notes.forEach(function (x) { if (!note && x.name === nat.version) note = x })
    if (!note) return
    panel({ title: "MISE A JOUR INSTALLEE", subtitle: "Version " + note.name + (note.date ? " · " + note.date : ""), blocks: [{ type: "list", items: note.items }, { type: "text", text: "A retrouver dans Reglages, partie Nouveautes.", dim: true }] })
  }
  setTimeout(loadNotes, 2500)
  $("swake").addEventListener("click", function () { if (N) N.setWake(this.getAttribute("aria-pressed") !== "true") })
  $("svoice").addEventListener("click", function () { if (N) N.setVoice(this.getAttribute("aria-pressed") !== "true") })
  $("sbubble").addEventListener("click", function () { if (N) N.setBubble(this.getAttribute("aria-pressed") !== "true") })
  $("sopen").addEventListener("click", function () { if (N) N.setOpenOnWake(this.getAttribute("aria-pressed") !== "true") })
  $("sextra").addEventListener("click", function () { if (N) N.askExtra() })
  $("scar").addEventListener("click", function () { if (!N) return; var r = N.setCarHere(); if (!r) alert("Connectez d'abord le telephone au Bluetooth de la voiture.") })
  $("sbt").addEventListener("click", function () { if (N) N.askBluetooth() })
  $("shome").addEventListener("click", function () { if (!N) return; var r = N.setHomeHere(); if (!r) alert("Wi-Fi introuvable : connectez-vous au Wi-Fi de la maison et autorisez la position (Contacts et position).") })
  $("senroll").addEventListener("click", function () { if (N) N.enrollVoice() })
  $("encancel").addEventListener("click", function () { if (N) N.cancelEnroll() })
  $("svlock").addEventListener("click", function () { if (N) N.setPref("voiceLock", this.getAttribute("aria-pressed") !== "true") })
  $("sear").addEventListener("click", function () { if (N && N.setPref) N.setPref("ear", this.getAttribute("aria-pressed") !== "true") })
  $("searget").addEventListener("click", function () { if (N && N.earFetch) { N.earFetch(); this.textContent = "..." } })
  $("svforget").addEventListener("click", function () { if (N && N.forgetVoices) N.forgetVoices() })
  $("itsme").addEventListener("click", function () { if (N && N.confirmVoice) { N.vibrate(20); N.confirmVoice() } })
  $("svreset").addEventListener("click", function () { if (N && confirm("Effacer votre empreinte vocale ?")) N.resetVoice() })
  $("sread").addEventListener("click", function () { if (N) N.setPref("readInCar", this.getAttribute("aria-pressed") !== "true") })
  $("scalls").addEventListener("click", function () { if (N) N.setPref("announceCalls", this.getAttribute("aria-pressed") !== "true") })
  $("sglance").addEventListener("click", function () { if (N) N.setPref("glance", this.getAttribute("aria-pressed") !== "true") })
  // Essai des notifications : le PC en pousse une, et dit si l'appli a confirme l'avoir affichee.
  var pushText = ""
  $("spush").addEventListener("click", function () {
    var info = $("pushinfo")
    if (!pushText) pushText = info.textContent
    if (N) N.vibrate(15)
    info.textContent = "Envoi..."
    post("/push/test").then(function (r) { return r.json() }).then(function (d) {
      info.textContent = d && d.shown ? "Notification affichee : regardez le volet du telephone." : "L'appli n'a pas confirme. Reessayez dans un instant."
    }).catch(function () { info.textContent = "PC injoignable." })
    setTimeout(function () { info.textContent = pushText }, 9000)
  })
  $("sbattery").addEventListener("click", function () { if (N) N.battery() })
  $("updgo").addEventListener("click", function () { if (N) N.update() })
  $("supd").addEventListener("click", function () { if (N) N.update() })
  $("sagent").addEventListener("click", function () { if (N) N.openAgent() })
  $("snotif").addEventListener("click", function () { if (N) N.openNotif() })
  $("scall").addEventListener("click", function () { if (N) N.askCalls() })
  $("sinfo").addEventListener("click", function () { if (N) N.openAppInfo() })

  // ---------- ecran du PC fixe
  var fixTimer = null
  var pcId = "fix", pcName = "PC fixe"
  function refreshFix() {
    var next = new Image()
    next.onload = function () { $("fiximg").src = next.src; $("fixinfo").textContent = pcName + " · image de " + new Date().toLocaleTimeString("fr-FR") }
    next.onerror = function () { $("fixinfo").textContent = pcName + " injoignable, nouvel essai..." }
    next.src = "/pcshot" + q + "&id=" + encodeURIComponent(pcId) + "&t=" + Date.now()
  }
  function pcTabs() {
    fetch("/machines" + q).then(function (r) { return r.json() }).then(function (list) {
      var box = $("pctabs"); box.textContent = ""
      list.forEach(function (m) {
        var b = el("button", "go", m.name + (m.online ? "" : " · hors ligne")); b.type = "button"
        if (m.id === pcId) { b.style.background = "rgba(53,232,255,.25)"; b.style.color = "#e6fdff" }
        b.addEventListener("click", function () { pcId = m.id; pcName = m.name; pcTabs(); refreshFix() })
        box.appendChild(b)
      })
    }).catch(function () {})
  }
  function openFix() { openSheet("fixview"); pcTabs(); refreshFix(); clearInterval(fixTimer); fixTimer = setInterval(refreshFix, 3000) }

  // ---------- courrier
  function sendLetter(blob) {
    var note = line("alert", "Envoi du courrier...")
    if (N) N.sent()
    fetch("/letter" + q + (N ? "&phone=1" : ""), { method: "POST", headers: { "content-type": "image/jpeg" }, body: blob })
      .then(function (r) { note.textContent = r.ok ? "Courrier recu, JARVIS l'analyse..." : "Envoi refuse." })
      .catch(function () { note.textContent = "Envoi impossible : liaison indisponible." })
  }
  $("letterpick").addEventListener("change", function () {
    var file = this.files && this.files[0]
    this.value = ""
    if (file) shrink(file, 2000, .85, sendLetter)
  })

  // ---------- interprete (la traduction est lue par la page elle-meme)
  var LANGS = { en: "Anglais", es: "Espagnol", it: "Italien", de: "Allemand", pt: "Portugais", nl: "Néerlandais", ar: "Arabe", ja: "Japonais", zh: "Chinois" }
  var other = "en", reverse = false, lastAudio = null, player = new Audio()
  try { other = localStorage.getItem("jv-lang") || "en" } catch (e) {}
  Object.keys(LANGS).forEach(function (code) { var o = el("option", "", LANGS[code]); o.value = code; if (code === other) o.selected = true; $("ilang").appendChild(o) })
  function paintDir() { $("idir").textContent = reverse ? LANGS[other] + "  →  Français" : "Français  →  " + LANGS[other] }
  $("ilang").addEventListener("change", function () { other = this.value; try { localStorage.setItem("jv-lang", other) } catch (e) {} paintDir() })
  $("iswap").addEventListener("click", function () { reverse = !reverse; paintDir() })
  function playBase64(b64) {
    if (!b64) return
    player.src = "data:audio/mpeg;base64," + b64
    var p = player.play(); if (p && p.catch) p.catch(function () {})
  }
  $("iform").addEventListener("submit", function (e) {
    e.preventDefault()
    var text = $("itext").value.trim()
    if (!text) return
    $("iout").textContent = "..."
    post("/translate", { text: text, from: reverse ? other : "fr", to: reverse ? "fr" : other })
      .then(function (r) { return r.json() })
      .then(function (d) {
        if (d.error) { $("iout").textContent = "Erreur : " + d.error; return }
        $("iout").textContent = d.text; lastAudio = d.audio; playBase64(d.audio); $("itext").value = ""
      })
      .catch(function () { $("iout").textContent = "Liaison indisponible." })
  })
  $("ireplay").addEventListener("click", function () { playBase64(lastAudio) })
  paintDir()

  // ---------- commandes rapides
  var DECK = [
    ["&#9632;", "STOP", null],
    ["&#9673;", "Parler", "#talk"],
    ["&#9678;", "Salle de contrôle", "#control"],
    ["&#10022;", "Atelier photo", "#forge"],
    ["&#9728;", "Briefing", "briefing"],
    ["&#9790;", "Protocole soirée", "Protocole soirée"],
    ["&#9789;", "Protocole dodo", "Protocole dodo"],
    ["&#10148;", "Protocole départ", "Protocole départ"],
    ["&#9635;", "Ecrans des PC", "#fix"],
    ["&#9881;", "Santé du fixe", "Température du PC fixe"],
    ["&#9654;", "Allumer le fixe", "Allume le PC fixe"],
    ["&#9733;", "Clip !", "Clippe ça"],
    ["&#128263;", "Micro Discord", "Coupe mon micro Discord"],
    ["&#9719;", "Agenda", "Est-ce que j'ai des rendez-vous ?"],
    ["&#9745;", "À faire", "#todo"],
    ["&#9993;", "Mails du jour", "Resume de mes mails"],
    ["&#9645;", "Colis", "Ou en sont mes colis ?"],
    ["&#9776;", "Courrier", "#letter"],
    ["&#8644;", "Interprète", "#interp"],
    ["&#9925;", "Météo", "Quel temps fait-il ?"],
    ["&#9673;", "Sentinelle ON", "Active la sentinelle"],
    ["&#9675;", "Sentinelle OFF", "Desactive la sentinelle"],
    ["&#10074;&#10074;", "Pause musique", "Mets la musique en pause"],
    ["&#128274;", "Verrouiller le PC", "Verrouille le PC"],
    ["&#9733;", "Abonnements", "Mes abonnements"],
    ["&#9752;", "Anniversaires", "Quels sont les prochains anniversaires ?"]
  ]
  DECK.forEach(function (d) {
    var b = el("button", "tile" + (d[2] ? "" : " stop")); b.type = "button"; b.style.animationDelay = (DECK.indexOf(d) * 0.035) + "s"
    var i = el("i"); i.innerHTML = d[0]; b.appendChild(i); b.appendChild(el("span", "", d[1]))
    b.addEventListener("click", function () {
      if (N) N.vibrate(15)
      var a = d[2]
      if (!a) { post("/interrupt").catch(function () {}); if (N) N.hush() }
      else if (a === "#talk") listen()
      else if (a === "#control") openControl()
      else if (a === "#forge") pickPhoto("forge")
      else if (a === "#fix") openFix()
      else if (a === "#letter") pickPhoto("letter")
      else if (a === "#todo") openTodo()
      else if (a === "#interp") { openSheet("interp"); $("itext").focus() }
      else send(a)
    })
    $("deck").appendChild(b)
  })

  // ---------- flux en direct
  function handle(ev, replay) {
    switch (ev.type) {
      case "hello":
        log.textContent = ""; live = {}; forges = {}
        status = ev.status || "idle"; model = ev.model || ""; helloSeen = true
        body.dataset.status = status
        ;(ev.history || []).forEach(function (h) { handle(h, true) })
        if (lastAnswer && !turnOpen) typed = lastAnswer.length > 260 ? lastAnswer.slice(0, 257) + "..." : lastAnswer
        requestAnimationFrame(function () { log.scrollTop = log.scrollHeight })
        break
      case "state": status = ev.status; body.dataset.status = status; break
      case "model": model = ev.name; break
      case "user": line("user", ev.text); if (!replay || !turnOpen) $("said").textContent = ev.text; if (!replay) { pcSaid = true; topic(ev.text); photoTaken() } break
      case "assistant_delta":
        if (!live[ev.id]) live[ev.id] = line("jarvis", "")
        live[ev.id].textContent += ev.delta
        if (Date.now() > readingUntil || nearBottom()) log.scrollTop = log.scrollHeight
        break
      case "assistant_end":
        if (live[ev.id]) { if (ev.text) live[ev.id].textContent = ev.text; delete live[ev.id] }
        else if (ev.text) line("jarvis", ev.text)
        if (ev.text && (!replay || !turnOpen)) lastAnswer = ev.text
        if (!replay) { turnOpen = false; notify(false) }
        // Une tache dictee ou cochee a la voix pendant que la liste est affichee : elle se met a jour.
        if (!replay && !$("todo").hidden) loadTodo()
        break
      case "notice":
        line(ev.level === "error" ? "alert error" : "alert", ev.message)
        if (!replay) {
          logLine(String(ev.message).slice(0, 64).toUpperCase())
          if (ev.level === "error") { sfx("error"); alertFor(2200) }
        }
        break
      case "panel_show": panel(ev.panel, replay); if (!replay) notify(false); break
      case "globe_focus": globe(ev.place); if (!replay) globeScene(ev.place); break
      case "holo": if (!replay) holoEvent(ev.holo); break
      case "forge":
        forgeCard(ev.job, replay)
        if (!replay && ev.job.status === "done") { sfx("done"); logLine("CREATION TERMINEE") }
        if (!replay && ev.job.status === "error") logLine("ATELIER : ECHEC")
        forgeLive = ev.job.status === "queued" || ev.job.status === "running" ? ev.job : forgeLive && forgeLive.id === ev.job.id ? null : forgeLive
        if (!replay && ev.job.status === "done") { notify(false); floatCreation(ev.job) }
        break
      case "alarm_alert":
        line("alert", "ALARME : " + ev.label)
        sfx("alert"); alertFor(6000); logLine("ALARME " + String(ev.label).toUpperCase())
        break
    }
    paintLine(); paintCaption(); pods(); applyState()
  }

  // Demarrage : entree du tableau de bord, son d'allumage, premiere ligne du journal.
  setTimeout(function () {
    var started = function (played) { arrive(); logLine("SYSTEME EN LIGNE"); paintSysId(); applyState(); orbStart(); if (N && !played) sfx("boot") }
    // Quoi qu'il arrive, la sequence ne doit jamais bloquer l'appli.
    try { bootSequence(started) } catch (e) { var b0 = $("bootseq"); if (b0) b0.remove(); started(false) }
    setTimeout(function () { var b1 = $("bootseq"); if (b1) b1.remove() }, 8000)
  }, 60)
  $("ssfx").setAttribute("aria-pressed", String(sfxOn))
  $("ssfx").addEventListener("click", function () {
    sfxOn = !sfxOn
    try { localStorage.setItem("jv-sfx", sfxOn ? "1" : "0") } catch (e) {}
    this.setAttribute("aria-pressed", String(sfxOn))
    if (sfxOn) sfx("done")
  })

  var es = new EventSource("/events" + q)
  es.onopen = function () { online = true; $("offline").hidden = true; paintLine() }
  es.onerror = function () { online = false; body.dataset.online = "false"; $("offline").hidden = false; paintLine() }
  es.onmessage = function (e) {
    if (!online) { online = true; $("offline").hidden = true }
    body.dataset.online = "true"
    var ev; try { ev = JSON.parse(e.data) } catch (err) { return }
    handle(ev, false)
  }
})()
</script>
</body>
</html>`
