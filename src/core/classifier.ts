// ─────────────────────────────────────────────────────────────────────────
// Lantern · task classifier
// Determines, WITHOUT any model, what a prompt demands. This is the cheap,
// instant, always-available first stage of routing — it runs identically
// online and offline, so degradation decisions are deterministic & testable.
// ─────────────────────────────────────────────────────────────────────────

import type { Capability, ComplexityTier, TaskAssessment } from './types.js'

// Rough token estimate: ~4 chars/token for English, floor of a few tokens.
export function estimateTokens(text: string): number {
  return Math.max(4, Math.round(text.length / 4))
}

const CODE_HINTS = [
  /\bfunction\b/, /\bdef\b/, /\bclass\b/, /\bimport\b/, /\bconst\b/, /\blet\b/,
  /=>/, /\breturn\b/, /\bpublic\b/, /\bprivate\b/, /\basync\b/, /\bawait\b/,
  /\bprint\(/, /\bconsole\./, /```/, /\bSELECT\b/i, /\bCREATE TABLE\b/i,
  /\{\s*\n?\s*['"]?[a-zA-Z_]/, /\bif\s*\(/, /\bfor\s*\(/,
]

const MATH_HINTS = [
  /\d\s*[+\-*/^]\s*\d/, /\bcalculate\b/i, /\bsolve\b/i, /\bequation\b/i,
  /\bsum of\b/i, /\bproduct of\b/i, /\baverage of\b/i, /sqrt|log|sin|cos|tan/i,
  /\b\d+\s*%\s*\d+/, /\bmod\b/i, /∫|∑|√|÷|×|≤|≥|≠/,
]

const REASONING_HINTS = [
  /\bwhy\b/i, /\bexplain\b/i, /\bhow come\b/i, /\bstep[- ]by[- ]step\b/i,
  /\bplan\b/i, /\bstrategy\b/i, /\bcompare\b/i, /\banaly[sz]e\b/i,
  /\bprove\b/i, /\bdeduce\b/i, /\btrade[- ]?offs?\b/i, /\bdesign\b/i,
  /\breason\b/i, /\bbecause\b/i, /\btherefore\b/i, /\bfirst\b.*\bthen\b/is,
]

const TOOL_HINTS = [
  /\bwhat time\b/i, /\bcurrent time\b/i, /\btoday'?s date\b/i, /\bdate today\b/i,
  /\bcalculate\b/i, /\bconvert\b/i, /\bremind\b/i, /\bmy notes\b/i, /\bnote that\b/i,
  /\bsave\b/i, /\bremember\b/i, /\bsearch my\b/i, /\bword count\b/i, /\bcount words\b/i,
]

const SUMMARIZE_HINTS = [
  /\bsummar/i, /\btl;?dr\b/i, /\bbrief\b/i, /\bkey points\b/i, /\bdigest\b/i,
]

const CREATIVE_HINTS = [
  /\bwrite a (story|poem|song|rap|letter|essay)\b/i, /\bimagine\b/i,
  /\bcompose\b/i, /\bbrainstorm\b/i, /\bgenerate (ideas|names)\b/i,
]

const PRIVACY_HINTS = [
  /\bpassword\b/i, /\bapi key\b/i, /\bsecret\b/i, /\bssn\b/i, /\bcredit card\b/i,
  /\bhealth\b/i, /\bmedical\b/i, /\bdiagnosis\b/i, /\bprivate\b/i, /\bconfidential\b/i,
  /\bmy (bank|salary|address|location)\b/i, /\bsymptom/i, /\bprescription/i,
]

const TRIVIAL_HINTS = [/^(hi|hey|hello|yo|sup|thanks|thank you|ok|okay|cool|nice|bye)\b/i]

function hasAny(text: string, patterns: RegExp[]): boolean {
  return patterns.some((p) => p.test(text))
}
function countAny(text: string, patterns: RegExp[]): number {
  return patterns.reduce((n, p) => n + (p.test(text) ? 1 : 0), 0)
}

/**
 * Assess a user prompt deterministically.
 * Pure function → trivially unit-testable and identical online/offline.
 */
export function assess(prompt: string): TaskAssessment {
  const text = prompt ?? ''
  const trimmed = text.trim()
  const estTokens = estimateTokens(trimmed) + 64 // system + expected output headroom

  const caps: Capability[] = ['chat']
  const wants = {
    code: hasAny(trimmed, CODE_HINTS),
    math: hasAny(trimmed, MATH_HINTS),
    reasoning: countAny(trimmed, REASONING_HINTS),
    tool: hasAny(trimmed, TOOL_HINTS),
    summarize: hasAny(trimmed, SUMMARIZE_HINTS),
    creative: hasAny(trimmed, CREATIVE_HINTS),
    longContext: estTokens > 1600,
  }

  if (wants.code) caps.push('code')
  if (wants.math) caps.push('math')
  if (wants.summarize) caps.push('summarize')
  if (wants.tool) caps.push('tool-use')
  if (wants.creative) caps.push('creative')
  if (wants.longContext) caps.push('long-context')
  if (wants.reasoning >= 1) caps.push('reasoning')

  // Reasoning depth: scaled by how many reasoning signals fired (cap at 1).
  const reasoningDepth = Math.min(1, wants.reasoning * 0.45 + (wants.math ? 0.15 : 0))

  const privacySensitive = hasAny(trimmed, PRIVACY_HINTS)

  // ── Tier ───────────────────────────────────────────────────────────────
  let tier: ComplexityTier
  const trivial = TRIVIAL_HINTS.some((p) => p.test(trimmed))
  const isShort = trimmed.length < 14

  if (trivial || (isShort && !wants.reasoning && !wants.math && !wants.code)) {
    tier = 'trivial'
  } else if (wants.reasoning >= 2 || wants.longContext) {
    tier = 'reasoning'
  } else if (wants.reasoning === 1 || wants.code || wants.math || wants.creative) {
    tier = wants.code || wants.math ? 'complex' : 'moderate'
  } else if (wants.summarize || wants.tool) {
    tier = 'moderate'
  } else if (trimmed.length < 60) {
    tier = 'simple'
  } else {
    tier = 'moderate'
  }

  return { tier, capabilities: dedupe(caps), estTokens, privacySensitive, reasoningDepth }
}

function dedupe<T>(arr: T[]): T[] {
  return Array.from(new Set(arr))
}

/** Human-readable one-liner for the UI. */
export function describeAssessment(a: TaskAssessment): string {
  const caps = a.capabilities.filter((c) => c !== 'chat').join(', ') || 'chat'
  return `${a.tier} · ${caps}${a.privacySensitive ? ' · 🔒 private' : ''}`
}
