import { describe, it, expect } from 'vitest'
import { safeEval } from '../src/core/calc.js'

describe('safeEval', () => {
  it('evaluates basic arithmetic', () => {
    expect(safeEval('2 + 3')).toBe(5)
    expect(safeEval('12 * (3 + 4) / 2')).toBe(42)
    expect(safeEval('10 - 2 * 3')).toBe(4)
  })
  it('respects precedence and powers', () => {
    expect(safeEval('2 + 3 * 4')).toBe(14)
    expect(safeEval('2^10')).toBe(1024)
    expect(safeEval('(1+2)^3')).toBe(27)
  })
  it('handles unary minus and functions', () => {
    expect(safeEval('-5')).toBe(-5)
    expect(safeEval('sqrt(16)')).toBe(4)
    expect(safeEval('abs(-7)')).toBe(7)
    expect(safeEval('round(2.7)')).toBe(3)
  })
  it('handles modulo', () => {
    expect(safeEval('10 % 3')).toBe(1)
  })
  it('rejects anything that is not arithmetic', () => {
    expect(() => safeEval('constructor')).toThrow()
    expect(() => safeEval('process.exit')).toThrow()
    expect(() => safeEval('1; delete x')).toThrow()
  })
})
