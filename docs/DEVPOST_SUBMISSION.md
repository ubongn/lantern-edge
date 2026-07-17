# Lantern Edge — Devpost Submission Text
## (for https://qwencloud-hackathon.devpost.com/)

---

### Project Name
**Lantern Edge**

### Track
**Track 5: EdgeAgent**

### Tagline
An offline-first edge AI agent that runs real Qwen models on-device, degrades gracefully when the internet drops, and syncs everything to Alibaba Cloud OSS.

### Description

**The Problem:** Every AI agent today is a thin wrapper around a cloud API. When the network drops — on a factory floor, in a rural clinic, on a plane — the agent dies. Users get nothing.

**The Solution:** Lantern Edge is a model-free classification engine that routes every task to the cheapest brain that can handle it well:

1. **Local tools** (time, calculator, notes) — zero network, zero model, instant
2. **Edge models** (Qwen 0.5B–3B via WebGPU) — on-device inference for privacy-sensitive or offline tasks  
3. **Qwen Cloud** (DashScope) — streaming completions for complex reasoning when online
4. **Deferred queue** — complex tasks queued offline, refined automatically on reconnect

The classifier makes routing decisions **without any model** — using complexity analysis, capability scoring, privacy detection, and reasoning depth estimation. It's pure functions, fully unit-tested.

**Architecture:**
- **Edge (Browser):** React + Vite, real Qwen models via WebLLM/WebGPU, tool execution engine
- **Server (Express):** Qwen Cloud streaming proxy (DashScope SSE), Alibaba Cloud OSS for state sync
- **Core Engine:** Model-free classifier → degradation policy → agent loop with tools

**Key Features:**
- 🧠 Model-free routing — no LLM needed for routing decisions
- 📴 Graceful degradation — offline = tools + deferred, not failure
- ☁️ Qwen Cloud integration — streaming via DashScope API (qwen-turbo, qwen-plus, qwen-max)
- 📦 Alibaba Cloud OSS — state sync with local-disk fallback
- 🔒 Privacy mode — force all tasks to stay on-device
- 🧪 35 unit tests — classifier, policy, agent, calculator all tested
- 🌗 Light/dark mode — polished UI with toggle

**Alibaba Cloud Usage:**
- `server/sync.ts` — Alibaba Cloud OSS (Object Storage Service) for persistent state sync
- Bucket: `lantern-edge-sync` in `oss-cn-hangzhou`
- Graceful fallback to local disk when OSS is unavailable

**Qwen Cloud Usage:**
- `server/qwen.ts` — DashScope streaming proxy via Qwen Cloud API
- Models: qwen-turbo, qwen-plus, qwen-max, qwen-long
- International endpoint: `dashscope-intl.aliyuncs.com`
- Real streaming SSE completions

### GitHub Repository
https://github.com/ubongn/lantern-edge

### Demo URL
https://lantern-edge.onrender.com/

### Architecture Diagram
https://lantern-edge.onrender.com/architecture.html

### Video
[YouTube/Vimeo link — ~3 min demo]

### Open Source License
MIT

### Built With
- TypeScript, React, Vite, Express
- WebLLM / WebGPU (on-device Qwen models)
- Qwen Cloud / DashScope API
- Alibaba Cloud OSS (Object Storage Service)
- Node.js, Vitest (35 tests)
- Docker, Render (deployment)

### Track Justification
Lantern Edge is a **Track 5: EdgeAgent** entry. It demonstrates:

1. **Edge-cloud orchestration under bandwidth/latency constraints** — the classifier routes tasks based on network state, capability requirements, and latency budgets. Online = cloud. Offline = local tools + deferred queue.

2. **Privacy-aware data handling** — Privacy mode forces all processing to stay on-device. The classifier detects privacy-sensitive tasks and routes them locally even when cloud is available.

3. **Graceful degradation in offline/weak-network scenarios** — The core innovation. When offline: simple tasks use local tools instantly, complex tasks are queued for refinement. When back online: the deferred queue drains and responses update in place. The agent never breaks.
