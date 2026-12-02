import { useEffect, useState } from "react"

/** Ecran du PC fixe, rafraichi en continu tant que la fenetre est ouverte. */
export function FixScreenApp() {
  const [image, setImage] = useState<string | null>(null)
  const [at, setAt] = useState<Date | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let alive = true
    const loop = async () => {
      while (alive) {
        const started = Date.now()
        const shot = await window.jarvis.fixShot().catch(() => null)
        if (!alive) return
        if (shot) {
          setImage(`data:image/jpeg;base64,${shot}`)
          setAt(new Date())
          setError(false)
        } else {
          setError(true)
        }
        await new Promise((resolve) => setTimeout(resolve, Math.max(1500, 4000 - (Date.now() - started))))
      }
    }
    void loop()
    return () => {
      alive = false
    }
  }, [])

  return (
    <div className="fixscreen-app">
      {image ? <img className="fixscreen-img" src={image} alt="Ecran du PC fixe" /> : <div className="fixscreen-wait">Liaison avec le PC fixe...</div>}
      <div className="fixscreen-bar">
        <span className="fixscreen-dot" data-ok={error ? "0" : "1"} />
        {error ? "Indisponible : l'agent JARVIS doit etre installe sur le PC fixe." : at ? `Image de ${at.toLocaleTimeString("fr-FR")}` : "Connexion..."}
      </div>
    </div>
  )
}
