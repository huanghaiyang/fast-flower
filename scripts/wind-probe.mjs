/**
 * 风场求解器体检: 不依赖 three / 浏览器, 直接在 node 里跑。
 * 用法: node scripts/wind-probe.mjs
 * 检查三件事: 稳态弯曲是否落在预期量级 / 是否有过冲余震 / 风停之后是否收敛而不是发散。
 */
import { WindSolver } from '../src/core/windSolver.js'

const DT = 1 / 60
const wind = { strength: 0.6, gust: 0.85, soft: 1, jelly: 0.7, cloth: 1, stiffness: 1, damping: 0.35, inertia: 1, dirXv: 0.57, dirZv: 0.82 }

const s = new WindSolver(1.7)
let peak = 0
let peakJelly = 0
const log = []

// 0~8s: 持续风
for (let i = 0; i < 8 * 60; i++) {
  s.step(DT, wind)
  const m = Math.hypot(s.bendX, s.bendZ)
  peak = Math.max(peak, m)
  peakJelly = Math.max(peakJelly, Math.abs(s.jelly))
  if (i % 60 === 0) log.push(`t=${(i / 60).toFixed(0)}s bend=${m.toFixed(4)} jelly=${s.jelly.toFixed(3)} speed=${s.speed.toFixed(3)}`)
}

// 8~14s: 风停 (strength=0), 看是否过冲后收敛
const before = Math.hypot(s.bendX, s.bendZ)
s.step(DT, { ...wind, strength: 0 })
let rebound = 0
let crossed = false
let signFlips = 0
let prev = s.bendX
for (let i = 0; i < 6 * 60; i++) {
  s.step(DT, { ...wind, strength: 0 })
  const b = Math.hypot(s.bendX, s.bendZ)
  // 过零之后那一侧的最大位移才是真正的"回弹余震"
  if (Math.sign(s.bendX) !== Math.sign(prev) && Math.abs(s.bendX) > 1e-4) { signFlips++; crossed = true }
  if (crossed) rebound = Math.max(rebound, b)
  prev = s.bendX
  if (i % 60 === 0) log.push(`stop+${(i / 60).toFixed(0)}s bend=${b.toFixed(4)} jelly=${s.jelly.toFixed(3)} cloth=${s.cloth.toFixed(2)}`)
}

console.log(log.join('\n'))
console.log('---')
console.log(`峰值弯曲 ${peak.toFixed(4)}  峰值果冻 ${peakJelly.toFixed(3)}`)
console.log(`风停前弯曲 ${before.toFixed(4)}  反向回弹 ${rebound.toFixed(4)} (${(rebound / Math.max(before, 1e-6) * 100).toFixed(0)}%)  过零 ${signFlips} 次`)
console.log(`最终 bend=${Math.hypot(s.bendX, s.bendZ).toFixed(5)} jelly=${s.jelly.toFixed(5)} (应收敛到 0)`)
const ok = Number.isFinite(s.bendX) && Math.hypot(s.bendX, s.bendZ) < 0.002 && rebound < before * 0.6
console.log(ok ? '求解器稳定 ✓' : '求解器异常 ✗')
process.exit(ok ? 0 : 1)
