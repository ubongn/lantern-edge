// ─────────────────────────────────────────────────────────────────────────
// Lantern · App shell + orchestration
// Wires the degradation engine to BOTH brains and renders a live dashboard:
//  • connection toggle (online ⇄ offline, the demo lever)
//  • on-device Qwen model loader (WebGPU)
//  • per-turn route decision + capability score
//  • streaming agent chat with tool steps
//  • deferred-refinement queue that drains on reconnect
// ─────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  assess,
  decideRoute,
  defaultCloudProfile,
  defaultTools,
  createStore,
  runAgent,
  DeferredQueue,
  type AgentStep,
  type BrainId,
  type BrainProfile,
  type ChatMessage,
  type ConnectionState,
  type DeferredTask,
  type RouteDecision,
  type RoutePreferences,
  type TaskAssessment,
} from '../core/index.js'
import {
  EDGE_MODELS,
  EdgeEngine,
  edgeModelById,
  edgeProfileFrom,
  webgpuAvailable,
  type LoadProgress,
} from './webllm-engine.js'
import { cloudCompleteFn, CLOUD_MODELS, type QwenModel } from './cloud-client.js'
import { getHealth, readSync, writeSync, type HealthInfo } from './store-client.js'

interface UIMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  brain?: BrainId
  route?: RouteDecision
  assessment?: TaskAssessment
  steps?: AgentStep[]
  streaming?: boolean
  tps?: number
  deferred?: boolean
  refined?: string
  error?: string
}

const uid = () => Math.random().toString(36).slice(2, 10)

/** Hide in-flight tool-call markup, show only the "thought" prose. */
function visibleStream(buf: string): string {
  const i1 = buf.indexOf('<tool')
  const i2 = buf.indexOf('```tool')
  const idx = [i1, i2].filter((i) => i >= 0).sort((a, b) => a - b)[0]
  return idx >= 0 ? buf.slice(0, idx).trimEnd() : buf
}

const EXAMPLES = [
  'What time is it right now?',
  'Calculate 1284 * 37 + 99',
  'Note groceries: oat milk, sourdough, espresso beans',
  'Summarize the key points of offline-first software design',
  'Design a step-by-step plan to learn Rust in 30 days',
]

