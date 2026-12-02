import { app, BrowserWindow, screen } from "electron"
import { execFile } from "node:child_process"
import { readFile, writeFile, mkdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

/**
 * Pointage visuel : une surcouche transparente, au-dessus de toutes les
 * fenêtres, qui entoure l'élément à cliquer et affiche une légende.
 *
 * Idée reprise de Roamies (entourer le bon bouton, guider pas à pas), code
 * entièrement original. Le parcours est écrit sur disque à chaque pas : si
 * JARVIS redémarre, il reprend exactement là où il s'était arrêté.
 */

export type PointStep = {
  label: string
  /** Texte de l'élément à retrouver dans l'interface Windows (prioritaire). */
  find?: string
  /** Sinon, rectangle en pixels réels de l'écran. */
  x?: number
  y?: number
  w?: number
  h?: number
}

type Walk = { title: string; steps: PointStep[]; index: number; updated: number }
type Rect = { x: number; y: number; w: number; h: number; name?: string }

let file = ""
let overlay: BrowserWindow | null = null
let walk: Walk | null = null
let dwellTimer: NodeJS.Timeout | null = null
let dwellSince = 0
let current: Rect | null = null
let physical = { w: 0, h: 0 }
let announce: (text: string) => void = () => {}

const HTML = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;height:100%;overflow:hidden;background:transparent;font-family:Segoe UI,system-ui,sans-serif}
#ring{position:absolute;border:3px solid #35e8ff;border-radius:14px;box-shadow:0 0 18px #35e8ff,inset 0 0 14px rgba(53,232,255,.45);display:none;animation:p 1.1s ease-in-out infinite}
@keyframes p{0%,100%{transform:scale(1);opacity:1}50%{transform:scale(1.06);opacity:.65}}
#tip{position:absolute;display:none;max-width:360px;padding:10px 14px;border-radius:10px;background:rgba(3,12,20,.94);color:#d9fbff;border:1px solid #35e8ff;box-shadow:0 0 16px rgba(53,232,255,.5);font-size:15px;line-height:1.35}
.card{position:absolute;max-width:420px;padding:12px 16px;border-radius:12px;background:rgba(3,12,20,.95);color:#d9fbff;border:1px solid #35e8ff;box-shadow:0 0 18px rgba(53,232,255,.5);font-size:15px;line-height:1.4;animation:in .35s ease-out}
.card h4{margin:0 0 6px;color:#ffcf5a;font-size:13px;letter-spacing:.14em}
.under{position:absolute;height:3px;background:#ffcf5a;box-shadow:0 0 10px #ffcf5a;border-radius:2px}
@keyframes in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
#tip b{color:#ffcf5a;font-size:12px;letter-spacing:.14em;display:block;margin-bottom:3px}
</style><div id="ring"></div><div id="tip"></div><script>
function show(r,n,total,label,W,H){
  const ring=document.getElementById('ring'),tip=document.getElementById('tip');
  const pad=8;ring.style.display='block';
  ring.style.left=(r.x-pad)+'px';ring.style.top=(r.y-pad)+'px';
  ring.style.width=(r.w+pad*2-6)+'px';ring.style.height=(r.h+pad*2-6)+'px';
  tip.innerHTML='<b>'+(total>1?'ÉTAPE '+n+' / '+total:'ICI')+'</b>'+label.replace(/[<>&]/g,'');
  tip.style.display='block';
  const below=r.y+r.h+pad+14,top=below+tip.offsetHeight>H?Math.max(8,r.y-pad-14-tip.offsetHeight):below;
  tip.style.top=top+'px';tip.style.left=Math.max(8,Math.min(W-tip.offsetWidth-8,r.x))+'px';
}
function hide(){document.getElementById('ring').style.display='none';document.getElementById('tip').style.display='none';document.querySelectorAll('.card,.under').forEach(e=>e.remove())}
function card(x,y,title,text){const c=document.createElement('div');c.className='card';c.innerHTML='<h4>'+title.replace(/[<>&]/g,'')+'</h4>'+text.replace(/[<>&]/g,'');c.style.left=x+'px';c.style.top=y+'px';document.body.appendChild(c);
  const r=c.getBoundingClientRect();if(r.right>innerWidth-8)c.style.left=Math.max(8,innerWidth-r.width-8)+'px';if(r.bottom>innerHeight-8)c.style.top=Math.max(8,innerHeight-r.height-8)+'px'}
function under(x,y,w){const u=document.createElement('div');u.className='under';u.style.left=x+'px';u.style.top=y+'px';u.style.width=w+'px';document.body.appendChild(u)}
</script>`

const FIND_SCRIPT = `
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type @'
using System;using System.Runtime.InteropServices;
public class D{[DllImport("user32.dll")]public static extern bool SetProcessDPIAware();[DllImport("user32.dll")]public static extern int GetSystemMetrics(int i);}
'@
[D]::SetProcessDPIAware() | Out-Null
$w=[D]::GetSystemMetrics(0);$h=[D]::GetSystemMetrics(1)
$q=$args[0]; $skip=@($args[1] -split ',' | ForEach-Object { [int]$_ })
if (-not $q) { @{screenW=$w;screenH=$h}|ConvertTo-Json -Compress; exit }
$root=[Windows.Automation.AutomationElement]::RootElement
$wins=$root.FindAll([Windows.Automation.TreeScope]::Children,[Windows.Automation.Condition]::TrueCondition)
foreach($win in $wins){
  try{ if($skip -contains $win.Current.ProcessId){continue}
       $r=$win.Current.BoundingRectangle; if($r.IsEmpty -or $win.Current.IsOffscreen){continue}
       $all=$win.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
       $best=$null
       foreach($e in $all){
         $n=$e.Current.Name; if(-not $n){continue}
         if($n.IndexOf($q,[StringComparison]::OrdinalIgnoreCase) -lt 0){continue}
         if($e.Current.IsOffscreen){continue}
         $b=$e.Current.BoundingRectangle; if($b.IsEmpty -or $b.Width -lt 6 -or $b.Height -lt 6){continue}
         if(-not $best -or $n.Length -lt $best.Current.Name.Length){$best=$e}
       }
       if($best){ $b=$best.Current.BoundingRectangle
         @{x=[int]$b.X;y=[int]$b.Y;w=[int]$b.Width;h=[int]$b.Height;name=$best.Current.Name;screenW=$w;screenH=$h}|ConvertTo-Json -Compress; exit }
  }catch{}
}
@{error='introuvable';screenW=$w;screenH=$h}|ConvertTo-Json -Compress
`

function runFind(query: string): Promise<any> {
  return new Promise((resolve) => {
    const script = join(tmpdir(), "jarvis-find.ps1")
    void writeFile(script, FIND_SCRIPT, "utf8").then(() => {
      const skip = [process.pid, ...app.getAppMetrics().map((m) => m.pid)].join(",")
      execFile(
        "powershell.exe",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, query, skip],
        { timeout: 25_000, windowsHide: true, maxBuffer: 1024 * 256 },
        (error, stdout) => {
          try {
            resolve(JSON.parse(stdout.trim().split(/\r?\n/).pop() ?? "{}"))
          } catch {
            resolve({ error: error?.message ?? "lecture impossible" })
          }
        }
      )
    })
  })
}

async function ensurePhysical() {
  if (physical.w) return
  const info = await runFind("")
  if (info?.screenW) physical = { w: info.screenW, h: info.screenH }
}

function toDip(rect: Rect): Rect {
  const b = screen.getPrimaryDisplay().bounds
  const kx = physical.w ? b.width / physical.w : 1
  const ky = physical.h ? b.height / physical.h : 1
  return { x: rect.x * kx, y: rect.y * ky, w: rect.w * kx, h: rect.h * ky, name: rect.name }
}

function ensureOverlay(): BrowserWindow {
  if (overlay && !overlay.isDestroyed()) return overlay
  const b = screen.getPrimaryDisplay().bounds
  overlay = new BrowserWindow({
    x: b.x,
    y: b.y,
    width: b.width,
    height: b.height,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true }
  })
  overlay.setIgnoreMouseEvents(true)
  overlay.setAlwaysOnTop(true, "screen-saver")
  void overlay.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(HTML))
  overlay.on("closed", () => (overlay = null))
  return overlay
}

async function persist() {
  if (!file) return
  try {
    await mkdir(dirname(file), { recursive: true })
    if (walk) await writeFile(file, JSON.stringify({ ...walk, updated: Date.now() }, null, 2), "utf8")
    else await writeFile(file, "null", "utf8")
  } catch {
    /* écriture impossible : le parcours continue en mémoire */
  }
}

function stopDwell() {
  if (dwellTimer) clearInterval(dwellTimer)
  dwellTimer = null
  dwellSince = 0
}

/** Le pas est considéré accompli quand le curseur reste posé sur la cible. */
function startDwell() {
  stopDwell()
  dwellTimer = setInterval(() => {
    if (!walk || !current) return
    const p = screen.getCursorScreenPoint()
    const pad = 10
    const inside = p.x >= current.x - pad && p.x <= current.x + current.w + pad && p.y >= current.y - pad && p.y <= current.y + current.h + pad
    if (!inside) {
      dwellSince = 0
      return
    }
    if (!dwellSince) dwellSince = Date.now()
    else if (Date.now() - dwellSince > 1400) void next()
  }, 200)
}

async function showCurrent(resumed = false): Promise<string> {
  if (!walk) return "Aucun parcours en cours."
  const step = walk.steps[walk.index]
  if (!step) return finish()
  // L'étape courante est sauvegardée avant toute recherche : même introuvable
  // à l'écran, elle sera reprise après un redémarrage.
  await persist()
  await ensurePhysical()

  let rect: Rect | null = null
  if (step.find) {
    const found = await runFind(step.find)
    if (found?.x !== undefined) {
      if (found.screenW) physical = { w: found.screenW, h: found.screenH }
      rect = { x: found.x, y: found.y, w: found.w, h: found.h, name: found.name }
    }
  } else if (step.x !== undefined && step.y !== undefined) {
    rect = { x: step.x, y: step.y, w: step.w ?? 60, h: step.h ?? 40 }
  }
  if (!rect) {
    return `Je ne retrouve pas « ${step.find ?? step.label} » à l'écran. Ouvrez la fenêtre concernée puis dites « suivant » ou relancez le pointage.`
  }

  current = toDip(rect)
  const win = ensureOverlay()
  const draw = () => {
    const b = screen.getPrimaryDisplay().bounds
    const label = (resumed ? "(reprise) " : "") + step.label
    void win.webContents
      .executeJavaScript(`show(${JSON.stringify(current)},${walk!.index + 1},${walk!.steps.length},${JSON.stringify(label)},${b.width},${b.height})`)
      .then(() => win.showInactive())
  }
  if (win.webContents.isLoading()) win.webContents.once("did-finish-load", draw)
  else draw()
  startDwell()
  await persist()
  return step.label
}

function finish(): string {
  stopDwell()
  walk = null
  current = null
  if (overlay && !overlay.isDestroyed()) {
    void overlay.webContents.executeJavaScript("hide()").catch(() => {})
    overlay.hide()
  }
  void persist()
  return "Parcours terminé."
}

const INPUT_SCRIPT = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;using System.Runtime.InteropServices;
public class I{[DllImport("user32.dll")]public static extern bool SetProcessDPIAware();[DllImport("user32.dll")]public static extern bool SetCursorPos(int x,int y);[DllImport("user32.dll")]public static extern void mouse_event(uint f,int dx,int dy,int d,int e);}
'@
[I]::SetProcessDPIAware() | Out-Null
$act=$args[0]; $x=[int]$args[1]; $y=[int]$args[2]; $text=$args[3]
function Click($n,$right){ $d= if($right){8}else{2}; $u= if($right){16}else{4}
  1..$n | ForEach-Object { [I]::mouse_event($d,0,0,0,0); [I]::mouse_event($u,0,0,0,0); Start-Sleep -Milliseconds 70 } }
switch($act){
  'move'  { [I]::SetCursorPos($x,$y) | Out-Null }
  'click' { [I]::SetCursorPos($x,$y) | Out-Null; Start-Sleep -Milliseconds 80; Click 1 $false }
  'dblclick' { [I]::SetCursorPos($x,$y) | Out-Null; Start-Sleep -Milliseconds 80; Click 2 $false }
  'rightclick' { [I]::SetCursorPos($x,$y) | Out-Null; Start-Sleep -Milliseconds 80; Click 1 $true }
  'scroll' { [I]::mouse_event(0x800,0,0,[int]$text,0) }
  'type'  { Set-Clipboard -Value $text; Start-Sleep -Milliseconds 80; [Windows.Forms.SendKeys]::SendWait('^v') }
  'key'   { [Windows.Forms.SendKeys]::SendWait($text) }
}
`

function sendKeysSyntax(combo: string): string {
  const map: Record<string, string> = { enter: "{ENTER}", entree: "{ENTER}", tab: "{TAB}", echap: "{ESC}", esc: "{ESC}", suppr: "{DEL}", delete: "{DEL}", retour: "{BACKSPACE}", backspace: "{BACKSPACE}", haut: "{UP}", bas: "{DOWN}", gauche: "{LEFT}", droite: "{RIGHT}", debut: "{HOME}", fin: "{END}", f5: "{F5}", f11: "{F11}", espace: " " }
  const parts = combo.toLowerCase().split("+").map((p) => p.trim())
  const key = parts.pop() ?? ""
  const mods = parts.map((m) => (m === "ctrl" ? "^" : m === "alt" ? "%" : m === "maj" || m === "shift" ? "+" : "")).join("")
  const base = map[key] ?? (key.length === 1 ? (/[+^%~(){}\[\]]/.test(key) ? `{${key}}` : key) : `{${key.toUpperCase()}}`)
  return mods + base
}

function runInput(action: string, x: number, y: number, text = ""): Promise<void> {
  return new Promise((resolve) => {
    const script = join(tmpdir(), "jarvis-input.ps1")
    void writeFile(script, INPUT_SCRIPT, "utf8").then(() => {
      execFile(
        "powershell.exe",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, action, String(Math.round(x)), String(Math.round(y)), text],
        { timeout: 15_000, windowsHide: true },
        () => resolve()
      )
    })
  })
}

async function locate(target: { find?: string; x?: number; y?: number }): Promise<Rect | null> {
  await ensurePhysical()
  if (target.find) {
    const f = await runFind(target.find)
    if (f?.x === undefined) return null
    if (f.screenW) physical = { w: f.screenW, h: f.screenH }
    return { x: f.x, y: f.y, w: f.w, h: f.h, name: f.name }
  }
  if (target.x !== undefined && target.y !== undefined) return { x: target.x, y: target.y, w: 48, h: 32 }
  return null
}

/** Anneau + légende, puis geste réel : monsieur voit ce que JARVIS s'apprête à faire. */
async function flash(rect: Rect, label: string) {
  const win = ensureOverlay()
  const d = toDip(rect)
  const b = screen.getPrimaryDisplay().bounds
  const draw = () =>
    win.webContents
      .executeJavaScript(`show(${JSON.stringify(d)},1,1,${JSON.stringify(label)},${b.width},${b.height})`)
      .then(() => win.showInactive())
  if (win.webContents.isLoading()) await new Promise<void>((r) => win.webContents.once("did-finish-load", () => r()))
  await draw()
  await new Promise((r) => setTimeout(r, 650))
}

function hideOverlayIfIdle() {
  if (walk || !overlay || overlay.isDestroyed()) return
  void overlay.webContents.executeJavaScript("hide()").catch(() => {})
  overlay.hide()
}

/** Pilotage direct : click, dblclick, rightclick, move, type, key, scroll. */
export async function act(
  kind: "click" | "dblclick" | "rightclick" | "move" | "type" | "key" | "scroll",
  opts: { find?: string; x?: number; y?: number; text?: string; label?: string }
): Promise<string> {
  if (kind === "key") {
    const keys = sendKeysSyntax(opts.text ?? "")
    await runInput("key", 0, 0, keys)
    return `Touche ${opts.text} envoyée.`
  }
  if (kind === "scroll") {
    await runInput("scroll", 0, 0, String(Math.round(Number(opts.text ?? "-3") * 120)))
    return "Défilement effectué."
  }
  if (kind === "type" && opts.find === undefined && opts.x === undefined) {
    await runInput("type", 0, 0, opts.text ?? "")
    return "Texte saisi."
  }
  const rect = await locate(opts)
  if (!rect) return `Je ne retrouve pas « ${opts.find ?? "la cible"} » à l'écran.`
  const verbs: Record<string, string> = { click: "Je clique ici", dblclick: "Double clic ici", rightclick: "Clic droit ici", move: "Je déplace le curseur ici", type: "Je saisis ici" }
  await flash(rect, opts.label ?? verbs[kind] ?? "ici")
  const cx = rect.x + rect.w / 2
  const cy = rect.y + rect.h / 2
  if (kind === "type") {
    await runInput("click", cx, cy)
    await runInput("type", 0, 0, opts.text ?? "")
  } else {
    await runInput(kind, cx, cy)
  }
  hideOverlayIfIdle()
  return `${verbs[kind]} : fait${rect.name ? ` (« ${rect.name} »)` : ""}.`
}

