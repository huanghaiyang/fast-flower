// 花瓣互穿体检: 直接调解算器的 measure(), 对比"关掉解算"与"开着解算"的最大侵入深度。
// 用法: node scripts/contact-probe.mjs "<url>" [preset] [port]
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const [, , url, portArg = '9251'] = process.argv
const port = Number(portArg)
const W = 900
const H = 900

const chrome = [
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find((p) => fs.existsSync(p))
const profile = path.join('D:/sgames/_chromeprofile-cdpshot', `contact${process.pid}`)
const child = spawn(chrome, [
  '--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--disable-dev-shm-usage', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', `--user-data-dir=${profile}`, `--window-size=${W},${H}`,
  `--remote-debugging-port=${port}`, 'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function wsEndpoint() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`)
      if (r.ok) {
        const j = await r.json()
        if (j.webSocketDebuggerUrl) return j.webSocketDebuggerUrl
      }
    } catch {}
    await sleep(200)
  }
  throw new Error('DevTools 端口没起来')
}

let id = 0
const pending = new Map()
function send(ws, method, params = {}, sessionId) {
  const msgId = ++id
  const payload = { id: msgId, method, params }
  if (sessionId) payload.sessionId = sessionId
  ws.send(JSON.stringify(payload))
  return new Promise((resolve, reject) => {
    pending.set(msgId, { resolve, reject })
    setTimeout(() => { if (pending.has(msgId)) { pending.delete(msgId); reject(new Error(`${method} 超时`)) } }, 180000)
  })
}

const ws = new WebSocket(await wsEndpoint())
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
ws.onmessage = (ev) => {
  const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString())
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    if (msg.error) reject(new Error(msg.error.message))
    else resolve(msg.result)
  }
}

try {
  const { targetInfos } = await send(ws, 'Target.getTargets')
  const page = targetInfos.find((t) => t.type === 'page')
  const { sessionId } = await send(ws, 'Target.attachToTarget', { targetId: page.targetId, flatten: true })
  await send(ws, 'Runtime.enable', {}, sessionId)
  await send(ws, 'Page.enable', {}, sessionId)
  await send(ws, 'Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false }, sessionId)
  await send(ws, 'Page.navigate', { url }, sessionId)
  await sleep(12000)

  const expr = `(() => {
    const s = window.__ff && window.__ff.sceneApi && window.__ff.sceneApi.scene;
    if (!s) return JSON.stringify({ err: 'no scene' });
    const c = s.contacts;
    if (!c) return JSON.stringify({ err: 'no contacts' });
    const p = window.__ff.state.params.petal.collision;
    const out = { preset: window.__ff.state.params.preset, petals: c.rows - 1, grid: c.grid };
    // 1) 关掉解算 → 纯几何姿态的侵入量 (这就是修之前屏幕上的穿模)
    p.enabled = false; c.setEnabled(false); c.reset(); c.setEnabled(true);
    out.off = [0, 20, 45, 70, 90].map((deg) => {
      const amt = deg * Math.PI / 180;
      const m = c.measure({ openAmt: amt });
      return { deg, worstMM: +m.worst.toFixed(2), dispMM: m.disp, at: m.at, byV: m.byV };
    });
    // 2) 打开解算, 每个姿态收敛 40 帧 → 再看侵入量
    p.enabled = true; c.setEnabled(true);
    out.on = [0, 20, 45, 70, 90].map((deg) => {
      const amt = deg * Math.PI / 180;
      for (let i = 0; i < 40; i++) c.solve(1 / 30, { openAmt: amt, strength: p.strength, maxPush: p.maxPush, smooth: p.smooth, rate: p.rate });
      const m = c.measure({ openAmt: amt });
      return { deg, worstMM: +m.worst.toFixed(2), dispMM: m.disp, at: m.at, byV: m.byV };
    });
    out.solveMs = +c.stats.ms.toFixed(2);
    out.perFrame = +c.stats.ms.toFixed(2);
    return JSON.stringify(out);
  })()`
  const r = await send(ws, 'Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId)
  if (r.exceptionDetails) console.error(JSON.stringify(r.exceptionDetails))
  console.log(r.result.value)
} catch (e) {
  console.error('probe 失败:', e.message)
  process.exitCode = 1
} finally {
  ws.close()
  child.kill()
}

