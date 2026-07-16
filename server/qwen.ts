// ─────────────────────────────────────────────────────────────────────────
// Lantern server · Qwen Cloud (DashScope) bridge
// Talks to Qwen Cloud via its OpenAI-compatible endpoint using the official
// `openai` SDK. Streams tokens back to the caller. If no API key is present
// the bridge reports "unavailable" so the agent degrades to the local brain.
// ─────────────────────────────────────────────────────────────────────────

import OpenAI from 'openai'
import type { ChatMessage } from '../src/core/types.js'

// Qwen Cloud OpenAI-compatible base URL (DashScope compatible mode).
// Use the international endpoint for sk-ws- keys.
const QWEN_BASE = 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1'

export const QWEN_MODELS = {
  turbo: 'qwen-turbo',
  plus: 'qwen-plus',
  max: 'qwen-max',
  long: 'qwen-long',
} as const

export type QwenModel = (typeof QWEN_MODELS)[keyof typeof QWEN_MODELS]

let client: OpenAI | null = null

export function qwenAvailable(): boolean {
  return Boolean(process.env.QWEN_API_KEY)
}

function getClient(): OpenAI | null {
  const key = process.env.QWEN_API_KEY
  if (!key) return null
  if (!client) client = new OpenAI({ apiKey: key, baseURL: QWEN_BASE })
  return client
}

export interface StreamCallbacks {
  onToken: (delta: string) => void
}

/**
 * Stream a completion from Qwen Cloud. Resolves with the full text + tps.
 * Throws `CloudUnavailableError` when no key is configured.
 */
export async function streamQwen(
  messages: ChatMessage[],
  opts: { model?: QwenModel; temperature?: number; maxTokens?: number } = {},
  cb?: StreamCallbacks,
): Promise<{ text: string; tps: number }> {
  const c = getClient()
  if (!c) throw new CloudUnavailableError('QWEN_API_KEY not set')

  const model = opts.model ?? QWEN_MODELS.plus
  const start = Date.now()
  const mapped = messages.map((m) => ({ role: m.role, content: m.content }))

  const stream = await c.chat.completions.create({
    model,
    messages: mapped as OpenAI.Chat.Completions.ChatCompletionMessageParam[],
    temperature: opts.temperature ?? 0.7,
    max_tokens: opts.maxTokens ?? 1024,
    stream: true,
  })

  let text = ''
  let tokens = 0
  for await (const chunk of stream) {
    const delta = chunk.choices[0]?.delta?.content ?? ''
    if (delta) {
      text += delta
      tokens++
      cb?.onToken(delta)
    }
  }
  const elapsed = (Date.now() - start) / 1000
  return { text, tps: elapsed > 0 ? tokens / elapsed : 0 }
}

export class CloudUnavailableError extends Error {
  constructor(msg: string) {
    super(msg)
    this.name = 'CloudUnavailableError'
  }
}
