// ─────────────────────────────────────────────────────────────────────────
// Lantern · WebLLM edge engine
// Loads a REAL quantized Qwen model into the browser via WebGPU (MLC WebLLM)
// and exposes it as a CompleteFn the agent loop can call. No network after the
// one-time model download — inference is fully on-device and private.
// ─────────────────────────────────────────────────────────────────────────

import type { CreateMLCEngine } from '@mlc-ai/web-llm'
import type { BrainProfile, ChatMessage } from '../core/types.js'
import type { CompleteFn, CompleteOpts, CompleteResult } from '../core/agent.js'

export interface EdgeModel {
  id: string
  label: string
  vramMB: number
  quality: number
  contextWindow: number
  blurb: string
}

// Curated on-device Qwen lineup (verified present in web-llm 0.2.84).
export const EDGE_MODELS: EdgeModel[] = [
  {
    id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',
    label: 'Qwen2.5 · 0.5B',
    vramMB: 945,
    quality: 0.36,
    contextWindow: 2048,
    blurb: 'Tiny & instant — low-end phones, IoT.',
  },
  {
    id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
    label: 'Qwen2.5 · 1.5B',
    vramMB: 1630,
    quality: 0.46,
    contextWindow: 2048,
    blurb: 'Balanced default for laptops.',
  },
  {
    id: 'Qwen2.5-3B-Instruct-q4f16_1-MLC',
    label: 'Qwen2.5 · 3B',
    vramMB: 2505,
    quality: 0.6,
    contextWindow: 3072,
    blurb: 'Higher quality, needs ~3GB VRAM.',
  },
  {
    id: 'Qwen3-1.7B-q4f16_1-MLC',
    label: 'Qwen3 · 1.7B',
    vramMB: 2037,
    quality: 0.55,
    contextWindow: 2560,
    blurb: 'Newest Qwen3, better reasoning.',
  },
  {
    id: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',
    label: 'Qwen2.5-Coder · 1.5B',
    vramMB: 1630,
    quality: 0.5,
    contextWindow: 2048,
    blurb: 'Code-specialized on the edge.',
  },
]

export function edgeModelById(id: string): EdgeModel {
  return EDGE_MODELS.find((m) => m.id === id) ?? EDGE_MODELS[0]
}

export function edgeProfileFrom(model: EdgeModel, available: boolean): BrainProfile {
  return {
    id: 'local',
    label: model.label,
    capabilities: ['chat', 'summarize', 'creative', 'code', 'tool-use'],
    quality: model.quality,
    contextWindow: model.contextWindow,
    speed: 0,
    available,
    host: 'WebGPU · on-device',
  }
}

export function webgpuAvailable(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator
}

export interface LoadProgress {
  progress: number // 0..1
  text: string
}

/**
 * Manages a single on-device WebLLM engine. Load → stream → unload.
 */
export class EdgeEngine {
  private engine: Awaited<ReturnType<typeof CreateMLCEngine>> | null = null
  private loadedId: string | null = null
  private loading = false

  get modelId(): string | null {
    return this.loadedId
  }
  get isLoaded(): boolean {
    return this.engine !== null
  }
  get isLoading(): boolean {
    return this.loading
  }

  async load(
    modelId: string,
    onProgress: (p: LoadProgress) => void,
  ): Promise<void> {
    if (this.loadedId === modelId && this.engine) return
    await this.unload()
    this.loading = true

    // Pre-flight: verify WebGPU is actually usable (not just present in navigator)
    if (!webgpuAvailable()) {
      this.loading = false
      throw new Error('WebGPU is not available in this browser. Use Chrome or Edge 113+ with hardware acceleration enabled.')
    }
    try {
      const adapter = await (navigator as any).gpu.requestAdapter()
      if (!adapter) {
        this.loading = false
        throw new Error('No WebGPU adapter found. Your GPU drivers may need updating, or hardware acceleration is disabled.')
      }
    } catch (e) {
      this.loading = false
      throw new Error('WebGPU adapter check failed. Update your GPU drivers and enable hardware acceleration in browser settings.')
    }

    try {
      const mod = await import('@mlc-ai/web-llm')
      this.engine = await mod.CreateMLCEngine(modelId, {
        initProgressCallback: (r) => {
          onProgress({ progress: r.progress ?? 0, text: r.text ?? '' })
        },
      })
      this.loadedId = modelId
      this.loading = false
    } catch (e) {
      this.loading = false
      throw new Error('Failed to load edge model. WebGPU shader compilation failed — your GPU may not support the required compute shaders. Try updating GPU drivers or use a device with a dedicated GPU.')
    }
  }

  async unload(): Promise<void> {
    if (this.engine) {
      try {
        await this.engine.unload()
      } catch {
        /* ignore */
      }
      this.engine = null
      this.loadedId = null
    }
  }

  /** Stop an in-progress generation. */
  interrupt(): void {
    this.engine?.interruptGenerate?.()
  }

  /**
   * Build a CompleteFn bound to this engine. Streaming tokens are forwarded.
   */
  asCompleteFn(): CompleteFn {
    return async (messages: ChatMessage[], opts: CompleteOpts): Promise<CompleteResult> => {
      if (!this.engine) throw new Error('Edge engine not loaded')
      const start = performance.now()
      const stream = await this.engine.chat.completions.create({
        messages: messages.map((m) => ({ role: m.role, content: m.content })) as any,
        stream: true,
        temperature: opts.temperature ?? 0.7,
        max_tokens: opts.maxTokens ?? 512,
      })
      let text = ''
      let tokens = 0
      for await (const chunk of stream as any) {
        const delta = chunk.choices?.[0]?.delta?.content ?? ''
        if (delta) {
          text += delta
          tokens++
          opts.onToken?.(delta)
        }
      }
      const elapsed = (performance.now() - start) / 1000
      return { text, tps: elapsed > 0 ? tokens / elapsed : 0 }
    }
  }
}
