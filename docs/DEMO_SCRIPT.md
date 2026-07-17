# Lantern Edge — Demo Video Script (~3 min)

## Setup
- Open **https://lantern-edge.onrender.com/** in Chrome/Edge (full screen, 1080p)
- Start with **light mode**, then toggle to dark mode at the end for visual flair
- Sidebar: "Brains" panel visible (shows cloud model selected: qwen-plus)
- Screen recorder: OBS, Loom, or Xbox Game Bar (Win+G)

---

## Scene 1 — Intro (0:00–0:15)
**Show:** The landing page — empty chat with the example prompts.

**Say:**
> "This is Lantern Edge — an offline-first AI agent built on Qwen Cloud. 
> It runs a model-free classification engine that routes every task to the 
> cheapest brain that can handle it — on-device tools, Qwen models on WebGPU, 
> or Qwen Cloud. When the internet drops, it doesn't crash — it degrades 
> gracefully. Let me show you."

---

## Scene 2 — Online Mode: Qwen Cloud (0:15–0:50)
**Action:** Click example prompt **"Summarize the key points of offline-first software design"**

**Show:** The message appears with a `☁️ cloud` badge. Qwen Cloud streams back a 
real response in real-time (~4 tokens/sec). The route strip shows:
> brain: cloud · tier: plus · score: 78%

**Say:**
> "Online, complex tasks get routed to Qwen Cloud. The classifier analyzes 
> complexity, reasoning depth, and capability requirements — no model needed 
> for the decision. The response streams in from DashScope."

---

## Scene 3 — Toggle Offline (0:50–1:00)
**Action:** Click **"○ Offline"** in the connection toggle (top bar).

**Show:** The button changes to `● Offline` with a red dot. The sidebar shows 
"offline" status.

**Say:**
> "Now I'm going offline. Watch what happens."

---

## Scene 4 — Tool Routing: Time + Calculator (1:00–1:30)
**Action:** Click **"What time is it right now?"** → then click **"Calculate 1284 * 37 + 99"**

**Show:** Both messages get `⚡ local` badges. The time tool responds instantly 
with the current time. The calculator computes 1284 * 37 + 99 = 47607 — no 
model, no network, pure local tools.

**Say:**
> "Simple tasks route to local tools — the time tool and the safe calculator. 
> These work with zero network, zero model. The classifier knows these are 
> low-complexity tasks that local tools can handle perfectly."

---

## Scene 5 — Deferred Queue: Complex Task Offline (1:30–2:00)
**Action:** Type in the box: **"Explain quantum computing to a 10-year-old"** 
→ click Send.

**Show:** Message appears with a `⏳ deferred` tag. The agent queues it for 
later refinement instead of failing or returning garbage.

**Say:**
> "A complex task that needs a real model? Instead of failing, Lantern 
> defers it. It's stored locally and queued for refinement when I reconnect. 
> The agent never breaks — it just waits."

---

## Scene 6 — Reconnect + Deferred Queue Drains (2:00–2:30)
**Action:** Click **"● Online"** to reconnect.

**Show:** The deferred queue automatically drains — the "Explain quantum 
computing" task gets refined by Qwen Cloud. A new response appears with a 
`☁️ refined` badge showing the cloud-quality answer.

**Say:**
> "Back online — and the deferred queue drains automatically. The task is 
> refined by Qwen Cloud and the response updates in place. Seamless 
> degradation and recovery."

---

## Scene 7 — Architecture + Dark Mode (2:30–2:50)
**Action:** 
1. Open a new tab → navigate to **https://lantern-edge.onrender.com/architecture.html**
2. Show the architecture diagram (4 routing paths, edge → server → cloud/OSS)
3. Go back to main tab → click 🌗 dark mode toggle

**Show:** The polished architecture diagram + the beautiful dark theme.

**Say:**
> "The architecture: four routing paths from edge to cloud, with Alibaba 
> Cloud OSS for state sync. Edge devices stay productive no matter the 
> network condition."

---

## Scene 8 — Close (2:50–3:00)
**Action:** Show the GitHub link at the bottom, 35 tests passing.

**Say:**
> "Lantern Edge — built for the Qwen Cloud Global AI Hackathon, 
> EdgeAgent track. 35 tests passing. MIT licensed. 
> The edge never goes dark."

---

## Recording Tips
- **Resolution:** 1920×1080, browser at 100% zoom
- **Keep sidebar visible** — shows route decisions + brain badges
- **Pause 1-2 seconds** between scenes for transitions
- **Don't rush** the streaming response — let it play out naturally
- **Dark mode toggle at the end** = visual wow moment
