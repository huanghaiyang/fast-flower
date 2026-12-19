/**
 * 节流体检: 用 CDP 在页面里连续改参数 (模拟拖滑杆), 统计真正发生了多少次重建。
 * 目的: 证明"拖动 40 次参数"不会触发 40 次几何重建, 而是被合并成少数几次。
 *
 *   node scripts/throttle-probe.mjs [port]
 */
const PORT = process.argv[2] || 9444
const URL = process.argv[3] || 'http://127.0.0.1:5412/?fresh=1&set=quality.level:draft'

async function getWs() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/list`)
  const list = await res.json()
  const page = list.find((t) => t.type === 'page')
  if (!page) throw new Error('没有可用的 page target')
  return page.webSocketDebuggerUrl
}

function send(ws, method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = Math.floor(Math.random() * 1e9)
    const onMsg = (ev) => {
      let msg
      try { msg = JSON.parse(ev.data) } catch { return }
      if (msg.id !== id) return
      ws.removeEventListener('message', onMsg)
      if (msg.error) reject(new Error(msg.error.message))
      else resolve(msg.result)
    }
    ws.addEventListener('message', onMsg)
    ws.send(JSON.stringify({ id, method, params }))
  })
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

const wsUrl = await getWs()
const ws = new WebSocket(wsUrl)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))

await send(ws, 'Page.enable')
await send(ws, 'Runtime.enable')
await send(ws, 'Page.navigate', { url: URL })
await wait(9000)

// 连续改 40 次参数, 每次间隔 25ms (= 一根滑杆被快速拖动 1 秒的节奏)
const script = `(() => {
  const ff = window.__ff
  if (!ff) return { error: 'window.__ff 未挂载' }
  const before = ff.state.rebuildVersion
  const t0 = performance.now()
  let i = 0
  return new Promise((resolve) => {
    const tick = setInterval(() => {
      ff.state.params.petal.ruffle = 0.02 + (i % 20) * 0.006
      ff.requestRebuild('none', 80)
      i++
      if (i >= 40) {
        clearInterval(tick)
        // 再等 1.2s, 让最后一次防抖真正落地
        setTimeout(() => resolve({
          edits: i,
          rebuilds: ff.state.rebuildVersion - before,
          ms: Math.round(performance.now() - t0),
          minGap: ff.THROTTLE.minGap,
        }), 1200)
      }
    }, 25)
  })
})()`

const res = await send(ws, 'Runtime.evaluate', { expression: script, awaitPromise: true, returnByValue: true })
const v = res.result?.value
if (!v || v.error) {
  console.log('FAIL', v?.error || res.exceptionDetails?.text || 'unknown')
  process.exit(1)
}
console.log(`参数改动 ${v.edits} 次 → 实际重建 ${v.rebuilds} 次 (用时 ${v.ms}ms, 冷却 ${v.minGap}ms)`)
console.log(v.rebuilds <= 6 ? '节流生效 ✓' : '节流不足 ✗')
ws.close()