/**
 * Carte d'explication posée à l'écran, à côté de ce que lit monsieur (cible
 * trouvée par son texte) ou près du curseur ; `underline` souligne la cible.
 * Elle reste jusqu'à `point stop` ou 60 s.
 */
export async function drawCard(opts: { title: string; text: string; find?: string; x?: number; y?: number; underline?: boolean }): Promise<string> {
  await ensurePhysical()
  const win = ensureOverlay()
  let at = screen.getCursorScreenPoint()
  let target: Rect | null = null
  if (opts.find || opts.x !== undefined) {
    target = await locate({ find: opts.find, x: opts.x, y: opts.y })
    if (!target) return `Je ne retrouve pas « ${opts.find} » à l'écran.`
    const d = toDip(target)
    at = { x: d.x + d.w + 14, y: d.y }
    if (opts.underline) {
      if (win.webContents.isLoading()) await new Promise<void>((r) => win.webContents.once("did-finish-load", () => r()))
      await win.webContents.executeJavaScript(`under(${d.x},${d.y + d.h + 2},${d.w})`)
    }
  } else {
    at = { x: at.x + 24, y: at.y + 24 }
  }
  if (win.webContents.isLoading()) await new Promise<void>((r) => win.webContents.once("did-finish-load", () => r()))
  await win.webContents.executeJavaScript(`card(${at.x},${at.y},${JSON.stringify(opts.title)},${JSON.stringify(opts.text)})`)
  win.showInactive()
  setTimeout(() => {
    if (!walk) {
      void win.webContents.executeJavaScript("hide()").catch(() => {})
      win.hide()
    }
  }, 60_000)
  return "Carte affichée."
}

