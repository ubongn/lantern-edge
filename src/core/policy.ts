// ─────────────────────────────────────────────────────────────────────────
// Lantern · degradation policy (the heart of the system)
//
// Given a task assessment + the two brain profiles + connection state +
// user preferences, decide WHERE to run the task and whether to also defer a
// cloud refinement. The policy is a pure function (decideRoute) plus a small
// stateful queue manager (DeferredQueue) that drains when connectivity returns.
//
// Design principles:
//   • Edge-first by default — cheaper, lower-latency, private, always-on.
//   • Escalate to cloud only when the quality gap justifies it.
//   • Offline is never a hard failure: run local best-effort, queue a refine.
//   • Privacy-flagged tasks never leave the device, period.
// ─────────────────────────────────────────────────────────────────────────

import {
  DEFAULT_PREFERENCES,
  type BrainProfile,
  type BrainId,
  type ConnectionState,
  type DeferredTask,
  type RouteDecision,
  type RoutePreferences,
  type TaskAssessment,
} from './types.js'

/**
 * How well the local brain can satisfy a task on its own (0..1).
 * Combines capability coverage, reasoning-quality margin, and context fit.
 * Pure function → exhaustively unit-tested.
 */
export function localCapability(
  assessment: TaskAssessment,
  local: BrainProfile,
): number {
  let score = 1

  // 1) Capability coverage. NOTE: 'chat' and 'tool-use' are provided by the
  //    AGENT LAYER (the runAgent loop executes tools regardless of brain), so
  //    they never count against the local brain — only cognitive capabilities
  //    (code, math, reasoning, summarize, creative, long-context) do.
  const demanded = assessment.capabilities.filter(
    (c) => c !== 'chat' && c !== 'tool-use',
  )
  if (demanded.length > 0) {
    const covered = demanded.filter((c) => local.capabilities.includes(c)).length
    const ratio = covered / demanded.length
    // A missing capability is a heavy penalty, not necessarily fatal.
    score *= 0.35 + 0.65 * ratio
  }

  // 2) Reasoning-quality margin. If the task wants more reasoning than the
  //    local model's quality envelope, scale down. Reasoning tasks are most
  //    sensitive to this; trivial tasks barely care.
  const sensitivity =
    assessment.reasoningDepth * 0.7 +
    ({ trivial: 0.05, simple: 0.15, moderate: 0.4, complex: 0.6, reasoning: 0.85 } as const)[
      assessment.tier
    ]
  const margin = local.quality - assessment.reasoningDepth
  // margin in [-1,1]; map to a multiplier in [0.4, 1.0].
  const marginMult = Math.max(0.4, Math.min(1, 0.7 + margin * 0.5))
  score *= 1 - sensitivity * (1 - marginMult)

  // 3) Context fit — if the task overflows the local window, steep penalty.
  if (assessment.estTokens > local.contextWindow) {
    score *= 0.3
  } else {
    // Light reward for comfortable headroom.
    const fit = assessment.estTokens / local.contextWindow
    score *= 0.85 + 0.15 * (1 - Math.min(1, fit))
  }

  return clamp01(score)
}

/**
 * The core routing decision. Pure — same inputs always yield the same route.
 */
