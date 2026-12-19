/**
 * clip-probe.mjs —— 花瓣互穿(穿模)的硬指标探针
 *
 * 之前用来判断"穿没穿"的东西全是代理网格上的抽象距离, 5×7 的采样点根本量不到
 * 毫米级的层间关系。这里改成直接对**真实三角网格**做三角形-三角形相交测试:
 * 两片花瓣的壳面真的插进对方身体里, 就一定有三角形对相交。这个数字不会说谎。
 *
 * 用法: node scripts/clip-probe.mjs "<url>" [port]
 * 输出: {"meshes":54,"tri":...,"pairs":N,"hits":M,"byPair":[[a,b,hits],...]}
 */
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'

const url = process.argv[2] || 'http://127.0.0.1:5412/?fresh=1&preset=rose'
const port = Number(process.argv[3] || 9310)
const CHROME = 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
const PROFILE = 'D:/sgames/_chromeprofile-clipprobe'

const probe = `(() => {
  const root = window.__ff && window.__ff.sceneApi && window.__ff.sceneApi.scene
  const scene = root && root.scene
  if (!scene) return { err: 'no scene' }
  const head = scene.getObjectByName('FlowerHead')
  if (!head) return { err: 'no head' }
  const THREE = window.__THREE__ || null
  const meshes = []
  head.traverse((o) => {
    if (!o.isMesh || !o.geometry || !o.geometry.getAttribute('position')) return
    if (!/^Petals-L|^Core|^Petal/.test(o.name) && !o.userData.isPetal) return
    meshes.push(o)
  })
  if (!meshes.length) {
    head.traverse((o) => { if (o.isMesh) meshes.push(o) })
  }
  const v3 = (x, y, z) => ({ x, y, z })
  const sub = (a, b) => v3(a.x - b.x, a.y - b.y, a.z - b.z)
  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z
  const cross = (a, b) => v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x)
  // 线段 p->q 与三角形(t0,t1,t2) 相交 (Möller–Trumbore, 双向)
  const segTri = (p, q, t0, t1, t2) => {
    const e1 = sub(t1, t0), e2 = sub(t2, t0), d = sub(q, p)
    const h = cross(d, e2), a = dot(e1, h)
    if (Math.abs(a) < 1e-12) return false
    const f = 1 / a, s = sub(p, t0)
    const u = f * dot(s, h)
    if (u < 0 || u > 1) return false
    const qq = cross(s, e1)
    const v = f * dot(d, qq)
    if (v < 0 || u + v > 1) return false
    const t = f * dot(e2, qq)
    return t > 1e-7 && t < 1 - 1e-7
  }
  const triTri = (A, B) => {
    if (segTri(A[0], A[1], B[0], B[1], B[2])) return true
    if (segTri(A[1], A[2], B[0], B[1], B[2])) return true
    if (segTri(A[2], A[0], B[0], B[1], B[2])) return true
    if (segTri(B[0], B[1], A[0], A[1], A[2])) return true
    if (segTri(B[1], B[2], A[0], A[1], A[2])) return true
    if (segTri(B[2], B[0], A[0], A[1], A[2])) return true
    return false
  }
  // 世界坐标三角形 + 统一哈希网格
  const CELL = 0.03
  const buckets = new Map()
  const key = (x, y, z) => x + ',' + y + ',' + z
  const m4 = scene ? null : null
  const tris = []
  let triCount = 0
  for (let mi = 0; mi < meshes.length; mi++) {
    const mesh = meshes[mi]
    mesh.updateWorldMatrix(true, false)
    const mat = mesh.matrixWorld.elements
    const pos = mesh.geometry.getAttribute('position')
    const idx = mesh.geometry.getIndex()
    const n = idx ? idx.count : pos.count
    const step = Math.max(3, Math.floor(n / 3 / 1400) * 3) // 每片最多 ~1400 个三角
    const P = new Array(pos.count)
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
      P[i] = v3(
        mat[0] * x + mat[4] * y + mat[8] * z + mat[12],
        mat[1] * x + mat[5] * y + mat[9] * z + mat[13],
        mat[2] * x + mat[6] * y + mat[10] * z + mat[14],
      )
    }
    for (let i = 0; i + 2 < n; i += step) {
      const a = idx ? idx.getX(i) : i
      const b = idx ? idx.getX(i + 1) : i + 1
      const c = idx ? idx.getX(i + 2) : i + 2
      const A = [P[a], P[b], P[c]]
      triCount++
      const id = tris.length
      const home = Math.floor((A[0].x+A[1].x+A[2].x)/3/CELL) + ',' + Math.floor((A[0].y+A[1].y+A[2].y)/3/CELL) + ',' + Math.floor((A[0].z+A[1].z+A[2].z)/3/CELL)
      tris.push({ m: mi, t: A, i: [a, b, c], home })
      const cx = Math.floor((A[0].x + A[1].x + A[2].x) / 3 / CELL)
      const cy = Math.floor((A[0].y + A[1].y + A[2].y) / 3 / CELL)
      const cz = Math.floor((A[0].z + A[1].z + A[2].z) / 3 / CELL)
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const k = key(cx + dx, cy + dy, cz + dz)
        let arr = buckets.get(k)
        if (!arr) { arr = []; buckets.set(k, arr) }
        arr.push(id)
      }
    }
  }
  const seen = new Set()
  const ys = []
  const rs = []
  let hits = 0
  const byPair = new Map()
  for (const [bk, arr] of buckets) {
    for (let i = 0; i < arr.length; i++) {
      const ta = tris[arr[i]]
      if (ta.home !== bk) continue
      for (let j = 0; j < arr.length; j++) {
        if (j === i) continue
        const tb = tris[arr[j]]
        if (ta.m === tb.m && (ta.i[0] === tb.i[0] || ta.i[0] === tb.i[1] || ta.i[0] === tb.i[2] || ta.i[1] === tb.i[0] || ta.i[1] === tb.i[1] || ta.i[1] === tb.i[2] || ta.i[2] === tb.i[0] || ta.i[2] === tb.i[1] || ta.i[2] === tb.i[2])) continue
        const pk = ta.m < tb.m ? ta.m + ':' + tb.m : tb.m + ':' + ta.m
        const kk = (arr[i] < arr[j] ? arr[i] + '_' + arr[j] : arr[j] + '_' + arr[i])
        if (seen.has(kk)) continue
        seen.add(kk)
        if (!triTri(ta.t, tb.t)) continue
        hits++
        ys.push((ta.t[0].y + ta.t[1].y + ta.t[2].y) / 3)
        rs.push(Math.hypot((ta.t[0].x + ta.t[1].x + ta.t[2].x) / 3, (ta.t[0].z + ta.t[1].z + ta.t[2].z) / 3))
        byPair.set(pk, (byPair.get(pk) || 0) + 1)
      }
    }
  }
  const top = [...byPair.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
  ys.sort((a, b) => a - b)
  rs.sort((a, b) => a - b)
  const q = (arr, f) => arr.length ? +arr[Math.floor((arr.length - 1) * f)].toFixed(3) : null
  return { meshes: meshes.length, tri: triCount, pairs: byPair.size, hits, top, y: [q(ys, 0.1), q(ys, 0.5), q(ys, 0.9)], r: [q(rs, 0.1), q(rs, 0.5), q(rs, 0.9)] }
})()`

