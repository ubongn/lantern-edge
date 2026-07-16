<div align="center">

# 🔥 Lantern Edge

### An offline-first edge AI agent that runs real Qwen models on-device and degrades gracefully when the internet drops.

</div>

<p align="center">
  <em>Edge (WebGPU) · Cloud (Qwen / DashScope) · Sync (Alibaba Cloud OSS) — one brain is always on.</em>
</p>

---

> **One-liner:** Lantern is an edge AI agent that runs real, quantized **Qwen models entirely in your browser via WebGPU**, classifies each task *without* any model, routes it to the cheapest brain that can do it well, and **never breaks when you go offline** — it just degrades, queues a refinement, and syncs everything to the cloud when you reconnect.

<p align="center">
  <img src="docs/architecture.svg" alt="Lantern Edge architecture diagram" width="920">
</p>

---

## ✨ Why it exists

Most "AI apps" are thin wrappers over a cloud API: kill the network and they die. Edge-only apps are private and cheap but intellectually limited. **Lantern fuses both** with an explicit, testable **degradation policy** — the interesting part isn't that it can call a model, it's *the decision of which model, when, and what happens when it can't*.

Built for the **[Qwen Cloud Global AI Hackathon](https://qwencloud-hackathon.devpost.com/)** — **Track 5: EdgeAgent** (edge devices, offline degradation, cloud orchestration).

---

## 🧠 How it works

Three layers, one coherent loop.

### 1. The degradation engine (runs in the browser, no model needed)

Every user turn flows through a **model-free pipeline** that is identical online and offline, which makes routing deterministic and unit-testable:

| Stage | What it does |
|-------|--------------|
| **Classifier** (`classifier.ts`) | Regex/heuristic scoring — *no LLM call*. Assigns a **complexity tier**, required **capabilities**, an estimated **token budget**, a **reasoning-depth** score, and a **privacy** flag. |
| **Policy** (`policy.ts` · `decideRoute`) | A pure function: given the assessment + both brain profiles + connection state + user prefs, it returns a **route decision** — `local`, `cloud`, and whether to also **defer** a cloud refinement. |
| **Agent loop** (`agent.ts`) | A compact **ReAct loop**, agnostic to which brain produced the tokens. It parses lenient tool-calls, runs them **on-device**, feeds results back, and iterates until there's a plain answer. |

### 2. Two real brains

| Brain | Where | What |
|-------|-------|------|
| 🟠 **Local** | Your device, **WebGPU** | Real Qwen models loaded via **[WebLLM](https://github.com/mlc-ai/web-llm)**: Qwen2.5 0.5B / 1.5B / 3B, **Qwen3 1.7B**, Qwen2.5-Coder 1.5B — all quantized, all private. **Zero network after the one-time model download.** |
| 🔵 **Cloud** | Qwen Cloud (**DashScope**) | `qwen-turbo` / `plus` / `max` / `long`, streamed back over SSE through the Lantern server. |

### 3. Sync to the cloud

Conversation memory and the deferred-task log persist through `/api/sync` to **Alibaba Cloud OSS**, so your agent state follows you across devices. When OSS isn't configured (local demo), it transparently falls back to on-disk JSON — the sync surface is always demonstrable.

---

## 📶 Offline-first, by design

Lantern never treats "offline" as a hard failure. The policy encodes four rules:

- **🟠 Edge-first by default** — trivial and capable tasks run on-device. Cheaper, lower-latency, private, always available.
- **🔵 Escalate only when it pays** — hard tasks go to Qwen Cloud *only* when the quality gap justifies it.
- **⏳ Degrade, don't die** — offline + task over the local model's head → run the **best-effort local answer now** and **queue a cloud refinement** that drains automatically on reconnect.
- **🔐 Privacy is absolute** — a prompt flagged sensitive (passwords, health, financial…) **never leaves the device**, online or not.

A toggle in the UI lets you flip between **online ⇄ offline** and watch a real turn route differently — that's the demo lever.

---

## 🛠️ On-device tools

The agent is useful even with no brain at all, thanks to offline tools that run locally on every route:

- **`time`** — current date/time + timezone.
- **`calc`** — safe arithmetic via a hand-written **recursive-descent parser** (`+ - * / % ^`, parens, `sqrt/abs/sin/…`). **No `eval`, no `Function`** — bulletproof against injected expressions.
- **`note` / `notes_search`** — save and search local notes.

---

## 🧰 Tech stack

| | |
|---|---|
| **Edge** | React 18, Vite 5, TypeScript, **WebLLM + WebGPU** (`@mlc-ai/web-llm`) |
| **Core** | Framework-agnostic TS — classifier, policy, agent loop, safe evaluator |
| **Server** | Node + Express, **OpenAI SDK** (Qwen/DashScope compatible mode), **ali-oss**, SSE streaming |
| **Cloud** | **Qwen Cloud (DashScope)** for reasoning · **Alibaba Cloud OSS** for sync |
| **Quality** | Vitest (35 tests), strict TypeScript (`tsc --noEmit`), ESLint-friendly |

---

## 🚀 Getting started

### Prerequisites

- **Node 18+**
- A **WebGPU** browser (Chrome/Edge 113+) — required for on-device inference.
- *(Optional)* A Qwen Cloud API key and Alibaba Cloud OSS bucket. **None are required to run the demo** — Lantern degrades gracefully when they're absent.

### 1 · Install

```bash
git clone git@github.com:ubongn/lantern-edge.git
cd lantern-edge
npm install
```

### 2 · Configure (optional)

```bash
cp .env.example .env
```

```ini
# Qwen Cloud (DashScope) — https://bailian.console.aliyun.com
QWEN_API_KEY=

# Alibaba Cloud OSS — cross-device sync
ALIBABA_OSS_ACCESS_KEY_ID=
ALIBABA_OSS_ACCESS_KEY_SECRET=
ALIBABA_OSS_REGION=oss-cn-hangzhou
ALIBABA_OSS_BUCKET=lantern-edge-sync

PORT=8787
```

> Without `QWEN_API_KEY` the cloud brain reports *unavailable* and the agent routes everything to the edge. Without OSS creds, sync falls back to local disk. **Both are intentional.**

### 3 · Run

```bash
npm run dev
```

This starts **both** the Vite dev server (`http://localhost:5173`) and the Express API (`:8787`) together. Vite proxies `/api` → `:8787` so API keys never reach the browser.

Open **http://localhost:5173**, pick an on-device Qwen model, click **Load**, then flip the **Online ⇄ Offline** toggle to watch routing change.

### 4 · Build & test

```bash
npm run build   # tsc --noEmit  +  vite build
npm run test    # vitest — 35 tests across 4 suites
```

---

## 📂 Project structure

```
lantern-edge/
├── src/
│   ├── core/            # Framework-agnostic degradation engine
│   │   ├── types.ts         # Shared types (brains, assessment, route, prefs)
│   │   ├── classifier.ts    # Model-free task assessment
│   │   ├── policy.ts        # decideRoute() + DeferredQueue — the heart
│   │   ├── agent.ts         # Brain-agnostic ReAct loop
│   │   ├── tools.ts         # Offline tools (time, calc, notes)
│   │   └── calc.ts          # Safe recursive-descent evaluator
│   └── web/             # React + Vite dashboard
│       ├── App.tsx          # Wires both brains + renders the live dashboard
│       ├── webllm-engine.ts # On-device Qwen via WebGPU
│       ├── cloud-client.ts  # Qwen Cloud SSE client
│       ├── store-client.ts  # /api/sync client
│       └── styles.css       # Light theme (Stripe/Linear/Vercel aesthetic)
├── server/              # Express cloud bridge
│   ├── index.ts             # /api/health · /api/chat · /api/sync
│   ├── qwen.ts              # Qwen Cloud (DashScope) streaming
│   └── sync.ts              # Alibaba OSS sync + local-disk fallback
├── test/                # Vitest suites (classifier, policy, agent, calc)
├── docs/
│   └── architecture.svg     # Vector architecture diagram
└── .env.example
```

---

## 🧪 Tests

The routing brain is exhaustively unit-tested as **pure functions** — no browser, no network, no mocks of intelligence:

```
 ✓ test/classifier.test.ts   (8 tests)
 ✓ test/policy.test.ts       (12 tests)
 ✓ test/agent.test.ts        (10 tests)
 ✓ test/calc.test.ts         (5 tests)
 Test Files  4 passed (4)
      Tests  35 passed (35)
```

Covered behaviours include: edge-first routing, cloud escalation, **offline best-effort + defer**, privacy forcing local, capability scoring, context-overflow penalties, and the safe evaluator.

---

## 📜 License

[MIT](LICENSE) © Lantern Team
