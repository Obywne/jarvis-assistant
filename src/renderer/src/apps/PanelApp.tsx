import type { PanelBlock, PanelData } from "../../../shared/panel"

/**
 * Rendu du panneau holographique rempli par l'agent.
 * Les blocs apparaissent en cascade, comme un affichage qui se compose.
 */
function Block({ block }: { block: PanelBlock }) {
  switch (block.type) {
    case "heading":
      return <h3 className="pn-heading">{block.text}</h3>

    case "text":
      return <p className={block.dim ? "pn-text pn-dim" : "pn-text"}>{block.text}</p>

    case "fields":
      return (
        <dl className="pn-fields">
          {block.items.map((item, i) => (
            <div key={`${item.key}-${i}`} className="pn-field">
              <dt>{item.key}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
      )

    case "list":
      return (
        <ul className="pn-list">
          {block.items.map((item, i) => (
            <li key={i}>
              <span className="pn-bullet">{block.ordered ? String(i + 1).padStart(2, "0") : "▸"}</span>
              <span>{item}</span>
            </li>
          ))}
        </ul>
      )

    case "table":
      return (
        <div className="pn-table-wrap">
          <table className="pn-table">
            <thead>
              <tr>
                {block.head.map((h, i) => (
                  <th key={i}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td key={c}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )

    case "meter": {
      const pct = Math.max(0, Math.min(100, block.value))
      return (
        <div className="pn-meter">
          <div className="pn-meter-top">
            <span>{block.label}</span>
            <span className="pn-meter-val">
              {pct}
              {block.unit ?? "%"}
            </span>
          </div>
          <div className="pn-meter-track">
            <span style={{ width: `${pct}%` }} />
          </div>
        </div>
      )
    }

    case "code":
      return <pre className="pn-code">{block.text}</pre>

    case "quote":
      return (
        <blockquote className="pn-quote">
          <p>{block.text}</p>
          {block.author && <cite>- {block.author}</cite>}
        </blockquote>
      )

    case "stats":
      return (
        <div className="pn-stats">
          {block.items.map((item, i) => (
            <div key={i} className="pn-stat" data-accent={item.accent ? "1" : undefined}>
              <span className="pn-stat-val">{item.value}</span>
              <span className="pn-stat-lab">{item.label}</span>
            </div>
          ))}
        </div>
      )

    case "divider":
      return <hr className="pn-divider" />

    default:
      return null
  }
}

export function PanelApp({ data }: { data: PanelData | null }) {
  if (!data) {
    return (
      <div className="pn">
        <p className="pn-text pn-dim">Aucune donnée projetée pour l'instant, monsieur.</p>
      </div>
    )
  }

  return (
    <div className="pn" key={data.title}>
      <header className="pn-head">
        <h2 className="pn-title">{data.title}</h2>
        {data.subtitle && <p className="pn-sub">{data.subtitle}</p>}
      </header>

      <div className="pn-body">
        {data.blocks.map((block, i) => (
          <div className="pn-block" key={i} style={{ animationDelay: `${Math.min(i, 12) * 55}ms` }}>
            <Block block={block} />
          </div>
        ))}
      </div>
    </div>
  )
}
