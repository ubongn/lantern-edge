// ─────────────────────────────────────────────────────────────────────────
// Lantern · cloud client
// Calls the server's /api/chat SSE proxy to reach Qwen Cloud (DashScope).
// Implemented as a CompleteFn so the agent loop is fully brain-agnostic.
// ─────────────────────────────────────────────────────────────────────────

import type { ChatMessage } from '../core/types.js'
import type { CompleteFn, CompleteOpts, CompleteResult } from '../core/agent.js'

/** Qwen Cloud model ids (mirrors the server-side QWEN_MODELS). */
export const CLOUD_MODELS = {
  turbo: 'qwen-turbo',
  plus: 'qwen-plus',
  max: 'qwen-max',
  long: 'qwen-long',
} as const
export type QwenModel = (typeof CLOUD_MODELS)[keyof typeof CLOUD_MODELS]

export interface CloudClientOpts {
  model?: QwenModel
  /** Abort the in-flight request. */
  signal?: AbortSignal
}

/**
 * Read a Server-Sent-Events stream from /api/chat, invoking onToken per delta.
 */
export async function streamCloud(
  messages: ChatMessage[],
  opts: CompleteOpts,
  cloud: CloudClientOpts,
): Promise<CompleteResult> {
  const ctrl = new AbortController()
  if (cloud.signal) cloud.signal.addEventListener('abort', () => ctrl.abort())

  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages,
      model: cloud.model,
      temperature: opts.temperature,
      maxTokens: opts.maxTokens,
    }),
    signal: ctrl.signal,
  })

  if (!res.ok || !res.body) {
    let reason = 'cloud_error'
    let message = `HTTP ${res.status}`
    try {
      const j = await res.json()
      reason = j.reason || reason
      message = j.message || message
    } catch {
      /* ignore */
    }
    throw new CloudError(reason, message)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let text = ''
  let tokens = 0
  const start = performance.now()

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('data:')) continue
      const payload = trimmed.slice(5).trim()
      if (!payload) continue
      try {
        const obj = JSON.parse(payload)
        if (obj.token) {
          text += obj.token
          tokens++
          opts.onToken?.(obj.token)
        } else if (obj.done) {
          return { text, tps: obj.tps ?? (performance.now() - start) / 1000 > 0 ? tokens / ((performance.now() - start) / 1000) : 0 }
        } else if (obj.error) {
          throw new CloudError(obj.error, obj.message)
        }
      } catch (e) {
        if (e instanceof CloudError) throw e
        /* ignore parse hiccups */
      }
    }
  }
  const elapsed = (performance.now() - start) / 1000
  return { text, tps: elapsed > 0 ? tokens / elapsed : 0 }
}

export class CloudError extends Error {
  reason: string
  constructor(reason: string, message: string) {
    super(message)
    this.name = 'CloudError'
    this.reason = reason
  }
}

/** Build a CompleteFn bound to cloud options. */
export function cloudCompleteFn(cloud: CloudClientOpts): CompleteFn {
  return (messages, opts) => streamCloud(messages, opts, cloud)
}
