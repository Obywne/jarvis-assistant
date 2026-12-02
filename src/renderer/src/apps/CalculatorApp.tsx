import { useEffect, useRef, useState } from "react"
import type { CalcSeed } from "./types"

function evaluate(raw: string): number {
  const text = raw
    .replace(/,/g, ".")
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/−/g, "-") + " "
  let index = 0

  const skip = () => {
    while (text[index] === " ") index += 1
  }

  const expression = (): number => {
    let value = term()
    skip()
    while (text[index] === "+" || text[index] === "-") {
      const operator = text[index]
      index += 1
      const right = term()
      value = operator === "+" ? value + right : value - right
      skip()
    }
    return value
  }

  const term = (): number => {
    let value = factor()
    skip()
    while (text[index] === "*" || text[index] === "/" || text[index] === "%") {
      const operator = text[index]
      index += 1
      const right = factor()
      if (operator === "*") value *= right
      else if (operator === "/") value /= right
      else value %= right
      skip()
    }
    return value
  }

  const factor = (): number => {
    skip()
    if (text[index] === "(") {
      index += 1
      const value = expression()
      skip()
      if (text[index] === ")") index += 1
      return value
    }
    if (text[index] === "+" || text[index] === "-") {
      const operator = text[index]
      index += 1
      const value = factor()
      return operator === "-" ? -value : value
    }

    const start = index
    while (/[0-9.]/.test(text[index] ?? "")) index += 1
    if (start === index) throw new Error("Expression invalide")
    const value = Number(text.slice(start, index))
    if (!Number.isFinite(value)) throw new Error("Expression invalide")
    return value
  }

  const result = expression()
  skip()
  if (index < text.trimEnd().length) throw new Error("Expression invalide")
  return result
}

const format = (value: number) => {
  if (!Number.isFinite(value)) return "ERREUR"
  return Number(value.toPrecision(12)).toLocaleString("fr-FR", { maximumFractionDigits: 10 })
}

const KEYS = [
  ["C", "(", ")", "÷"],
  ["7", "8", "9", "×"],
  ["4", "5", "6", "−"],
  ["1", "2", "3", "+"],
  ["0", ".", "%", "="]
]

export function CalculatorApp({ seed }: { seed: CalcSeed | null }) {
  const [expression, setExpression] = useState("")
  const [result, setResult] = useState("0")
  const [status, setStatus] = useState("PRÊTE")
  const lastSeed = useRef(0)

  const compute = (value: string) => {
    try {
      const output = evaluate(value)
      setResult(format(output))
      setStatus("CALCUL EFFECTUÉ")
    } catch (error) {
      setResult("ERREUR")
      setStatus(error instanceof Error ? error.message.toUpperCase() : "ERREUR")
    }
  }

  useEffect(() => {
    if (!seed || seed.id === lastSeed.current) return
    lastSeed.current = seed.id
    setExpression(seed.expression)
    compute(seed.expression)
  }, [seed])

  const press = (key: string) => {
    if (key === "C") {
      setExpression("")
      setResult("0")
      setStatus("EFFACÉ")
      return
    }
    if (key === "=") {
      compute(expression)
      return
    }
    setExpression((previous) => previous + key)
    setStatus("SAISIE")
  }

  return (
    <div className="app-calculator">
      <div className="calc-display">
        <input
          className="calc-expression"
          value={expression}
          onChange={(event) => setExpression(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") compute(expression)
            if (event.key === "Escape") press("C")
          }}
          spellCheck={false}
          placeholder="0"
        />
        <div className="calc-result">{result}</div>
        <div className="calc-status">{status}</div>
      </div>

      <div className="calc-keys">
        {KEYS.flat().map((key) => (
          <button
            type="button"
            key={key}
            data-key={key}
            className="calc-key"
            onClick={() => press(key)}
          >
            {key}
          </button>
        ))}
      </div>
    </div>
  )
}
