import { describe, it, expect } from 'vitest'
import {
  decideRoute,
  localCapability,
  DeferredQueue,
  defaultLocalProfile,
  defaultCloudProfile,
} from '../src/core/policy.js'
import { assess } from '../src/core/classifier.js'
import type { BrainProfile, RoutePreferences } from '../src/core/types.js'

// Fixtures
const local = defaultLocalProfile({ available: true })
const cloud = defaultCloudProfile({ available: true })
const prefs: RoutePreferences = { preferEdge: true, localTrust: 0.55, privacyMode: false }

describe('localCapability', () => {
  it('scores trivial chat high even on a weak local model', () => {
    const a = assess('hello')
    expect(localCapability(a, local)).toBeGreaterThan(0.6)
  })
  it('penalizes reasoning tasks beyond the local quality envelope', () => {
    const trivial = localCapability(assess('hi'), local)
    const reasoning = localCapability(
      assess('Prove step by step that the reals are uncountable'),
      local,
    )
    expect(reasoning).toBeLessThan(trivial)
  })
  it('heavily penalizes context overflow', () => {
    const a = assess('x'.repeat(9000))
    const score = localCapability(a, local)
    expect(score).toBeLessThan(0.4)
  })
})

describe('decideRoute', () => {
  it('keeps privacy-flagged prompts on-device even when online', () => {
    const a = assess('note my prescription and symptoms please')
    const d = decideRoute(a, local, cloud, 'online', prefs)
    expect(d.brain).toBe('local')
    expect(d.deferred).toBe(false)
  })

  it('serves trivial tasks on the edge when online (edge-first)', () => {
    const d = decideRoute(assess('hello!'), local, cloud, 'online', prefs)
    expect(d.brain).toBe('local')
    expect(d.deferred).toBe(false)
  })

  it('escalates hard reasoning to the cloud when online', () => {
    const a = assess('Design and explain step by step a distributed consensus algorithm, compare trade-offs and prove correctness')
    const d = decideRoute(a, local, cloud, 'online', prefs)
    expect(d.brain).toBe('cloud')
  })

  it('runs local best-effort AND defers a refine when offline + over-head', () => {
    const a = assess('Explain step by step and design a complex distributed system with a full plan')
    const d = decideRoute(a, local, cloud, 'offline', prefs)
    expect(d.brain).toBe('local')
    expect(d.deferred).toBe(true)
    expect(d.cloudPreferred).toBe(true)
  })

  it('serves capable-enough tasks immediately offline (no defer)', () => {
    const d = decideRoute(assess('what time is it'), local, cloud, 'offline', prefs)
    expect(d.brain).toBe('local')
    expect(d.deferred).toBe(false)
  })

  it('respects privacyMode to force local', () => {
    const d = decideRoute(assess('explain quantum mechanics step by step'), local, cloud, 'online', {
      ...prefs,
      privacyMode: true,
    })
    expect(d.brain).toBe('local')
    expect(d.deferred).toBe(false)
  })

  it('falls back to cloud when local is unavailable and online', () => {
    const noLocal: BrainProfile = { ...local, available: false }
    const d = decideRoute(assess('hello'), noLocal, cloud, 'online', prefs)
    expect(d.brain).toBe('cloud')
  })

  it('is a pure function: same inputs → same output', () => {
    const a = assess('calculate 12 * 7')
    const d1 = decideRoute(a, local, cloud, 'online', prefs)
    const d2 = decideRoute(a, local, cloud, 'online', prefs)
    expect(d1).toEqual(d2)
  })
})

describe('DeferredQueue', () => {
  it('enqueues, resolves, and removes tasks', () => {
    const q = new DeferredQueue()
    expect(q.size()).toBe(0)
    q.enqueue({
      id: 't1',
      prompt: 'x',
      messages: [],
      createdAt: 0,
      assessment: assess('x'),
      localAnswer: 'best-effort',
      status: 'queued',
    })
    expect(q.size()).toBe(1)
    expect(q.pending().length).toBe(1)
    q.resolve('t1', 'refined by cloud')
    expect(q.pending().length).toBe(0)
    q.remove('t1')
    expect(q.size()).toBe(0)
  })
})
