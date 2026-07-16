// ─────────────────────────────────────────────────────────────────────────
// Lantern server · API entry point
//   GET  /api/health           → cloud/OSS availability for the dashboard
//   POST /api/chat             → streaming Qwen Cloud completion (SSE)
//   GET  /api/sync/:key        → read synced agent state
//   PUT  /api/sync/:key        → write synced agent state
// ─────────────────────────────────────────────────────────────────────────

import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ChatMessage } from '../src/core/types.js'
import { streamQwen, qwenAvailable, CloudUnavailableError, type QwenModel } from './qwen.js'
import { readSync, writeSync, ossAvailable, backendLabel } from './sync.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const app = express()
app.use(cors())
app.use(express.json({ limit: '4mb' }))

const PORT = Number(process.env.PORT) || 8787

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'lantern-edge',
    qwenCloud: qwenAvailable(),
    syncBackend: backendLabel(),
    ossConfigured: ossAvailable(),
    time: new Date().toISOString(),
  })
})

app.post('/api/chat', async (req, res) => {
  const { messages, model, temperature, maxTokens } = (req.body ?? {}) as {
    messages: ChatMessage[]
    model?: QwenModel
    temperature?: number
    maxTokens?: number
  }

  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ ok: false, error: 'messages required' })
  }

  if (!qwenAvailable()) {
    return res.status(503).json({
      ok: false,
      reason: 'cloud_unavailable',
      message: 'Qwen Cloud API key not configured on the server. The agent will use the local edge brain.',
    })
  }

  // Server-Sent Events stream.
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache, no-transform')
  res.setHeader('Connection', 'keep-alive')
  res.flushHeaders?.()

  const send = (obj: unknown) => res.write(`data: ${JSON.stringify(obj)}\n\n`)
  try {
    const { text, tps } = await streamQwen(
      messages,
      { model, temperature, maxTokens },
      { onToken: (delta) => send({ token: delta }) },
    )
    send({ done: true, tps, length: text.length })
  } catch (e) {
    if (e instanceof CloudUnavailableError) {
      send({ error: 'cloud_unavailable', message: e.message })
    } else {
      send({ error: 'cloud_error', message: (e as Error).message })
    }
  } finally {
    res.end()
  }
})

app.get('/api/sync/:key', async (req, res) => {
  try {
    const value = await readSync(req.params.key)
    res.json({ ok: true, value })
  } catch (e) {
    res.status(500).json({ ok: false, error: (e as Error).message })
  }
})

app.put('/api/sync/:key', async (req, res) => {
  try {
    await writeSync(req.params.key, req.body)
    res.json({ ok: true, backend: backendLabel() })
  } catch (e) {
    res.status(500).json({ ok: false, error: (e as Error).message })
  }
})

// ── Serve the built frontend (dist/) ────────────────────────────────────
const distDir = path.resolve(__dirname, '..', 'dist')
app.use(express.static(distDir))
// SPA catch-all: non-/api routes serve index.html
app.get('*', (_req, res) => {
  res.sendFile(path.join(distDir, 'index.html'))
})

app.listen(PORT, () => {
  console.log(` Lantern server on http://localhost:${PORT}`)
  console.log(`   Qwen Cloud : ${qwenAvailable() ? 'configured ✓' : 'not configured (offline demo)'}`)
  console.log(`   Sync       : ${backendLabel()}`)
})
