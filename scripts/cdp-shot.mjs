// 用 CDP 抓图: headless Chrome 的 --virtual-time-budget 会在"虚拟时间"走完后立刻截图,
// 而软件光栅化下标准/高画质档一帧要几十秒 —— 截到的是还没画完的黑画布。
// 这里改成"真实等待 waitMs 之后再截图", 顺带把页面 console / 异常打出来。
//
// 用法: node scripts/cdp-shot.mjs <url> <out.png> [waitMs] [width] [height] [port]
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const [, , url, out, waitMsArg = '30000', wArg = '1040', hArg = '820', portArg = '9333', evalArg = '', evalWaitArg = '1500'] = process.argv
const evalWait = Number(evalWaitArg)
const waitMs = Number(waitMsArg)
const W = Number(wArg)
const H = Number(hArg)
const port = Number(portArg)

const chromePaths = [
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
]
const chrome = chromePaths.find((p) => fs.existsSync(p))
if (!chrome) {
  console.error('找不到 chrome.exe')
  process.exit(1)
}

// profile 放在项目外的临时目录: 放在项目里会被 vite 的文件监听抓到, 触发 HMR 重载
const profile = path.join('D:/sgames/_chromeprofile-cdpshot', String(process.pid))
const child = spawn(chrome, [
  '--headless=new',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--disable-dev-shm-usage',
  '--hide-scrollbars',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  `--user-data-dir=${profile}`,
  `--window-size=${W},${H}`,
  `--remote-debugging-port=${port}`,
  'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function getWsEndpoint() {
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

const logs = []
let id = 0
const pending = new Map()

function send(ws, method, params = {}, sessionId) {
  const msgId = ++id
  const payload = { id: msgId, method, params }
  if (sessionId) payload.sessionId = sessionId
  ws.send(JSON.stringify(payload))
  return new Promise((resolve, reject) => {
    pending.set(msgId, { resolve, reject })
    setTimeout(() => {
      if (pending.has(msgId)) {
        pending.delete(msgId)
        reject(new Error(`${method} 超时`))
      }
    }, Math.max(60000, waitMs + 60000))
  })
}

const wsUrl = await getWsEndpoint()
const ws = new WebSocket(wsUrl)
await new Promise((res, rej) => {
  ws.onopen = res
  ws.onerror = rej
})

ws.onmessage = (ev) => {
  const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString())
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    if (msg.error) reject(new Error(msg.error.message))
    else resolve(msg.result)
    return
  }
  if (msg.method === 'Runtime.consoleAPICalled') {
    const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ')
    logs.push(`[${msg.params.type}] ${text}`)
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails
    logs.push(`[exception] ${d.exception?.description || d.text}`)
  }
  if (msg.method === 'Log.entryAdded') {
    logs.push(`[${msg.params.entry.level}] ${msg.params.entry.text}`)
  }
}

try {
  const { targetInfos } = await send(ws, 'Target.getTargets')
  const page = targetInfos.find((t) => t.type === 'page')
  const { sessionId } = await send(ws, 'Target.attachToTarget', { targetId: page.targetId, flatten: true })

  await send(ws, 'Runtime.enable', {}, sessionId)
  await send(ws, 'Log.enable', {}, sessionId)
  await send(ws, 'Page.enable', {}, sessionId)
  await send(ws, 'Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false }, sessionId)

  await send(ws, 'Page.navigate', { url }, sessionId)
  await sleep(waitMs)

  // 可选的"截图前驱动": 用来把动画时间线推到某一刻 (例如掉瓣掉到一半) 再抓图
  if (evalArg) {
    const r = await send(ws, 'Runtime.evaluate', { expression: evalArg, returnByValue: true, awaitPromise: true }, sessionId)
    if (r.exceptionDetails) console.log('[eval] ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text))
    else if (r.result && r.result.value !== undefined) console.log('[eval] ' + JSON.stringify(r.result.value))
    await sleep(evalWait)
  }

  const shot = await send(ws, 'Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, sessionId)
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'))
  console.log(`saved ${out}`)
} catch (e) {
  console.error('抓图失败:', e.message)
  process.exitCode = 1
} finally {
  const filtered = logs.filter((l) => !/\[vite\]|GL Driver Message|Deprecation/i.test(l))
  if (filtered.length) {
    console.log('--- console ---')
    for (const l of filtered.slice(-12)) console.log(l)
  }
  ws.close()
  child.kill()
}