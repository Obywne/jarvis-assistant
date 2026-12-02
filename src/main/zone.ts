import { BrowserWindow, screen } from "electron"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { captureDip } from "./pointer"

/**
 * Zone de l'écran : « demander sur une zone » (Ctrl+Maj+A) et « entourer avec
 * le curseur en parlant ». Idées reprises de Roamies, code original.
 */

type Box = { x: number; y: number; w: number; h: number }
const OUT = join(tmpdir(), "jarvis-zone.png")

let send: (text: string) => void = () => {}
let selecting = false

export function initZone(sender: (text: string) => void) {
  send = sender
  startTrail()
}

// ---------------------------------------------------------------------------
// Sélection à la souris
// ---------------------------------------------------------------------------

const PICKER = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;height:100%;overflow:hidden;cursor:crosshair;background:rgba(2,10,16,.28);font-family:Segoe UI,sans-serif}
#r{position:absolute;border:2px solid #35e8ff;background:rgba(53,232,255,.12);box-shadow:0 0 16px #35e8ff;display:none}
#h{position:absolute;top:18px;left:50%;transform:translateX(-50%);padding:8px 16px;border-radius:10px;background:rgba(3,12,20,.95);color:#d9fbff;border:1px solid #35e8ff;font-size:15px}
</style><div id="h">Encadrez la zone à examiner · Échap pour annuler</div><div id="r"></div><script>
window.__zone=null;let s=null;const r=document.getElementById('r');
addEventListener('mousedown',e=>{s={x:e.clientX,y:e.clientY};r.style.display='block'});
addEventListener('mousemove',e=>{if(!s)return;const x=Math.min(s.x,e.clientX),y=Math.min(s.y,e.clientY);
 r.style.left=x+'px';r.style.top=y+'px';r.style.width=Math.abs(e.clientX-s.x)+'px';r.style.height=Math.abs(e.clientY-s.y)+'px'});
addEventListener('mouseup',e=>{if(!s)return;const x=Math.min(s.x,e.clientX),y=Math.min(s.y,e.clientY),w=Math.abs(e.clientX-s.x),h=Math.abs(e.clientY-s.y);
 window.__zone=(w<12||h<12)?'cancel':{x,y,w,h}});
addEventListener('keydown',e=>{if(e.key==='Escape')window.__zone='cancel'});
</script>`

function pick(): Promise<Box | null> {
  return new Promise((resolve) => {
    const b = screen.getPrimaryDisplay().bounds
    const win = new BrowserWindow({
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
      transparent: true,
      frame: false,
      resizable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      webPreferences: { sandbox: true, contextIsolation: true }
    })
    win.setAlwaysOnTop(true, "screen-saver")
    void win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(PICKER))
    const started = Date.now()
    const timer = setInterval(async () => {
      if (win.isDestroyed()) {
        clearInterval(timer)
        return resolve(null)
      }
      let value: any = null
      try {
        value = await win.webContents.executeJavaScript("window.__zone")
      } catch {
        /* page en chargement */
      }
      if (value || Date.now() - started > 60_000) {
        clearInterval(timer)
        win.destroy()
        resolve(value && value !== "cancel" ? (value as Box) : null)
      }
    }, 120)
  })
}

/** Monsieur encadre une zone ; elle part chez l'agent avec sa question. */
export async function askAboutZone(question?: string): Promise<string> {
  if (selecting) return "Une sélection est déjà en cours."
  selecting = true
  try {
    const box = await pick()
    if (!box) return "Sélection annulée."
    // Laisse le temps à la surcouche de disparaître avant la capture.
    await new Promise((r) => setTimeout(r, 250))
    const ok = await captureDip(box, OUT)
    if (!ok) return "Je n'ai pas pu capturer la zone."
    send(zonePrompt(question))
    return "Zone transmise."
  } finally {
    selecting = false
  }
}

function zonePrompt(question?: string): string {
  const q = question?.trim() || "Explique-moi ce que montre cette zone et dis-moi ce qu'il faut en retenir ou y faire."
  return `[zone] Monsieur vient d'encadrer une zone de son écran, enregistrée dans ${OUT}. Lis cette image avec ton outil de lecture de fichier, puis réponds à sa demande : ${q} Si tu dois lui montrer quelque chose à l'écran, utilise le pointage ou une carte.`
}

// ---------------------------------------------------------------------------
// Cercle tracé avec le curseur pendant qu'il parle
// ---------------------------------------------------------------------------

type Sample = { x: number; y: number; t: number }
let trail: Sample[] = []
let trailTimer: NodeJS.Timeout | null = null

function startTrail() {
  if (trailTimer) return
  trailTimer = setInterval(() => {
    const p = screen.getCursorScreenPoint()
    const last = trail[trail.length - 1]
    if (last && Math.abs(last.x - p.x) < 3 && Math.abs(last.y - p.y) < 3) return
    trail.push({ x: p.x, y: p.y, t: Date.now() })
    const cutoff = Date.now() - 9000
    while (trail.length && trail[0].t < cutoff) trail.shift()
  }, 100)
}

/** Boucle presque fermée dans les dernières secondes : renvoie sa boîte englobante. */
function detectCircle(): Box | null {
  const pts = trail.filter((s) => Date.now() - s.t < 8000)
  if (pts.length < 12) return null
  for (let start = 0; start < pts.length - 10; start++) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    let length = 0
    for (let i = start; i < pts.length; i++) {
      const p = pts[i]
      minX = Math.min(minX, p.x)
      minY = Math.min(minY, p.y)
      maxX = Math.max(maxX, p.x)
      maxY = Math.max(maxY, p.y)
      if (i > start) length += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y)
      const w = maxX - minX
      const h = maxY - minY
      const diag = Math.hypot(w, h)
      if (i - start < 10 || w < 50 || h < 40) continue
      const gap = Math.hypot(p.x - pts[start].x, p.y - pts[start].y)
      // Boucle : retour près du point de départ après un vrai tour (chemin >> diagonale).
      if (gap < diag * 0.3 && length > diag * 2.1) {
        return { x: minX - 10, y: minY - 10, w: w + 20, h: h + 20 }
      }
    }
  }
  return null
}

/**
 * Appelée à chaque commande vocale : si monsieur vient d'encercler quelque
 * chose avec le curseur, la zone est capturée et jointe à sa phrase.
 */
export async function withCircledZone(text: string): Promise<string> {
  const box = detectCircle()
  if (!box) return text
  trail = []
  const ok = await captureDip(box, OUT)
  if (!ok) return text
  return `${text}\n\n[zone] Pendant qu'il parlait, monsieur a encerclé avec le curseur une partie de son écran, enregistrée dans ${OUT} : lis cette image, c'est ce qu'il désigne par « ça », « ici » ou « cette zone ».`
}
