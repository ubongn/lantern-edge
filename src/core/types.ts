// ─────────────────────────────────────────────────────────────────────────
// Lantern · core types
// Shared by the browser (WebLLM edge brain + cloud client) and the Node
// server (Qwen Cloud proxy + Alibaba OSS sync). Framework-agnostic so the
// degradation policy is unit-tested in pure Node.
// ─────────────────────────────────────────────────────────────────────────

/** Network state as the agent perceives it. */
export type ConnectionState = 'online' | 'offline'

/** Which brain answered. */
export type BrainId = 'local' | 'cloud'

/** A coarse difficulty bucket, derived deterministically from the prompt. */
export type ComplexityTier = 'trivial' | 'simple' | 'moderate' | 'complex' | 'reasoning'

/** What kind of intelligence a task demands (and what a brain can offer). */
export type Capability =
  | 'chat'
  | 'summarize'
  | 'code'
  | 'math'
  | 'reasoning'
  | 'long-context'
  | 'tool-use'
  | 'creative'

/** A description of a brain's power envelope. The router compares these. */
export interface BrainProfile {
  id: BrainId
  label: string
  /** Capabilities this brain reliably supports. */
  capabilities: Capability[]
  /** 0..1 general reasoning quality. */
  quality: number
  /** Effective context window in tokens. */
  contextWindow: number
  /** Rough tokens/sec (for the metrics panel). */
  speed: number
  /** Is it ready to serve right now (model loaded / cloud reachable)? */
  available: boolean
  /** Short hardware/host note, e.g. "WebGPU · on-device". */
  host: string
}

/** A deterministic, model-free assessment of a single user turn. */
export interface TaskAssessment {
  tier: ComplexityTier
  capabilities: Capability[]
  /** Estimated total tokens (input + expected output). */
  estTokens: number
  /** Prompt flagged as sensitive → force on-device. */
  privacySensitive: boolean
  /** 0..1 how much multi-step reasoning is implied. */
  reasoningDepth: number
}

/** Where the agent decided to run a task, and why. */
export interface RouteDecision {
  brain: BrainId
  reason: string
  /** Also queued for cloud refinement later (offline + over-local-head). */
  deferred: boolean
  /** 0..1 confidence the local brain could satisfy this acceptably. */
  localCapabilityScore: number
  /** True when the cloud is the clearly better choice (quality gap large). */
  cloudPreferred: boolean
}

/** User-tunable preferences that bend the routing policy. */
export interface RoutePreferences {
  /** Prefer the edge for speed/privacy/cost when it's "good enough". */
  preferEdge: boolean
  /** Threshold above which the local brain is trusted (0..1). */
  localTrust: number
  /** Never leave the device, even online, for flagged prompts. */
  privacyMode: boolean
}

export const DEFAULT_PREFERENCES: RoutePreferences = {
  preferEdge: true,
  localTrust: 0.55,
  privacyMode: false,
}

/** One message in a conversation. */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  /** Name of the tool that produced a tool-role message. */
  name?: string
}

/** A deferred task waiting for the cloud on reconnect. */
export interface DeferredTask {
  id: string
  prompt: string
  messages: ChatMessage[]
  createdAt: number
  assessment: TaskAssessment
  /** The local best-effort answer shown immediately. */
  localAnswer: string
  status: 'queued' | 'refining' | 'done' | 'failed'
  refinedAnswer?: string
}

/** A tool the agent can call locally (works on every brain). */
export interface AgentTool {
  name: string
  description: string
  /** Parse raw arg text → typed args; return null if it can't parse. */
  parse: (raw: string) => unknown | null
  /** Run the tool. Must be pure/synchronous-safe; returns a string. */
  run: (args: unknown) => string
}
