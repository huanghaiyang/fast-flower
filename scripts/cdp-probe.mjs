// 诊断: 打开页面, 等一会儿, 在页面里求值, 打印视口/画布尺寸与渲染状态。
// 用法: node scripts/cdp-probe.mjs "<url>" [waitMs] [w] [h] [port]
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const [, , url, waitMsArg = '9000', wArg = '760', hArg = '700', portArg = '9223'] = process.argv
const waitMs = Number(waitMsArg)
const W = Number(wArg)
const H = Number(hArg)
const port = Number(portArg)

const chrome = [
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find((p) => fs.existsSync(p))
const profile = path.join('D:/sgames/_chromeprofile-cdpshot', `probe${process.pid}`)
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
    setTimeout(() => { if (pending.has(msgId)) { pending.delete(msgId); reject(new Error(`${method} 超时`)) } }, 60000)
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
    const wrap = document.querySelector('.viewport-wrap');
    const cv = document.querySelector('.viewport-wrap canvas');
    const ff = window.__ff || null;
    return JSON.stringify({
      title: document.title,
      win: [innerWidth, innerHeight, devicePixelRatio],
      wrap: wrap ? [wrap.clientWidth, wrap.clientHeight, getComputedStyle(wrap).display] : null,
      canvas: cv ? [cv.width, cv.height, cv.clientWidth, cv.clientHeight, getComputedStyle(cv).display] : null,
      hasFF: !!ff,
      stats: ff && ff.sceneApi && ff.sceneApi.lastStats ? ff.sceneApi.lastStats : null,
      err: ff && ff.lastError ? String(ff.lastError) : null,
    });
  })()`
  const r = await send(ws, 'Runtime.evaluate', { expression: expr, returnByValue: true }, sessionId)
  console.log(r.result.value)
} catch (e) {
  console.error('probe 失败:', e.message)
  process.exitCode = 1
} finally {
  ws.close()
  child.kill()
}