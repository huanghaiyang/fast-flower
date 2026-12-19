// 体检: 列出渲染器里所有已编译 program 的运行状态与日志 (定位 "program not valid")
// 用法: node scripts/prog-probe.mjs "<url>" [waitMs] [port]
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const [, , url, waitMsArg = '9000', portArg = '9236'] = process.argv
const waitMs = Number(waitMsArg)
const port = Number(portArg)
const W = 900
const H = 900

const chrome = [
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find((p) => fs.existsSync(p))
const profile = path.join('D:/sgames/_chromeprofile-cdpshot', `prog${process.pid}`)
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
    setTimeout(() => { if (pending.has(msgId)) { pending.delete(msgId); reject(new Error(`${method} 超时`)) } }, 120000)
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
  await sleep(waitMs)

  const expr = `(() => {
    const s = window.__ff.sceneApi.scene;
    const list = (s.renderer.info.programs || []).map((p) => {
      const d = p.diagnostics || {};
      return {
        name: p.name,
        runnable: d.runnable,
        progLog: (d.programLog || '').slice(0, 400).replace(/\\s+/g, ' '),
        vsLog: (d.vertexShader && d.vertexShader.log || '').slice(0, 200).replace(/\\s+/g, ' '),
        fsLog: (d.fragmentShader && d.fragmentShader.log || '').slice(0, 200).replace(/\\s+/g, ' '),
      };
    });
    return JSON.stringify(list);
  })()`
  const r = await send(ws, 'Runtime.evaluate', { expression: expr, returnByValue: true }, sessionId)
  if (r.exceptionDetails) console.error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
  const arr = JSON.parse(r.result.value || '[]')
  for (const p of arr) console.log(JSON.stringify(p))
} catch (e) {
  console.error('probe 失败:', e.message)
  process.exitCode = 1
} finally {
  ws.close()
  child.kill()
}