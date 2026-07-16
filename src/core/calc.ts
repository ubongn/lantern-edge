// ─────────────────────────────────────────────────────────────────────────
// Lantern · safe arithmetic evaluator
// A tiny recursive-descent parser (+ - * / % ^, parentheses, unary minus,
// and sqrt/abs/round). No `eval`, no `Function`, no prototype access —
// bulletproof against prompt-injected expressions.
// ─────────────────────────────────────────────────────────────────────────

type Tok = { t: 'num'; v: number } | { t: 'op'; v: string } | { t: 'fn'; v: string }

function tokenize(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  const isDigit = (c: string) => c >= '0' && c <= '9'
  const isAlpha = (c: string) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
  while (i < src.length) {
    const c = src[i]
    if (c === ' ' || c === '\t' || c === ',') {
      i++
      continue
    }
    if (isDigit(c) || c === '.') {
      let j = i + 1
      while (j < src.length && (isDigit(src[j]) || src[j] === '.')) j++
      const v = Number(src.slice(i, j))
      if (Number.isNaN(v)) throw new Error(`bad number "${src.slice(i, j)}"`)
      out.push({ t: 'num', v })
      i = j
      continue
    }
    if (isAlpha(c)) {
      let j = i + 1
      while (j < src.length && isAlpha(src[j])) j++
      const name = src.slice(i, j).toLowerCase()
      out.push({ t: 'fn', v: name })
      i = j
      continue
    }
    if ('+-*/%^()'.includes(c)) {
      out.push({ t: 'op', v: c })
      i++
      continue
    }
    throw new Error(`unexpected character "${c}"`)
  }
  return out
}

const BINARY_PRECEDENCE: Record<string, number> = { '+': 1, '-': 1, '*': 2, '/': 2, '%': 2, '^': 3 }

const FUNCS: Record<string, (x: number) => number> = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  round: (x) => Math.round(x),
  floor: Math.floor,
  ceil: Math.ceil,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  log: Math.log,
  exp: Math.exp,
}

export function safeEval(src: string): number {
  const toks = tokenize(src)
  let pos = 0
  const peek = () => toks[pos]
  const next = () => toks[pos++]

  function parseExpr(): number {
    return parseBinary(0)
  }

  function parseBinary(minPrec: number): number {
    let left = parseUnary()
    for (;;) {
      const tk = peek()
      if (!tk || tk.t !== 'op' || !(tk.v in BINARY_PRECEDENCE)) break
      const prec = BINARY_PRECEDENCE[tk.v]
      if (prec < minPrec) break
      next() // consume operator
      const right = parseBinary(prec + 1)
      left = applyBin(tk.v, left, right)
    }
    return left
  }

  function parseUnary(): number {
    const tk = peek()
    if (tk && tk.t === 'op' && (tk.v === '-' || tk.v === '+')) {
      next()
      const v = parseUnary()
      return tk.v === '-' ? -v : v
    }
    return parsePrimary()
  }

  function parsePrimary(): number {
    const tk = next()
    if (!tk) throw new Error('unexpected end of expression')
    if (tk.t === 'num') return tk.v
    if (tk.t === 'fn') {
      const lp = next()
      if (!lp || lp.t !== 'op' || lp.v !== '(') throw new Error(`expected "(" after ${tk.v}`)
      const args: number[] = [parseExpr()]
      while (peek() && peek()!.t === 'op' && peek()!.v === ',') {
        next()
        args.push(parseExpr())
      }
      const rp = next()
      if (!rp || rp.t !== 'op' || rp.v !== ')') throw new Error('expected ")"')
      const fn = FUNCS[tk.v]
      if (!fn) throw new Error(`unknown function ${tk.v}`)
      return fn(args[0])
    }
    if (tk.t === 'op' && tk.v === '(') {
      const v = parseExpr()
      const rp = next()
      if (!rp || rp.t !== 'op' || rp.v !== ')') throw new Error('expected ")"')
      return v
    }
    throw new Error(`unexpected token "${('v' in tk && tk.v) || ''}"`)
  }

  function applyBin(op: string, a: number, b: number): number {
    switch (op) {
      case '+': return a + b
      case '-': return a - b
      case '*': return a * b
      case '/': return a / b
      case '%': return a % b
      case '^': return Math.pow(a, b)
      default: throw new Error(`unknown operator ${op}`)
    }
  }

  const result = parseExpr()
  if (pos !== toks.length) throw new Error('trailing tokens in expression')
  return result
}