export function App() {
  // ── connection & preferences ───────────────────────────────────────────
  const [connection, setConnection] = useState<ConnectionState>('online')
  const [prefs, setPrefs] = useState<RoutePreferences>({
    preferEdge: true,
    localTrust: 0.55,
    privacyMode: false,
  })
  const [cloudModel, setCloudModel] = useState<QwenModel>(CLOUD_MODELS.plus)

  // ── edge brain ─────────────────────────────────────────────────────────
  const engineRef = useRef<EdgeEngine>(new EdgeEngine())
  const [edgeModelId, setEdgeModelId] = useState(EDGE_MODELS[1].id)
  const [edgeStatus, setEdgeStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [loadProgress, setLoadProgress] = useState<LoadProgress>({ progress: 0, text: '' })
  const [edgeError, setEdgeError] = useState('')

  // ── cloud ──────────────────────────────────────────────────────────────
  const [health, setHealth] = useState<HealthInfo | null>(null)

  // ── chat ───────────────────────────────────────────────────────────────
  const [messages, setMessages] = useState<UIMessage[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const storeRef = useRef(createStore())

  // ── deferred queue ─────────────────────────────────────────────────────
  const queueRef = useRef(new DeferredQueue())
  const [queueVersion, setQueueVersion] = useState(0)

  const streamBufRef = useRef('')
  const scrollRef = useRef<HTMLDivElement>(null)

  const gpuOk = useMemo(() => webgpuAvailable(), [])

  // Health poll
  useEffect(() => {
    getHealth().then(setHealth).catch(() => setHealth(null))
    const t = setInterval(() => getHealth().then(setHealth).catch(() => {}), 8000)
    return () => clearInterval(t)
  }, [])

  // Restore conversation from sync on load
  useEffect(() => {
    readSync<UIMessage[]>('conversation').then((m) => {
      if (Array.isArray(m) && m.length) setMessages(m)
    })
  }, [])

  // Autoscroll
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages])

  // Persist conversation
  useEffect(() => {
    if (messages.length) writeSync('conversation', messages)
  }, [messages])

  const edgeModel = useMemo(() => edgeModelById(edgeModelId), [edgeModelId])
  const localProfile = useMemo<BrainProfile>(
    () => edgeProfileFrom(edgeModel, edgeStatus === 'ready'),
    [edgeModel, edgeStatus],
  )
  const cloudProfile = useMemo<BrainProfile>(
    () => defaultCloudProfile({ available: Boolean(health?.qwenCloud) }),
    [health],
  )

  // ── edge model load ────────────────────────────────────────────────────
  const loadModel = useCallback(async (id: string) => {
    setEdgeStatus('loading')
    setEdgeError('')
    setLoadProgress({ progress: 0, text: 'Starting…' })
    try {
      await engineRef.current.load(id, (p) => setLoadProgress(p))
      setEdgeStatus('ready')
    } catch (e) {
      setEdgeStatus('error')
      setEdgeError((e as Error).message)
    }
  }, [])

  // ── send ───────────────────────────────────────────────────────────────
  const send = useCallback(
    async (text: string) => {
      const clean = text.trim()
      if (!clean || busy) return

      const userMsg: UIMessage = { id: uid(), role: 'user', content: clean }
      const assistantId = uid()
      const assistantMsg: UIMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        streaming: true,
      }
      setMessages((prev) => [...prev, userMsg, assistantMsg])
      setInput('')
      setBusy(true)
      streamBufRef.current = ''

      const assessment = assess(clean)
      const decision = decideRoute(assessment, localProfile, cloudProfile, connection, prefs)

      setMessages((prev) =>
        prev.map((m) => (m.id === assistantId ? { ...m, assessment, route: decision, brain: decision.brain } : m)),
      )

      // Pick the brain.
      const useCloud =
        decision.brain === 'cloud' && connection === 'online' && Boolean(health?.qwenCloud)
      const complete = useCloud
        ? cloudCompleteFn({ model: cloudModel })
        : engineRef.current.isLoaded
          ? engineRef.current.asCompleteFn()
          : null

      if (!complete) {
        // If the policy deferred this task (offline + cloud needed), queue it
        // for cloud refinement on reconnect — don't show a scary error.
        if (decision.deferred) {
          const task: DeferredTask = {
            id: assistantId + '-refine',
            prompt: clean,
            messages: [],
            createdAt: Date.now(),
            assessment,
            localAnswer: '',
            status: 'queued',
          }
          queueRef.current.enqueue(task)
          setQueueVersion((v) => v + 1)
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    streaming: false,
                    content:
                      '⏳ No edge model available — your request has been queued. It will be answered by Qwen Cloud the moment you reconnect.',
                    deferred: true,
                  }
                : m,
            ),
          )
          setBusy(false)
          return
        }
        const reason = !gpuOk
          ? 'WebGPU is unavailable in this browser. Use Chrome/Edge desktop, then load an edge model.'
          : decision.brain === 'cloud'
            ? 'Cloud unreachable and no edge model loaded. Load an edge model or reconnect.'
            : 'No edge model loaded — pick one and click Load.'
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, streaming: false, error: reason } : m,
          ),
        )
        setBusy(false)
        return
      }

      // Build conversation history for the agent (final assistant contents only).
      const history: ChatMessage[] = messages
        .filter((m) => !m.streaming && !m.error && m.content)
        .map((m) => ({ role: m.role, content: m.content }) as ChatMessage)
      history.push({ role: 'user', content: clean })

      const onToken = (delta: string) => {
        streamBufRef.current += delta
        const vis = visibleStream(streamBufRef.current)
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: vis } : m)),
        )
      }

      try {
        const result = await runAgent({
          complete,
          tools: defaultTools(storeRef.current),
          messages: history,
          onToken,
          maxSteps: 4,
          persona:
            'You are Lantern, a concise offline-first assistant. You can use tools when helpful. Keep answers short.',
        })
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: result.answer,
                  streaming: false,
                  tps: result.tps,
                  steps: result.steps.length > 1 || result.steps[0]?.toolName ? result.steps : undefined,
                }
              : m,
          ),
        )

        // Queue a cloud refinement if the policy deferred it.
        if (decision.deferred) {
          const task: DeferredTask = {
            id: assistantId + '-refine',
            prompt: clean,
            messages: history,
            createdAt: Date.now(),
            assessment,
            localAnswer: result.answer,
            status: 'queued',
          }
          queueRef.current.enqueue(task)
          setQueueVersion((v) => v + 1)
        }
      } catch (e) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, streaming: false, error: (e as Error).message }
              : m,
          ),
        )
      } finally {
        setBusy(false)
      }
    },
    [busy, localProfile, cloudProfile, connection, prefs, health, cloudModel, gpuOk, messages],
  )

  // ── flush deferred queue on reconnect ──────────────────────────────────
  const flushQueue = useCallback(async () => {
    if (!health?.qwenCloud) return
    const pending = queueRef.current.pending()
    for (const task of pending) {
      task.status = 'refining'
      setQueueVersion((v) => v + 1)
      try {
        const res = await runAgent({
          complete: cloudCompleteFn({ model: cloudModel }),
          tools: defaultTools(storeRef.current),
          messages: task.messages,
          maxSteps: 4,
        })
        queueRef.current.resolve(task.id, res.answer)
        // Attach refined answer to the original assistant message.
        setMessages((prev) =>
          prev.map((m) =>
            m.id === task.id.replace('-refine', '')
              ? { ...m, refined: res.answer, deferred: false }
              : m,
          ),
        )
      } catch {
        queueRef.current.fail(task.id)
      }
      setQueueVersion((v) => v + 1)
    }
  }, [health, cloudModel])

  // Auto-flush when we come online with cloud available.
  useEffect(() => {
    if (connection === 'online' && health?.qwenCloud && queueRef.current.pending().length > 0) {
      flushQueue()
    }
  }, [connection, health, queueVersion, flushQueue])

  const queueList = queueRef.current.list()

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">🔥</span>
          <div>
            <h1>Lantern</h1>
            <p className="tagline">Offline-first edge agent · powered by Qwen</p>
          </div>
        </div>
        <div className="topbar-controls">
          <ConnectionToggle connection={connection} onChange={setConnection} />
          <label className="chip-toggle" title="Never leave the device">
            <input
              type="checkbox"
              checked={prefs.privacyMode}
              onChange={(e) => setPrefs((p) => ({ ...p, privacyMode: e.target.checked }))}
            />
            <span>🔒 Privacy mode</span>
          </label>
          <button
            className="theme-toggle"
            title="Toggle light / dark"
            onClick={() => {
              const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
              document.documentElement.dataset.theme = next
              localStorage.setItem('lantern-theme', next)
            }}
          >🌗</button>
        </div>
      </header>

      <main className="layout">
        {/* ── chat column ─────────────────────────────────────────────── */}
        <section className="chat-col">
          <div className="chat-scroll" ref={scrollRef}>
            {messages.length === 0 && (
              <div className="empty">
                <div className="empty-icon">🔥</div>
                <span className="empty-eyebrow">Edge AI · always on</span>
                <h2>Your agent stays on when the internet goes off.</h2>
                <p>
                  Real Qwen models run on this device via WebGPU. When online, hard tasks
                  escalate to Qwen Cloud. Toggle the connection above to watch it degrade
                  gracefully.
                </p>
                <div className="examples">
                  {EXAMPLES.map((ex) => (
                    <button key={ex} className="example" onClick={() => send(ex)} disabled={busy}>
                      {ex}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m) => (
              <MessageBubble key={m.id} m={m} />
            ))}
          </div>

          <div className="composer">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  send(input)
                }
              }}
              placeholder="Ask Lantern anything — it works offline…"
              rows={1}
            />
            <button className="send-btn" onClick={() => send(input)} disabled={busy || !input.trim()}>
              {busy ? '…' : 'Send'}
            </button>
          </div>
        </section>

        {/* ── control column ──────────────────────────────────────────── */}
        <aside className="side-col">
          <BrainPanel
            gpuOk={gpuOk}
            edgeModelId={edgeModelId}
            setEdgeModelId={setEdgeModelId}
            edgeStatus={edgeStatus}
            loadProgress={loadProgress}
            edgeError={edgeError}
            localProfile={localProfile}
            cloudProfile={cloudProfile}
            connection={connection}
            health={health}
            cloudModel={cloudModel}
            setCloudModel={setCloudModel}
            onLoad={() => loadModel(edgeModelId)}
          />

          {messages.length > 0 && messages[messages.length - 1].route && (
            <RouteCard
              route={messages[messages.length - 1].route!}
              assessment={messages[messages.length - 1].assessment!}
            />
          )}

          <DeferredPanel
            tasks={queueList}
            version={queueVersion}
            onFlush={flushQueue}
            online={connection === 'online' && Boolean(health?.qwenCloud)}
          />

          <div className="card footer-card">
            <div className="kv">
              <span>Prefer edge</span>
              <Toggle on={prefs.preferEdge} onChange={(v) => setPrefs((p) => ({ ...p, preferEdge: v }))} />
            </div>
            <div className="kv">
              <span>Local trust threshold</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={prefs.localTrust}
                onChange={(e) => setPrefs((p) => ({ ...p, localTrust: Number(e.target.value) }))}
              />
              <span className="num">{Math.round(prefs.localTrust * 100)}%</span>
            </div>
            <div className="kv sync">
              <span>Cloud sync</span>
              <span className="muted">{health?.syncBackend ?? '…'}</span>
            </div>
          </div>
        </aside>
      </main>

      <footer className="footer">
        <div className="footer-inner">
          <span className="footer-text">
            Built for <strong>Qwen Cloud Global AI Hackathon</strong>
          </span>
          <div className="footer-badges">
            <span className="footer-badge alibaba">☁️ Alibaba Cloud</span>
            <span className="footer-badge qwen">☁️ Qwen Cloud</span>
          </div>
          <a
            className="footer-link"
            href="https://github.com/ubongn/lantern-edge"
            target="_blank"
            rel="noopener noreferrer"
          >
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12 .5C5.73.5.5 5.73.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.27-.01-1.17-.02-2.12-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .96-.31 3.15 1.18a10.9 10.9 0 0 1 5.74 0c2.18-1.49 3.14-1.18 3.14-1.18.63 1.58.23 2.75.11 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.38-5.25 5.67.41.36.78 1.06.78 2.14 0 1.55-.01 2.8-.01 3.18 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.73 18.27.5 12 .5z" />
            </svg>
            ubongn/lantern-edge ↗
          </a>
        </div>
      </footer>
    </div>
  )
}