const SHOT_SCRIPT = `
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;using System.Runtime.InteropServices;
public class S{[DllImport("user32.dll")]public static extern bool SetProcessDPIAware();}
'@
[S]::SetProcessDPIAware() | Out-Null
$x=[int]$args[0];$y=[int]$args[1];$w=[int]$args[2];$h=[int]$args[3]
$b=New-Object Drawing.Bitmap($w,$h)
[Drawing.Graphics]::FromImage($b).CopyFromScreen($x,$y,0,0,$b.Size)
$b.Save($args[4],[Drawing.Imaging.ImageFormat]::Png)
`

/** Capture une zone donnée en coordonnées d'interface (DIP) et renvoie le chemin du PNG. */
export async function captureDip(r: { x: number; y: number; w: number; h: number }, out: string): Promise<boolean> {
  await ensurePhysical()
  const b = screen.getPrimaryDisplay().bounds
  const kx = physical.w ? physical.w / b.width : 1
  const ky = physical.h ? physical.h / b.height : 1
  const script = join(tmpdir(), "jarvis-shot.ps1")
  await writeFile(script, SHOT_SCRIPT, "utf8")
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, String(Math.round(r.x * kx)), String(Math.round(r.y * ky)), String(Math.max(8, Math.round(r.w * kx))), String(Math.max(8, Math.round(r.h * ky))), out],
      { timeout: 20_000, windowsHide: true },
      (error) => resolve(!error)
    )
  })
}

