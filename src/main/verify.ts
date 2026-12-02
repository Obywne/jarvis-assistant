import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"

/**
 * Verification de ce que JARVIS telecharge avant de s'en servir.
 *
 * Chaque fichier a une empreinte attendue, inscrite dans le code a cote de son
 * adresse et de sa version. Un fichier qui ne lui correspond pas (source
 * compromise, telechargement altere ou incomplet) est refuse : il n'est jamais
 * execute.
 */

function digest(path: string, algorithm: "sha256" | "sha512"): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const hash = createHash(algorithm)
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => resolve(hash.digest()))
      .on("error", reject)
  })
}

/**
 * Le fichier correspond-il a l'empreinte attendue ? Deux ecritures acceptees :
 * « sha512-<base64> » (registre npm) et « sha256:<hexadecimal> » (GitHub, Hugging Face).
 */
export async function matches(path: string, expected: string): Promise<boolean> {
  try {
    if (expected.startsWith("sha512-")) {
      return (await digest(path, "sha512")).toString("base64") === expected.slice(7)
    }
    if (expected.startsWith("sha256:")) {
      return (await digest(path, "sha256")).toString("hex") === expected.slice(7).toLowerCase()
    }
  } catch {
    /* fichier illisible */
  }
  return false
}

/**
 * Le programme est-il signe par Microsoft, signature valide ? Pour les
 * installeurs officiels de Microsoft, dont l'adresse ne designe pas une version
 * figee : la signature tient lieu d'empreinte.
 */
export function signedByMicrosoft(path: string): Promise<boolean> {
  return signedBy(path, "Microsoft Corporation")
}

/** Le programme porte-t-il une signature valide de cet editeur (champ « O= » du certificat) ? */
export function signedBy(path: string, organisation: string): Promise<boolean> {
  const wanted = organisation.replace(/[^\w .,-]/g, "")
  const script = `$s = Get-AuthenticodeSignature -LiteralPath '${path.replace(/'/g, "''")}'; if ($s.Status -eq 'Valid' -and $s.SignerCertificate.Subject -like '*O=${wanted}*') { 'oui' } else { 'non' }`
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      { windowsHide: true, timeout: 60_000 },
      (error, stdout) => resolve(!error && /oui/.test(String(stdout)))
    )
  })
}