// ── sub-components ────────────────────────────────────────────────────────

function ConnectionToggle({
  connection,
  onChange,
}: {
  connection: ConnectionState
  onChange: (c: ConnectionState) => void
}) {
  return (
    <div className="conn-toggle" role="group" aria-label="connection">
      <button className={connection === 'online' ? 'active online' : ''} onClick={() => onChange('online')}>
        ● Online
      </button>
      <button className={connection === 'offline' ? 'active offline' : ''} onClick={() => onChange('offline')}>
        ○ Offline
      </button>
    </div>
  )
}

function MessageBubble({ m }: { m: UIMessage }) {
  const brainLabel = m.brain === 'cloud' ? '☁️ Qwen Cloud' : '⚡ On-device'
  return (
    <div className={`msg ${m.role}`}>
      <div className="msg-head">
        <span className="avatar">{m.role === 'user' ? '🧑' : '🔥'}</span>
        <div className="msg-meta">
          <span className="role-name">{m.role === 'user' ? 'You' : 'Lantern'}</span>
          {m.role === 'assistant' && (
            <span className={`brain-badge ${m.brain ?? 'local'}`}>{brainLabel}</span>
          )}
        </div>
      </div>
      <div className="msg-body">
        {m.error ? (
          <div className="error-text">⚠️ {m.error}</div>
        ) : (
          <>
            <p className="msg-content">{m.content || (m.streaming ? '…' : '')}</p>
            {m.steps && m.steps.length > 0 && (
              <div className="steps">
                {m.steps
                  .filter((s) => s.toolName)
                  .map((s, i) => (
                    <div className="step" key={i}>
                      <span className="step-tool">🔧 {s.toolName}</span>
                      {s.toolArgs && <code className="step-args">{s.toolArgs}</code>}
                      <span className="step-result">→ {s.toolResult}</span>
                    </div>
                  ))}
              </div>
            )}
            {m.deferred && <div className="deferred-tag">⏳ Cloud refinement queued</div>}
            {m.refined && (
              <div className="refined">
                <div className="refined-label">☁️ Refined by cloud on reconnect:</div>
                <p>{m.refined}</p>
              </div>
            )}
            {m.route && <RouteStrip route={m.route} assessment={m.assessment} tps={m.tps} />}
          </>
        )}
      </div>
    </div>
  )
}

