// ─────────────────────────────────────────────────────────────────────────
// Lantern · on-device tools
// A small, safe toolkit the agent can use WITHOUT any network. These run on
// every brain (local or cloud) and keep the agent *useful* while offline.
// ─────────────────────────────────────────────────────────────────────────

import type { AgentTool } from './types.js'
import { safeEval } from './calc.js'

// Notes are held by the caller (in-memory in tests, IndexedDB in the browser)
// and injected via the store handle below.
export interface ToolStore {
  notes: Map<string, string>
}

export function createStore(): ToolStore {
  return { notes: new Map() }
}

/** Current date/time — the classic offline tool. */
const timeTool: AgentTool = {
  name: 'time',
  description: 'Get the current date and time on this device. Args: none.',
  parse: (raw) => (raw.trim() === '' ? {} : null),
  run: () => {
    const now = new Date()
    return now.toString() + ' (' + Intl.DateTimeFormat().resolvedOptions().timeZone + ')'
  },
}

/** Safe arithmetic — no eval, parsed by a hand-written recursive-descent parser. */
const calcTool: AgentTool = {
  name: 'calc',
  description:
    'Evaluate a math expression, e.g. calc: 12 * (3 + 4) / 2. Supports + - * / ^ % and sqrt().',
  parse: (raw) => (raw.trim() ? raw.trim() : null),
  run: (args) => {
    const expr = String(args)
    try {
      const v = safeEval(expr)
      if (Number.isNaN(v)) return 'Error: not a number'
      return `${expr} = ${formatNum(v)}`
    } catch (e) {
      return 'Error: ' + (e as Error).message
    }
  },
}

/** Save a note locally. */
function noteTool(store: ToolStore): AgentTool {
  return {
    name: 'note',
    description: 'Save a note on this device. Args: "title | body".',
    parse: (raw) => (raw.includes('|') ? raw : raw.trim() ? raw : null),
    run: (args) => {
      const s = String(args)
      const [title, ...rest] = s.split('|')
      const key = title.trim() || 'untitled'
      const body = (rest.join('|') || title).trim()
      store.notes.set(key, body)
      return `Saved note "${key}" on-device (${store.notes.size} total).`
    },
  }
}

/** Search saved notes. */
function notesSearchTool(store: ToolStore): AgentTool {
  return {
    name: 'notes_search',
    description: 'Search on-device notes by keyword. Args: a keyword.',
    parse: (raw) => (raw.trim() ? raw.trim() : null),
    run: (args) => {
      const q = String(args).toLowerCase()
      const hits: string[] = []
      for (const [k, v] of store.notes) {
        if (k.toLowerCase().includes(q) || v.toLowerCase().includes(q)) {
          hits.push(`• ${k}: ${v}`)
        }
      }
      return hits.length ? hits.join('\n') : `No notes matched "${q}".`
    },
  }
}

/** Word / character counter. */
const wordcountTool: AgentTool = {
  name: 'wordcount',
  description: 'Count words and characters in the given text. Args: the text.',
  parse: (raw) => (raw.trim() ? raw : null),
  run: (args) => {
    const s = String(args).trim()
    const words = s ? s.split(/\s+/).length : 0
    const chars = s.length
    return `${words} words, ${chars} characters.`
  },
}

export function defaultTools(store: ToolStore): AgentTool[] {
  return [timeTool, calcTool, noteTool(store), notesSearchTool(store), wordcountTool]
}

export function toolSpec(tools: AgentTool[]): string {
  return tools
    .map(
      (t) =>
        `- ${t.name}: ${t.description}`,
    )
    .join('\n')
}

function formatNum(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(8)))
}
