import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"

/**
 * Auto-évolution : JARVIS recompile son propre code et redémarre.
 *
 * Garde-fous, dans l'ordre :
 *   1. `tsc --noEmit` valide les types. En cas d'erreur, rien n'est compilé et
 *      les messages sont renvoyés à l'agent pour qu'il corrige.
 *   2. `npm run build` ne tourne que si l'étape 1 passe.
 *   3. Le redémarrage n'a lieu que si la compilation a réussi - une erreur ne
 *      peut donc jamais laisser JARVIS dans un état qui ne démarre plus.
 */
export type RebuildResult = { ok: boolean; stage: "typecheck" | "build" | "done"; output: string }

function run(root: string, exe: string, args: string[], timeout: number): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const node = join(process.env.LOCALAPPDATA ?? "", "Programs", "nodejs")
    // Node refuse de lancer un .cmd directement (restriction de sécurité) :
    // on passe par cmd.exe, qui sait les exécuter.
    const quoted = [exe, ...args].map((part) => (/[\s"]/.test(part) ? `"${part}"` : part)).join(" ")
    // `/s` + guillemets englobants : cmd.exe retire la paire extérieure et
    // conserve les chemins contenant des espaces (« Projet par défaut »).
    execFile(
      process.env.COMSPEC ?? "cmd.exe",
      ["/d", "/s", "/c", `"${quoted}"`],
      {
        windowsVerbatimArguments: true,
        cwd: root,
        windowsHide: true,
        timeout,
        maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, PATH: `${node};${process.env.PATH ?? ""}` }
      },
      (error, stdout, stderr) => {
        const out = [stdout, stderr].filter((p) => p && p.trim()).join("\n").trim()
        const code = error ? ((error as any).code ?? 1) : 0
        resolve({ code: typeof code === "number" ? code : 1, out })
      }
    )
  })
}

/** Racine du projet : le dossier qui contient package.json. */
export function projectRoot(appPath: string): string | null {
  return existsSync(join(appPath, "package.json")) ? appPath : null
}

export async function rebuild(root: string): Promise<RebuildResult> {
  const tsc = join(root, "node_modules", ".bin", "tsc.cmd")
  const npm = join(process.env.LOCALAPPDATA ?? "", "Programs", "nodejs", "npm.cmd")

  if (!existsSync(tsc) || !existsSync(npm)) {
    return { ok: false, stage: "typecheck", output: "Outils de compilation introuvables (tsc / npm)." }
  }

  const types = await run(root, tsc, ["--noEmit"], 300_000)
  if (types.code !== 0) {
    return { ok: false, stage: "typecheck", output: types.out || "Erreurs de types." }
  }

  const built = await run(root, npm, ["run", "build"], 420_000)
  if (built.code !== 0) {
    return { ok: false, stage: "build", output: built.out || "Échec de la compilation." }
  }

  return { ok: true, stage: "done", output: built.out.split(/\r?\n/).slice(-6).join("\n") }
}