const child = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${PROFILE}`,
  '--window-size=1000,900',
  url,
], { stdio: 'ignore', detached: false })

async function cdpTargets() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`)
      const list = await r.json()
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (page) return page
    } catch {}
    await sleep(500)
  }
  return null
}

const page = await cdpTargets()
if (!page) { console.log(JSON.stringify({ err: 'no cdp' })); child.kill(); process.exit(1) }

const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 0
const pending = new Map()
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data)
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id) }
})
const send = (method, params = {}) => new Promise((res) => {
  const n = ++id
  pending.set(n, res)
  ws.send(JSON.stringify({ id: n, method, params }))
})
if (ws.readyState !== 1) await new Promise((r) => ws.addEventListener('open', r))
await send('Runtime.enable')
for (let w = 0; w < 90; w++) { const r = await send('Runtime.evaluate', { expression: '!!(window.__ff && window.__ff.sceneApi && window.__ff.sceneApi.scene)', returnByValue: true }); if (r.result && r.result.result && r.result.result.value) break; await sleep(1000) }
const out = await send('Runtime.evaluate', { expression: probe, returnByValue: true, awaitPromise: true })
console.log(JSON.stringify(out.result && out.result.result && out.result.result.value || out))
ws.close()
child.kill()
process.exit(0)










