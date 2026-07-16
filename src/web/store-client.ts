// ─────────────────────────────────────────────────────────────────────────
// Lantern · sync client
// Reads/writes agent state (conversation memory, deferred-task log) through
// the server's /api/sync, which fronts Alibaba Cloud OSS (or local fallback).
// ─────────────────────────────────────────────────────────────────────────

export interface HealthInfo {
  ok: boolean
  qwenCloud: boolean
  syncBackend: string
  ossConfigured: boolean
  time: string
}

export async function getHealth(): Promise<HealthInfo> {
  const r = await fetch('/api/health')
  return r.json()
}

export async function readSync<T = unknown>(key: string): Promise<T | null> {
  const r = await fetch(`/api/sync/${encodeURIComponent(key)}`)
  const j = await r.json()
  return j.ok ? (j.value as T) : null
}

export async function writeSync(key: string, value: unknown): Promise<string> {
  const r = await fetch(`/api/sync/${encodeURIComponent(key)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  })
  const j = await r.json()
  return j.backend ?? 'unknown'
}