function RouteStrip({
  route,
  assessment,
  tps,
}: {
  route: RouteDecision
  assessment?: TaskAssessment
  tps?: number
}) {
  return (
    <div className="route-strip">
      <span className={`rs-brain ${route.brain}`}>{route.brain === 'cloud' ? '☁️ cloud' : '⚡ edge'}</span>
      {assessment && <span className="rs-tier">{assessment.tier}</span>}
      <span className="rs-score">capability {Math.round(route.localCapabilityScore * 100)}%</span>
      {tps ? <span className="rs-tps">{tps.toFixed(1)} tok/s</span> : null}
      <span className="rs-reason">{route.reason}</span>
    </div>
  )
}

function BrainPanel(props: {
  gpuOk: boolean
  edgeModelId: string
  setEdgeModelId: (id: string) => void
  edgeStatus: 'idle' | 'loading' | 'ready' | 'error'
  loadProgress: LoadProgress
  edgeError: string
  localProfile: BrainProfile
  cloudProfile: BrainProfile
  connection: ConnectionState
  health: HealthInfo | null
  cloudModel: QwenModel
  setCloudModel: (m: QwenModel) => void
  onLoad: () => void
}) {
  const {
    gpuOk,
    edgeModelId,
    setEdgeModelId,
    edgeStatus,
    loadProgress,
    edgeError,
    localProfile,
    cloudProfile,
    health,
    cloudModel,
    setCloudModel,
    onLoad,
  } = props
  return (
    <div className="card brain-card">
      <h3>Brains</h3>

      <div className={`brain-row ${localProfile.available ? 'on' : 'off'}`}>
        <div className="brain-icon">⚡</div>
        <div className="brain-info">
          <div className="brain-name">{localProfile.label}</div>
          <div className="brain-host">{localProfile.host}</div>
        </div>
        <div className={`status-dot ${localProfile.available ? 'ok' : 'idle'}`} />
      </div>

      <div className="model-picker">
        <select value={edgeModelId} onChange={(e) => setEdgeModelId(e.target.value)} disabled={edgeStatus === 'loading'}>
          {EDGE_MODELS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label} · {(m.vramMB / 1024).toFixed(1)}GB
            </option>
          ))}
        </select>
        <button
          className="load-btn"
          onClick={onLoad}
          disabled={!gpuOk || edgeStatus === 'loading'}
        >
          {edgeStatus === 'loading' ? 'Loading…' : edgeStatus === 'ready' ? 'Loaded ✓ (reload)' : 'Load to device'}
        </button>
      </div>
      <p className="model-blurb">{edgeModelById(edgeModelId).blurb}</p>

      {edgeStatus === 'loading' && (
        <div className="progress">
          <div className="progress-bar" style={{ width: `${Math.round(loadProgress.progress * 100)}%` }} />
          <span>{Math.round(loadProgress.progress * 100)}%</span>
        </div>
      )}
      {edgeStatus === 'error' && <div className="error-text small">⚠️ {edgeError}</div>}
      {!gpuOk && edgeStatus !== 'loading' && (
        <div className="warn-text small">WebGPU not detected. Use Chrome/Edge desktop for on-device inference.</div>
      )}

      <div className="divider" />

      <div className={`brain-row ${cloudProfile.available ? 'on' : 'off'}`}>
        <div className="brain-icon">☁️</div>
        <div className="brain-info">
          <div className="brain-name">{cloudProfile.label}</div>
          <div className="brain-host">{cloudProfile.host}</div>
        </div>
        <div className={`status-dot ${cloudProfile.available ? 'ok' : 'idle'}`} />
      </div>
      <select value={cloudModel} onChange={(e) => setCloudModel(e.target.value as QwenModel)} className="cloud-select">
        {Object.values(CLOUD_MODELS).map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      <div className="kv tight">
        <span className="muted small">Configured</span>
        <span className={`badge ${health?.qwenCloud ? 'ok' : 'warn'}`}>{health?.qwenCloud ? 'API key set' : 'no key'}</span>
      </div>
    </div>
  )
}

