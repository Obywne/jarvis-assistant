import { useState } from "react"
import { SKILLS, type Skill } from "../../../shared/skills"

/**
 * Panneau « CAPACITÉS » : ce que JARVIS sait faire, et ce qu'il reste à brancher.
 * Cliquer sur une capacité en montre le détail ; cliquer sur un exemple
 * l'envoie directement à l'agent.
 */
export function SkillsApp({ onSend }: { onSend: (text: string) => void }) {
  const [open, setOpen] = useState<string | null>(SKILLS[0]?.id ?? null)
  const ready = SKILLS.filter((s) => s.state === "ready")
  const setup = SKILLS.filter((s) => s.state === "setup")

  const card = (skill: Skill) => {
    const active = open === skill.id
    return (
      <article key={skill.id} className="skill" data-state={skill.state} data-open={active ? "1" : undefined}>
        <button type="button" className="skill-head" onClick={() => setOpen(active ? null : skill.id)}>
          <span className="skill-glyph">{skill.glyph}</span>
          <span className="skill-label">{skill.label}</span>
          <span className="skill-state">{skill.state === "ready" ? "ACTIVE" : "À BRANCHER"}</span>
        </button>

        {active && (
          <div className="skill-body">
            <p className="skill-summary">{skill.summary}</p>

            {skill.setup && <p className="skill-setup">{skill.setup}</p>}

            <div className="skill-examples">
              {skill.examples.map((example) => (
                <button
                  type="button"
                  key={example}
                  className="skill-example"
                  onClick={() => onSend(example.replace(/^Jarvis,\s*/i, ""))}
                  title="Envoyer cette commande"
                >
                  « {example} »
                </button>
              ))}
            </div>
          </div>
        )}
      </article>
    )
  }

  return (
    <div className="skills">
      <div className="skills-stats">
        <div>
          <span className="skills-num">{ready.length}</span>
          <span className="skills-cap">opérationnelles</span>
        </div>
        <div>
          <span className="skills-num skills-num-gold">{setup.length}</span>
          <span className="skills-cap">à brancher</span>
        </div>
      </div>

      <div className="skills-list">
        <span className="skills-group">SYSTÈMES OPÉRATIONNELS</span>
        {ready.map(card)}
        <span className="skills-group">EXTENSIONS DISPONIBLES</span>
        {setup.map(card)}
      </div>
    </div>
  )
}
