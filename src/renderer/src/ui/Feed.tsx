export type ActionItem = {
  id: string
  name: string
  status: "running" | "ok" | "error"
  input?: unknown
  output?: string
  error?: string
  startedAt: number
  endedAt?: number
}

function preview(value: unknown): string {
  if (value === undefined || value === null) return ""
  if (typeof value === "string") return value
  try {
    const text = JSON.stringify(value)
    return text.length > 240 ? `${text.slice(0, 240)}…` : text
  } catch {
    return String(value)
  }
}

function duration(item: ActionItem): string {
  const end = item.endedAt ?? Date.now()
  const ms = Math.max(0, end - item.startedAt)
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`
}

export function Feed({ actions }: { actions: ActionItem[] }) {
  return (
    <aside className="feed">
      <div className="feed-head">
        <span>JOURNAL D'EXÉCUTION</span>
        <span className="feed-count">{actions.length}</span>
      </div>

      <div className="feed-list">
        {actions.length === 0 && <p className="feed-empty">Aucune action pour l'instant.</p>}

        {actions
          .slice()
          .reverse()
          .map((action) => (
            <article key={action.id} className="card" data-status={action.status}>
              <div className="card-top">
                <span className="card-dot" />
                <span className="card-name">{action.name}</span>
                <span className="card-time">{duration(action)}</span>
              </div>

              {action.input !== undefined && <pre className="card-io">{preview(action.input)}</pre>}
              {action.error && <pre className="card-io card-error">{action.error}</pre>}
              {!action.error && action.output && <pre className="card-io card-out">{preview(action.output)}</pre>}
            </article>
          ))}
      </div>
    </aside>
  )
}
