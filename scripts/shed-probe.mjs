// 逐片掉瓣时间线体检: 手动推进 _updateAnim, 打印 cut/在空中的瓣数/花头可见性
// 用法: node scripts/shed-probe.mjs "<url>" [dz] [steps] [w] [h] [port]
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const [, , url, dzArg = '0.1', stepsArg = '40', wArg = '900', hArg = '900', portArg = '9225'] = process.argv
const dz = Number(dzArg)
const steps = Number(stepsArg)
const W = Number(wArg)
const H = Number(hArg)
const port = Number(portArg)

const chrome = [
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find((p) => fs.existsSync(p))
const profile = path.join('D:/sgames/_chromeprofile-cdpshot', `shed${process.pid}`)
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
  await sleep(9000)

  const expr = `(() => {
    const ff = window.__ff;
    const s = ff && ff.sceneApi && ff.sceneApi.scene;
    if (!s) return JSON.stringify({
      err: 'no scene',
      hasFF: !!ff,
      apiKeys: ff && ff.sceneApi ? Object.keys(ff.sceneApi) : null,
      keys: ff ? Object.keys(ff).slice(0, 12) : null,
    });
    const AIR = () => (s.petalFall ? (s.petalFall.mesh ? s.petalFall.mesh.count : (typeof s.petalFall.count === 'function' ? s.petalFall.count() : s.petalFall.count)) : -1);
    const p = ff.state.params;
    p.anim.shed.enabled = true;
    p.anim.shed.delay = 0;
    p.anim.shed.gap = 0.05;
    p.anim.shed.life = 9;
    const rows = [];
    for (let i = 0; i < ${steps}; i++) {
      s._updateAnim(${dz}, 0.5, 0);
      if (i % 4 === 0) rows.push({
        t: +((i + 1) * ${dz}).toFixed(2),
        cut: s.shedCut,
        total: s.shedTotal,
        air: s.petalFall ? AIR() : -1,
        headVisible: s.headObj ? s.headObj.visible : null,
      });
    }
    // 掉完之后再推 6 秒, 确认空中花瓣陆续落地消失
    for (let i = 0; i < 60; i++) s._updateAnim(0.1, 0.5, 0);
    const tail = { cut: s.shedCut, total: s.shedTotal, air: AIR(), headVisible: s.headObj.visible };
    // 关掉再开, 复位是否干净
    p.anim.shed.enabled = false;
    s._updateAnim(0.1, 0.5, 0);
    const reset = { cut: s.shedCut, air: AIR(), headVisible: s.headObj.visible };
    return JSON.stringify({ rows, tail, reset });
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