export function initPointer(path: string, say: (text: string) => void) {
  file = path
  announce = say
}

/** Lance un parcours (un seul pas pour un simple pointage). */
export async function startWalk(title: string, steps: PointStep[]): Promise<string> {
  if (!steps.length) return "Aucune étape à montrer."
  walk = { title, steps, index: 0, updated: Date.now() }
  return showCurrent()
}

export async function next(): Promise<string> {
  if (!walk) return "Aucun parcours en cours."
  walk.index += 1
  if (walk.index >= walk.steps.length) return finish()
  return showCurrent()
}

export async function previous(): Promise<string> {
  if (!walk) return "Aucun parcours en cours."
  walk.index = Math.max(0, walk.index - 1)
  return showCurrent()
}

export function clearPointer(): string {
  return finish()
}

export function pointerActive(): boolean {
  return walk !== null
}

export function pointerStatus(): string {
  if (!walk) return "Aucun parcours en cours."
  return `${walk.title} : étape ${walk.index + 1} sur ${walk.steps.length}, « ${walk.steps[walk.index]?.label ?? ""} ».`
}

/** Au démarrage : reprend le parcours interrompu par un redémarrage. */
export async function restorePointer(): Promise<void> {
  if (!file) return
  try {
    const saved = JSON.parse((await readFile(file, "utf8")).replace(/^﻿/, "")) as Walk | null
    // Un parcours abandonné depuis plus de 12 h n'a plus de sens.
    if (!saved || !saved.steps?.length || Date.now() - (saved.updated ?? 0) > 12 * 3600_000) return
    walk = saved
    const label = await showCurrent(true)
    announce(`Je reprends le guidage là où nous nous étions arrêtés, monsieur : ${label}.`)
  } catch {
    /* pas de parcours sauvegardé */
  }
}