function RouteCard({ route, assessment }: { route: RouteDecision; assessment: TaskAssessment }) {
  return (
    <div className="card route-card">
      <h3>Routing decision</h3>
      <div className="route-grid">
        <Metric label="Tier" value={assessment.tier} />
        <Metric label="Local capability" value={`${Math.round(route.localCapabilityScore * 100)}%`} />
        <Metric label="Routed to" value={route.brain === 'cloud' ? '☁️ Cloud' : '⚡ Edge'} accent={route.brain} />
        <Metric label="Deferred refine" value={route.deferred ? 'Yes ⏳' : 'No'} />
      </div>
      <div className="caps">
        {assessment.capabilities.map((c) => (
          <span key={c} className="cap">{c}</span>
        ))}
        {assessment.privacySensitive && <span className="cap private">🔒 private</span>}
      </div>
      <p className="route-reason">{route.reason}</p>
    </div>
  )
}

function Metric({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="metric">
      <span className="metric-label">{label}</span>
      <span className={`metric-value ${accent ?? ''}`}>{value}</span>
    </div>
  )
}

function DeferredPanel({
  tasks,
  onFlush,
  online,
}: {
  tasks: DeferredTask[]
  version: number
  onFlush: () => void
  online: boolean
}) {
  const pending = tasks.filter((t) => t.status === 'queued' || t.status === 'refining')
  if (tasks.length === 0) return null
  return (
    <div className="card defer-card">
      <h3>Deferred refinements {pending.length > 0 && <span className="count">{pending.length}</span>}</h3>
      {tasks.map((t) => (
        <div key={t.id} className="defer-item">
          <div className="defer-prompt">“{t.prompt.slice(0, 48)}{t.prompt.length > 48 ? '…' : ''}”</div>
          <div className={`defer-status ${t.status}`}>
            {t.status === 'queued' && '⏳ waiting for cloud'}
            {t.status === 'refining' && '🔄 refining…'}
            {t.status === 'done' && '✓ refined'}
            {t.status === 'failed' && '✗ failed'}
          </div>
        </div>
      ))}
      {pending.length > 0 && online && (
        <button className="flush-btn" onClick={onFlush}>
          Refine now with cloud
        </button>
      )}
    </div>
  )
}

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button className={`switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)} aria-pressed={on}>
      <span className="knob" />
    </button>
  )
}
