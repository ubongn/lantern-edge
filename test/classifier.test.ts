import { describe, it, expect } from 'vitest'
import { assess, estimateTokens, describeAssessment } from '../src/core/classifier.js'

describe('estimateTokens', () => {
  it('estimates ~4 chars per token with a floor', () => {
    expect(estimateTokens('')).toBe(4) // floor
    expect(estimateTokens('hello world')).toBe(4) // 11/4≈3, floored to 4
    expect(estimateTokens('a'.repeat(40))).toBe(10)
  })
})

describe('assess', () => {
  it('classifies greetings as trivial', () => {
    const a = assess('hi there')
    expect(a.tier).toBe('trivial')
    expect(a.capabilities).toContain('chat')
  })

  it('detects code intent', () => {
    const a = assess('write a function that sorts an array')
    expect(a.capabilities).toContain('code')
    expect(['complex', 'moderate']).toContain(a.tier)
  })

  it('detects math intent and calculates capability', () => {
    const a = assess('calculate the sum of 12 and 30')
    expect(a.capabilities).toContain('math')
  })

  it('detects multi-step reasoning', () => {
    const a = assess('Explain step by step why the sky is blue and then design a plan to teach it')
    expect(a.capabilities).toContain('reasoning')
    expect(a.reasoningDepth).toBeGreaterThan(0.4)
    expect(a.tier).toBe('reasoning')
  })

  it('flags privacy-sensitive prompts', () => {
    const a = assess('remind me to take my prescription and note my symptoms')
    expect(a.privacySensitive).toBe(true)
  })

  it('flags long-context prompts', () => {
    const long = 'Summarize this: ' + 'lorem ipsum '.repeat(800)
    const a = assess(long)
    expect(a.capabilities).toContain('long-context')
    expect(a.estTokens).toBeGreaterThan(1600)
  })

  it('describeAssessment renders a readable line', () => {
    const a = assess('calculate 2+2')
    const s = describeAssessment(a)
    expect(s).toContain(a.tier)
  })
})
