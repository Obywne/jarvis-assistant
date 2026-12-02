import { useEffect, useState } from "react"

type WeatherData = {
  temp: number
  wind: number
  condition: string
  code: number
}

const WMO: Record<number, string> = {
  0: "Ciel degage",
  1: "Plutot degage",
  2: "Partiellement nuageux",
  3: "Couvert",
  45: "Brouillard",
  48: "Brouillard givrant",
  51: "Bruine legere",
  53: "Bruine",
  55: "Bruine forte",
  61: "Pluie legere",
  63: "Pluie",
  65: "Forte pluie",
  71: "Neige legere",
  73: "Neige",
  75: "Forte neige",
  80: "Averses legeres",
  81: "Averses",
  82: "Fortes averses",
  95: "Orage",
  96: "Orage avec grele",
  99: "Orage avec forte grele"
}

type Props = {
  metrics: { cpu: number; mem: number }
  model: string
  voice: "ready" | "off" | "error"
}

export function DashboardApp({ metrics, model, voice }: Props) {
  const [time, setTime] = useState(new Date())
  const [weather, setWeather] = useState<WeatherData | null>(null)

  useEffect(() => {
    const id = setInterval(() => setTime(new Date()), 1000)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    const url =
      "https://api.open-meteo.com/v1/forecast?latitude=48.86&longitude=2.35" +
      "&current=temperature_2m,wind_speed_10m,weather_code&timezone=auto"
    fetch(url)
      .then((r) => r.json())
      .then((data: any) => {
        if (!data?.current) return
        setWeather({
          temp: Math.round(data.current.temperature_2m),
          wind: Math.round(data.current.wind_speed_10m),
          condition: WMO[data.current.weather_code] ?? `Code ${data.current.weather_code}`,
          code: data.current.weather_code
        })
      })
      .catch(() => {})
  }, [])

  const date = time.toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric"
  })
  const clock = time.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })

  return (
    <div className="dashboard-app">
      <div className="dashboard-header">
        <div className="dashboard-clock">{clock}</div>
        <div className="dashboard-date">{date}</div>
      </div>

      <div className="dashboard-grid">
        <div className="dashboard-card">
          <div className="dashboard-card-title">METEO</div>
          {weather ? (
            <div className="dashboard-card-body">
              <div className="dashboard-stat-big">{weather.temp} C</div>
              <div className="dashboard-stat-label">{weather.condition}</div>
              <div className="dashboard-stat-sub">Vent : {weather.wind} km/h</div>
            </div>
          ) : (
            <div className="dashboard-card-body dim">Chargement...</div>
          )}
        </div>

        <div className="dashboard-card">
          <div className="dashboard-card-title">SYSTEME</div>
          <div className="dashboard-card-body">
            <div className="dashboard-row">
              <span>CPU</span>
              <span className="dashboard-bar-wrap">
                <span className="dashboard-bar" style={{ width: `${metrics.cpu}%` }} />
              </span>
              <span>{metrics.cpu} %</span>
            </div>
            <div className="dashboard-row">
              <span>RAM</span>
              <span className="dashboard-bar-wrap">
                <span className="dashboard-bar" style={{ width: `${metrics.mem}%` }} />
              </span>
              <span>{metrics.mem} %</span>
            </div>
          </div>
        </div>

        <div className="dashboard-card">
          <div className="dashboard-card-title">STATUS</div>
          <div className="dashboard-card-body">
            <div className="dashboard-field">
              <span className="dashboard-field-key">CERVEAU</span>
              <span className="dashboard-field-val">{model}</span>
            </div>
            <div className="dashboard-field">
              <span className="dashboard-field-key">VOIX</span>
              <span className="dashboard-field-val" data-ok={voice === "ready" ? "1" : "0"}>
                {voice === "ready" ? "ACTIVE" : voice === "off" ? "DESACTIVEE" : "ERREUR"}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
