// 体检: 驱动掉瓣时间线, 打印落瓣实例的位置/缩放, 确认它们真的出现在花头附近
// 用法: node scripts/shed-pos.mjs "<url>" [steps] [port]
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const [, , url, stepsArg = '12', portArg = '9240'] = process.argv
const steps = Number(stepsArg)
const port = Number(portArg)
const W = 900
const H = 900

const chrome = [
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find((p) => fs.existsSync(p))
const profile = path.join('D:/sgames/_chromeprofile-cdpshot', `sp${process.pid}`)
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
    const s = ff.sceneApi.scene;
    const pal = s.petalFall;
    const p = ff.state.params;
    p.anim.shed.enabled = true;
    p.anim.shed.delay = 0;
    p.anim.shed.gap = 0.15;
    p.anim.shed.life = 20;
    for (let i = 0; i < ${steps}; i++) s._updateAnim(0.1, 0.4, 0);
    const mesh = pal.mesh;
    const m = new (s.camera.matrix.constructor)();
    const rows = [];
    for (let i = 0; i < Math.min(mesh.count, 6); i++) {
      mesh.getMatrixAt(i, m);
      const e = m.elements;
      const sx = Math.hypot(e[0], e[1], e[2]);
      const sy = Math.hypot(e[4], e[5], e[6]);
      const sz = Math.hypot(e[8], e[9], e[10]);
      rows.push({
        id: i,
        pos: [+e[12].toFixed(3), +e[13].toFixed(3), +e[14].toFixed(3)],
        scl: [+sx.toFixed(3), +sy.toFixed(3), +sz.toFixed(3)],
      });
    }
    const hp = s.headObj.getWorldPosition(new (s.camera.position.constructor)());
    return JSON.stringify({
      cut: s.shedCut, total: s.shedTotal, count: mesh.count, visible: mesh.visible,
      headWorld: [+hp.x.toFixed(3), +hp.y.toFixed(3), +hp.z.toFixed(3)],
      rows,
    });
  })()`
  const r = await send(ws, 'Runtime.evaluate', { expression: expr, returnByValue: true }, sessionId)
  if (r.exceptionDetails) console.error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
  console.log(r.result.value)
} catch (e) {
  console.error('probe 失败:', e.message)
  process.exitCode = 1
} finally {
  ws.close()
  child.kill()
}