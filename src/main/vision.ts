/**
 * Vision : capture l'ecran et envoie l'image a Claude pour analyse.
 *
 * "Jarvis, regarde mon ecran" -> screenshot -> Claude Vision -> reponse.
 * L'image est encodee en base64 JPEG, reduite a 1280px de large max.
 */
import { execFile } from "node:child_process"
import { readFile, unlink } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { fr } from "./fr"

/** Capture l'ecran via PowerShell et retourne le JPEG en base64. */
export async function captureScreen(): Promise<string> {
  const path = join(tmpdir(), `jarvis-screen-${Date.now()}.jpg`)

  const script = `
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$area = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap $area.Width, $area.Height
$gfx = [System.Drawing.Graphics]::FromImage($bmp)
$gfx.CopyFromScreen($area.Left, $area.Top, 0, 0, $bmp.Size)
# Reduit a 1280 de large max pour limiter la taille
$maxW = 1280
if ($bmp.Width -gt $maxW) {
  $ratio = $maxW / $bmp.Width
  $newH = [int]($bmp.Height * $ratio)
  $resized = New-Object System.Drawing.Bitmap $maxW, $newH
  $g2 = [System.Drawing.Graphics]::FromImage($resized)
  $g2.DrawImage($bmp, 0, 0, $maxW, $newH)
  $g2.Dispose()
  $bmp.Dispose()
  $bmp = $resized
}
$enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$params = New-Object System.Drawing.Imaging.EncoderParameters(1)
$params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, 75)
$bmp.Save('${path.replace(/'/g, "''")}', $enc, $params)
$gfx.Dispose()
$bmp.Dispose()
`
  await new Promise<void>((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
      { timeout: 10_000, windowsHide: true },
      (error) => (error ? reject(error) : resolve())
    )
  })

  const buffer = await readFile(path)
  await unlink(path).catch(() => {})
  return buffer.toString("base64")
}

/** Detection de la demande de vision. */
const VISION = fr(/\b(?:regarde|vois|lis|analyse|qu[''](?:est[-\s]ce|y\s+a).+(?:[ée]cran|affich|devant)|capture|screenshot|mon\s+[ée]cran|ce\s+que\s+(?:tu\s+vois|je\s+vois))\b/i)

export function isVision(text: string): boolean {
  return VISION.test(text)
}