export function decideRoute(
  assessment: TaskAssessment,
  local: BrainProfile,
  cloud: BrainProfile,
  connection: ConnectionState,
  prefs: RoutePreferences = DEFAULT_PREFERENCES,
): RouteDecision {
  const localScore = localCapability(assessment, local)
  const localAvail = local.available
  const cloudAvail = cloud.available && connection === 'online'

  // (a) Privacy lock — never leave the device. May still defer? No: deferring
  //     would ship the prompt to the cloud. So no defer either.
  if (assessment.privacySensitive || prefs.privacyMode) {
    return {
      brain: localAvail ? 'local' : cloudAvail ? 'cloud' : 'local',
      reason: assessment.privacySensitive
        ? 'Private prompt — kept on-device'
        : 'Privacy mode — kept on-device',
      deferred: false,
      localCapabilityScore: localScore,
      cloudPreferred: false,
    }
  }

  // (b) Offline path.
  if (connection === 'offline' || !cloudAvail) {
    // Local good enough → serve immediately, nothing deferred.
    if (localAvail && localScore >= prefs.localTrust) {
      return {
        brain: 'local',
        reason: 'Offline — local brain is capable enough',
        deferred: false,
        localCapabilityScore: localScore,
        cloudPreferred: assessment.tier === 'reasoning' || localScore < 0.8,
      }
    }
    // Local below trust but still present → best-effort now + defer a refine.
    if (localAvail) {
      return {
        brain: 'local',
        reason: `Offline — running local best-effort (capability ${Math.round(localScore * 100)}%) and queuing a cloud refinement`,
        deferred: true,
        localCapabilityScore: localScore,
        cloudPreferred: true,
      }
    }
    // No local model at all — we can only queue (nothing to show yet).
    return {
      brain: 'cloud',
      reason: 'Offline with no local model — queued for cloud on reconnect',
      deferred: true,
      localCapabilityScore: 0,
      cloudPreferred: true,
    }
  }

  // (c) Online path — both brains potentially available.
  if (!cloudAvail) {
    // cloud unreachable → behave like offline branch
    return decideRoute(assessment, local, cloud, 'offline', prefs)
  }

  // Quality gap: how much better is the cloud for *this* task?
  const qualityGap = cloud.quality - local.quality
  // Weight the gap by how much it matters for the task (reasoning sensitivity).
  const weightedGap =
    qualityGap *
    (0.5 + assessment.reasoningDepth * 0.8 + (assessment.tier === 'reasoning' ? 0.3 : 0))

  // Local capability below trust AND cloud offers a real lift → cloud.
  const cloudPreferred =
    (!localAvail ? true : localScore < prefs.localTrust) && weightedGap > 0.12

  if (cloudPreferred) {
    return {
      brain: 'cloud',
      reason: `Online — cloud is the better fit (gap ${Math.round(weightedGap * 100)}%, local capability ${Math.round(localScore * 100)}%)`,
      deferred: false,
      localCapabilityScore: localScore,
      cloudPreferred: true,
    }
  }

  // Default: edge-first (faster, private, free) when good enough.
  if (localAvail && (prefs.preferEdge || localScore >= prefs.localTrust)) {
    return {
      brain: 'local',
      reason: prefs.preferEdge
        ? 'Online — edge-first (faster & private)'
        : 'Online — local brain is capable enough',
      deferred: false,
      localCapabilityScore: localScore,
      cloudPreferred: weightedGap > 0.12,
    }
  }

  // Fallback to cloud.
  return {
    brain: 'cloud',
    reason: 'Online — routed to cloud',
    deferred: false,
    localCapabilityScore: localScore,
    cloudPreferred: true,
  }
}

// ── Deferred-task queue ──────────────────────────────────────────────────

/**
 * Holds tasks the cloud should refine once connectivity returns. Drains
 * in FIFO order; each task is refined exactly once.
 */
export class DeferredQueue {
  private tasks: DeferredTask[] = []

  list(): DeferredTask[] {
    return [...this.tasks]
  }

  size(): number {
    return this.tasks.length
  }

  enqueue(task: DeferredTask): void {
    this.tasks.push(task)
  }

  pending(): DeferredTask[] {
    return this.tasks.filter((t) => t.status === 'queued')
  }

  /** Mark a task as done with its refined cloud answer. */
  resolve(id: string, refinedAnswer: string): void {
    const t = this.tasks.find((x) => x.id === id)
    if (t) {
      t.refinedAnswer = refinedAnswer
      t.status = 'done'
    }
  }

  fail(id: string): void {
    const t = this.tasks.find((x) => x.id === id)
    if (t) t.status = 'failed'
  }

  remove(id: string): void {
    this.tasks = this.tasks.filter((t) => t.id !== id)
  }
}

// ── helpers ──────────────────────────────────────────────────────────────

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n))
}

/** Convenience: a brain id's display label with availability. */
export function brainStateLabel(brain: BrainProfile): string {
  return `${brain.label} · ${brain.available ? 'ready' : 'idle'}`
}

/** Default profiles so callers have sane envelopes to start from. */
export function defaultLocalProfile(overrides: Partial<BrainProfile> = {}): BrainProfile {
  return {
    id: 'local',
    label: 'Qwen2.5 (edge)',
    capabilities: ['chat', 'summarize', 'creative', 'code'],
    quality: 0.45,
    contextWindow: 2048,
    speed: 28,
    available: false,
    host: 'WebGPU · on-device',
    ...overrides,
  }
}

export function defaultCloudProfile(overrides: Partial<BrainProfile> = {}): BrainProfile {
  return {
    id: 'cloud',
    label: 'Qwen Cloud',
    capabilities: ['chat', 'summarize', 'creative', 'code', 'math', 'reasoning', 'long-context', 'tool-use'],
    quality: 0.92,
    contextWindow: 32000,
    speed: 55,
    available: false,
    host: 'Qwen Cloud · DashScope',
    ...overrides,
  }
}
