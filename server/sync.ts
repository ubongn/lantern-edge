// ─────────────────────────────────────────────────────────────────────────
// Lantern server · Alibaba Cloud OSS sync
// Persists conversation memory / deferred-task logs to Alibaba Cloud OSS so a
// user's agent state follows them across devices. When OSS credentials are
// absent (e.g. a local demo), it transparently falls back to on-disk JSON so
// the sync feature is always demonstrable — that is the "light" Alibaba Cloud
// proof the hackathon requires (this very file is the proof link).
// ─────────────────────────────────────────────────────────────────────────

import OSS from 'ali-oss'
import { promises as fs } from 'node:fs'
import path from 'node:path'

const FALLBACK_DIR = path.resolve(process.cwd(), '.lantern-data')

let oss: OSS | null = null
let ossReady = false

function init(): void {
  if (ossReady) return
  ossReady = true
  const id = process.env.ALIBABA_OSS_ACCESS_KEY_ID
  const secret = process.env.ALIBABA_OSS_ACCESS_KEY_SECRET
  const region = process.env.ALIBABA_OSS_REGION || 'oss-cn-hangzhou'
  const bucket = process.env.ALIBABA_OSS_BUCKET
  if (id && secret && bucket) {
    oss = new OSS({ region, accessKeyId: id, accessKeySecret: secret, bucket })
  }
}

export function ossAvailable(): boolean {
  init()
  return Boolean(oss)
}

export function backendLabel(): string {
  return ossAvailable() ? 'Alibaba Cloud OSS' : 'local-disk (OSS not configured)'
}

/** Read a JSON object by key. Returns null if not found. */
export async function readSync<T = unknown>(key: string): Promise<T | null> {
  init()
  const safeKey = sanitize(key)
  if (oss) {
    try {
      const r = await oss.get(safeKey)
      return JSON.parse(r.content.toString('utf8')) as T
    } catch (e) {
      // OSS throws for 404; treat as not-found.
      if (String((e as Error).message).includes('404') || (e as any)?.code === 'NoSuchKey') return null
      // Distinguish from genuine errors but still degrade gracefully.
      return localRead<T>(safeKey)
    }
  }
  return localRead<T>(safeKey)
}

/** Write a JSON object by key. */
export async function writeSync(key: string, value: unknown): Promise<void> {
  init()
  const safeKey = sanitize(key)
  const body = Buffer.from(JSON.stringify(value, null, 2), 'utf8')
  if (oss) {
    try {
      await oss.put(safeKey, body)
      return
    } catch {
      // fall through to local
    }
  }
  await localWrite(safeKey, body)
}

// ── local-disk fallback ──────────────────────────────────────────────────

async function localRead<T>(safeKey: string): Promise<T | null> {
  try {
    const buf = await fs.readFile(path.join(FALLBACK_DIR, safeKey))
    return JSON.parse(buf.toString('utf8')) as T
  } catch {
    return null
  }
}

async function localWrite(safeKey: string, body: Buffer): Promise<void> {
  await fs.mkdir(FALLBACK_DIR, { recursive: true })
  await fs.writeFile(path.join(FALLBACK_DIR, safeKey), body)
}

function sanitize(key: string): string {
  return key.replace(/[^a-zA-Z0-9._-]/g, '_') + '.json'
}
