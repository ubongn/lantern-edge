// ─────────────────────────────────────────────────────────────────────────
// Lantern · agent loop
// A compact ReAct-style loop that is AGNOSTIC to which brain produces tokens.
// The caller injects a `complete` function (WebLLM on-device, or the cloud
// proxy). The loop scans the assistant output for tool calls in a forgiving
// format, executes them on-device, feeds results back, and iterates until the
// brain produces a plain answer or the step budget is exhausted.
//
// Tool-call formats accepted (kept lenient for small on-device models):
//   <tool name="calc">2+2</tool>
//   <tool>calc: 2+2</tool>
//   ```tool\n{"name":"calc","args":"2+2"}\n```
// ─────────────────────────────────────────────────────────────────────────

import type { AgentTool, ChatMessage } from './types.js'
import { toolSpec } from './tools.js'

/** A streaming/complete callback supplied by whichever brain is active. */
export interface CompleteFn {
  (messages: ChatMessage[], opts: CompleteOpts): Promise<CompleteResult>
}
export interface CompleteOpts {
  /** Stream token callback; may be ignored by non-streaming brains. */
  onToken?: (delta: string) => void
  /** Max tokens to generate. */
  maxTokens?: number
  /** Sampling temperature. */
  temperature?: number
}
export interface CompleteResult {
  text: string
  /** tokens/sec achieved, for metrics. */
  tps?: number
}

export interface AgentStep {
  thought: string
  toolName?: string
  toolArgs?: string
  toolResult?: string
}

export interface AgentResult {
  answer: string
  steps: AgentStep[]
  /** Final answer reached without further tool calls. */
  done: boolean
  tps?: number
}

const TOOL_OPEN = /<tool(?:\s+name=["']([a-z_]+)["'])?\s*>/i
const FENCE = /```tool\s*([\s\S]*?)```/i

/** Extract the first tool call from a block of assistant text, if any. */
export function parseToolCall(
  text: string,
): { name: string; args: string; restBefore: string } | null {
  // 1) XML-ish: <tool name="x">args</tool>
  const m = text.match(/<tool(?:\s+name=["']([a-z_]+)["'])?\s*>([\s\S]*?)<\/tool>/i)
  if (m) {
    let name = m[1]
    let args = m[2].trim()
    if (!name) {
      // <tool>calc: 2+2</tool> form
      const parts = args.split(/:(.*)/s)
      name = parts[0].trim()
      args = (parts[1] || '').trim()
    }
    return { name, args, restBefore: text.slice(0, m.index) }
  }
  // 2) Fenced JSON
  const f = text.match(FENCE)
  if (f) {
    try {
      const obj = JSON.parse(f[1].trim())
      if (obj && typeof obj.name === 'string') {
        return { name: obj.name, args: String(obj.args ?? ''), restBefore: text.slice(0, f.index) }
      }
    } catch {
      /* fall through */
    }
  }
  // 3) Loose inline: TOOL(name): args  (only if nothing matched above)
  const loose = text.match(/\bTOOL\(\s*([a-z_]+)\s*\)\s*:?([^\n]*)/i)
  if (loose) {
    return { name: loose[1], args: loose[2].trim(), restBefore: text.slice(0, loose.index) }
  }
  return null
}

/** Build the system prompt that teaches the brain the tool protocol. */
export function systemPrompt(tools: AgentTool[], persona?: string): string {
  const base = persona || 'You are Lantern, an offline-first AI assistant running on the edge.'
  return `${base}

You can answer directly OR use tools. When you need a tool, emit EXACTLY one call in this form and stop:
<tool name="tool_name">arguments</tool>
After the tool replies you will see its result, then continue. When you have the final answer for the user, write it as plain prose with no tool tags.

Available tools:
${toolSpec(tools)}

Rules:
- Prefer tools for facts you don't know (time, math, saved notes).
- Never invent tool results. Always emit the tag and wait.
- Keep answers concise and helpful.`
}

/**
 * Run the agent loop until a plain answer is produced or steps run out.
 */
export async function runAgent(opts: {
  complete: CompleteFn
  tools: AgentTool[]
  messages: ChatMessage[]
  maxSteps?: number
  onStep?: (step: AgentStep) => void
  onToken?: (delta: string) => void
  temperature?: number
  maxTokens?: number
  persona?: string
}): Promise<AgentResult> {
  const { complete, tools, messages } = opts
  const maxSteps = opts.maxSteps ?? 4
  const steps: AgentStep[] = []
  const byName = new Map(tools.map((t) => [t.name, t]))

  // Ensure a system prompt is present.
  const convo: ChatMessage[] =
    messages.some((m) => m.role === 'system')
      ? [...messages]
      : [{ role: 'system', content: systemPrompt(tools, opts.persona) }, ...messages]

  for (let step = 0; step < maxSteps; step++) {
    const res = await complete(convo, {
      onToken: opts.onToken,
      temperature: opts.temperature,
      maxTokens: opts.maxTokens,
    })

    const call = parseToolCall(res.text)
    if (!call || !byName.has(call.name)) {
      // No (usable) tool call → this is the final answer.
      const answer = call ? stripToolTags(res.text) : res.text
      steps.push({ thought: answer })
      opts.onStep?.({ thought: answer })
      return { answer, steps, done: true, tps: res.tps }
    }

    const tool = byName.get(call.name)!
    const parsed = tool.parse(call.args)
    let toolResult: string
    if (parsed === null) {
      toolResult = `Error: tool "${call.name}" could not parse arguments: "${call.args}".`
    } else {
      try {
        toolResult = tool.run(parsed)
      } catch (e) {
        toolResult = 'Error: ' + (e as Error).message
      }
    }

    const stepRec: AgentStep = {
      thought: call.restBefore.trim(),
      toolName: call.name,
      toolArgs: call.args,
      toolResult,
    }
    steps.push(stepRec)
    opts.onStep?.(stepRec)

    // Stream the visible thought (if any) and feed the tool result back.
    if (call.restBefore.trim()) opts.onToken?.(call.restBefore)

    convo.push({ role: 'assistant', content: res.text.trim() })
    convo.push({ role: 'tool', name: call.name, content: toolResult })
  }

  // Step budget exhausted — return whatever the last call was as best-effort.
  return {
    answer: steps[steps.length - 1]?.toolResult || 'I reached my step limit without finishing.',
    steps,
    done: false,
  }
}

function stripToolTags(text: string): string {
  return text
    .replace(/<tool[\s\S]*?<\/tool>/gi, '')
    .replace(/```tool[\s\S]*?```/gi, '')
    .replace(/\bTOOL\([^)]*\)[^\n]*/gi, '')
    .trim()
}
