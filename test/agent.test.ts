import { describe, it, expect } from 'vitest'
import { runAgent, parseToolCall, systemPrompt } from '../src/core/agent.js'
import { defaultTools, createStore } from '../src/core/tools.js'
import type { CompleteFn } from '../src/core/agent.js'
import type { ChatMessage } from '../src/core/types.js'

// Build a scripted "brain" that returns canned assistant turns in order.
function scripted(...turns: string[]): CompleteFn {
  let i = 0
  return async () => ({ text: turns[i++] ?? '', tps: 42 })
}

describe('parseToolCall', () => {
  it('parses <tool name="x">args</tool>', () => {
    const c = parseToolCall('<tool name="calc">2+2</tool>')
    expect(c).not.toBeNull()
    expect(c!.name).toBe('calc')
    expect(c!.args).toBe('2+2')
  })
  it('parses <tool>name: args</tool>', () => {
    const c = parseToolCall('<tool>time: </tool>')
    expect(c!.name).toBe('time')
  })
  it('parses fenced JSON', () => {
    const c = parseToolCall('```tool\n{"name":"calc","args":"3*3"}\n```')
    expect(c!.name).toBe('calc')
    expect(c!.args).toBe('3*3')
  })
  it('returns null for plain text', () => {
    expect(parseToolCall('just a normal answer')).toBeNull()
  })
})

describe('runAgent', () => {
  it('returns a plain answer when the brain emits no tool call', async () => {
    const store = createStore()
    const res = await runAgent({
      complete: scripted('The sky is blue because of Rayleigh scattering.'),
      tools: defaultTools(store),
      messages: [{ role: 'user', content: 'why is the sky blue' }],
    })
    expect(res.done).toBe(true)
    expect(res.answer).toContain('Rayleigh')
    expect(res.steps.length).toBe(1)
  })

  it('executes a tool call and folds the result into the final answer', async () => {
    const store = createStore()
    // Step 1: model calls calc. Step 2: model writes the prose answer.
    const res = await runAgent({
      complete: scripted(
        '<tool name="calc">12 * (3 + 4)</tool>',
        'The result is 84.',
      ),
      tools: defaultTools(store),
      messages: [{ role: 'user', content: 'calculate 12 * (3 + 4)' }],
    })
    expect(res.done).toBe(true)
    expect(res.answer).toBe('The result is 84.')
    expect(res.steps[0].toolName).toBe('calc')
    expect(res.steps[0].toolResult).toContain('84')
  })

  it('handles unparseable tool args gracefully', async () => {
    const store = createStore()
    const res = await runAgent({
      complete: scripted(
        '<tool name="calc"></tool>', // empty args → parse returns null
        'Sorry, I could not compute that.',
      ),
      tools: defaultTools(store),
      messages: [{ role: 'user', content: 'calc' }],
    })
    expect(res.done).toBe(true)
    expect(res.steps[0].toolResult).toContain('Error')
  })

  it('persists notes across calls via the shared store', async () => {
    const store = createStore()
    await runAgent({
      complete: scripted('<tool name="note">groceries | milk and eggs</tool>', 'Saved.'),
      tools: defaultTools(store),
      messages: [{ role: 'user', content: 'note groceries milk and eggs' }],
    })
    expect(store.notes.get('groceries')).toBe('milk and eggs')

    const res = await runAgent({
      complete: scripted('<tool name="notes_search">groceries</tool>', 'You noted: milk and eggs.'),
      tools: defaultTools(store),
      messages: [{ role: 'user', content: 'what are my groceries' }],
    })
    expect(res.steps[0].toolResult).toContain('milk and eggs')
  })

  it('stops after maxSteps', async () => {
    const store = createStore()
    // Always calls a tool → never emits a plain answer.
    const looping: CompleteFn = async () => ({ text: '<tool name="time"></tool>' })
    const res = await runAgent({
      complete: looping,
      tools: defaultTools(store),
      messages: [{ role: 'user', content: 'loop' }],
      maxSteps: 2,
    })
    expect(res.done).toBe(false)
  })

  it('systemPrompt lists tools and the protocol', () => {
    const store = createStore()
    const sp = systemPrompt(defaultTools(store))
    expect(sp).toContain('calc')
    expect(sp).toContain('<tool')
  })
})
