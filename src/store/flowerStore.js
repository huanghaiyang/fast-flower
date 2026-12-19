/**
 * 全局状态 (Vue reactive)
 * ------------------------------------------------------------
 * 面板只改 state.params, 由这里统一防抖触发重建 —— 这样"拖动滑杆"不会每一帧都重建几何。
 * state.rebuildVersion / frameVersion 是给 Viewport 的命令通道:
 *   rebuildVersion++  -> 销毁旧几何 + 重新生成
 *   frameVersion++    -> 只移动相机
 * state.frameMode 决定重建后是否自动取景: none | all | head
 */
import { reactive } from 'vue'
import { createParams, applyPresetToParams, cloneParams, PRESETS, getPreset } from '../core/params.js'
import { Rng } from '../core/rng.js'
import { hslToHex } from '../core/color.js'

const SAVE_KEY = 'fastflower.params.v1'

function loadSaved() {
  try {
    const raw = localStorage.getItem(SAVE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || !parsed.flower || !parsed.petal) return null
    return parsed
  } catch {
    return null
  }
}

/**
 * 深合并: 以当前默认参数为底, 把存档盖上去。
 * 存档是"上一次打开时的 schema", 而代码一直在加字段 (flower.bell / anim.shed / corona ...)。
 * 直接拿旧对象当 params 用, 面板一读 anim.shed.enabled 就会炸 (undefined.enabled),
 * 整个应用白屏 + Vite 报错浮层 —— 这就是"进不去"的根因。
 * 数组按值整体替换, 不做逐项合并。
 */
function deepMerge(base, patch) {
  if (Array.isArray(base)) return Array.isArray(patch) ? patch.slice() : base
  if (!base || typeof base !== 'object') {
    return patch === undefined ? base : patch
  }
  if (!patch || typeof patch !== 'object') return base
  const out = { ...base }
  for (const k of Object.keys(patch)) {
    out[k] = k in base ? deepMerge(base[k], patch[k]) : patch[k]
  }
  return out
}

const fresh = typeof location !== 'undefined' && new URLSearchParams(location.search).has('fresh')
// ?preset=lily 直接以某个预设启动 (调试与分享用)
const forcedPreset = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('preset') : null
const savedParams = fresh ? null : loadSaved()
const initial = forcedPreset
  ? createParams(forcedPreset)
  : (savedParams ? deepMerge(createParams(savedParams.preset || 'rose'), savedParams) : createParams('rose'))
// 调试入口: ?veins=0 关掉脉纹, 用来区分"脉纹图案"和"几何/光照问题"
if (typeof location !== 'undefined') {
  const q = new URLSearchParams(location.search)
  if (q.has('veins')) initial.material.veinStrength = Math.max(0, Number(q.get('veins')) || 0)
  // 通用调试覆盖: ?set=flower.layers:1,petal.ruffle:0
  if (q.has('set')) {
    for (const pair of q.get('set').split(',')) {
      const [path, raw] = pair.split(':')
      if (!path || raw === undefined) continue
      const keys = path.split('.')
      let node = initial
      for (let i = 0; i < keys.length - 1 && node; i++) node = node[keys[i]]
      if (!node) continue
      const key = keys[keys.length - 1]
      const num = Number(raw)
      node[key] = raw === 'true' ? true : raw === 'false' ? false : Number.isFinite(num) && raw !== '' ? num : raw
    }
  }
}

export const state = reactive({
  params: initial,
  presetId: initial.preset || 'rose',
  stats: { petals: 0, verts: 0, tris: 0, meshes: 0, buildMs: 0, height: 0, width: 0 },
  fps: 0,
  calls: 0,
  ready: false,
  busy: false,
  error: '',
  rebuildVersion: 0,
  frameVersion: 0,
  frameMode: 'none',
  lastAction: '就绪',
})

/** Viewport 注入的 three 侧 API */
export const sceneApi = {
  rebuild: null,
  frame: null,
  exportGLB: null,
  screenshot: null,
  setWireframe: null,
  setAA: null,
  applyLive: null,
}

let rebuildTimer = 0
let saveTimer = 0

function saveSoon() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(state.params))
    } catch { /* 隐私模式忽略 */ }
  }, 400)
}

/**
 * 请求重建 (防抖 + 冷却节流)。
 * 只防抖是不够的: 标准档重建一次 300~600ms, 拖滑杆时 80ms 就发一次,
 * 队列还没消化完又来一个, 界面会一路卡死。所以再加一层"最小间隔"——
 * 上一次真的构建完之前, 新的请求只保留最后一次 (合并), 等冷却结束再发。
 * @param {'none'|'all'|'head'} frameMode 重建完成后是否取景
 * @param {number} delay 防抖毫秒
 */
export const THROTTLE = { minGap: 130, lastBuildAt: 0, pending: 0 }

/** Viewport 每次构建结束调一次, 用来算冷却 */
export function markBuildDone() {
  THROTTLE.lastBuildAt = performance.now()
}

export function requestRebuild(frameMode = 'none', delay = 70) {
  if (frameMode !== 'none') state.frameMode = frameMode
  clearTimeout(rebuildTimer)
  // 距离上次构建结束还差多少才能再建
  const since = performance.now() - THROTTLE.lastBuildAt
  const wait = Math.max(delay, THROTTLE.minGap - since)
  rebuildTimer = setTimeout(() => {
    state.rebuildVersion++
    saveSoon()
  }, wait)
}

export function rebuildNow(frameMode = 'none') {
  clearTimeout(rebuildTimer)
  if (frameMode !== 'none') state.frameMode = frameMode
  state.rebuildVersion++
  saveSoon()
}

export function frame(mode = 'all') {
  state.frameMode = mode
  state.frameVersion++
}

/* ----------------------------- 预设 ----------------------------- */
export function applyPreset(id) {
  const preset = getPreset(id)
  applyPresetToParams(state.params, id)
  state.presetId = preset.id
  state.lastAction = `花型: ${preset.name}`
  rebuildNow('all')
}

export function setSeed(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return
  state.params.seed = Math.max(1, Math.floor(n))
  state.lastAction = `种子 ${state.params.seed}`
  requestRebuild('none', 30)
}

export function randomSeed() {
  state.params.seed = Math.floor(Math.random() * 99999999) + 1
  state.lastAction = `随机种子 ${state.params.seed}`
  requestRebuild('none', 20)
}

/**
 * "随机花": 在**当前花型**的骨架上随机形变 + 随机配色。
 * 不是完全乱来 —— 层数/张角/杯状/褶皱都限制在合理区间, 保证出来仍然像一朵花。
 */
export function randomFlower() {
  const rng = new Rng(Math.floor(Math.random() * 1e9), 'random-flower')
  const p = state.params
  const f = p.flower
  const pt = p.petal
  const m = p.material

  f.open = rng.float(0.55, 0.98)
  f.layers = rng.int(4, 8)
  f.petalsPerLayer = rng.int(5, 12)
  f.layerGrowth = rng.float(0.04, 0.22)
  f.headRadius = rng.float(0.08, 0.15)
  f.headHeight = rng.float(0.16, 0.3)
  f.pitchInner = rng.float(7, 26)
  f.pitchOuter = rng.float(68, 95)
  f.scaleInner = rng.float(0.42, 0.7)
  f.scaleOuter = rng.float(0.98, 1.08)
  f.sizeVar = rng.float(0.03, 0.1)
  f.pitchJitter = rng.float(2, 7)
  f.rollJitter = rng.float(0.05, 0.2)

  pt.length = rng.float(0.62, 1.16)
  pt.width = rng.float(0.34, 0.95)
  pt.baseWidth = rng.float(0.08, 0.3)
  pt.widestAt = rng.float(0.34, 0.55)
  pt.tipShape = rng.pick(['round', 'round', 'point', 'notch', 'spatula'])
  pt.tipWidth = pt.tipShape === 'notch' ? rng.float(0.3, 0.46) : pt.tipShape === 'point' ? rng.float(0.03, 0.12) : rng.float(0.16, 0.34)
  pt.notch = pt.tipShape === 'notch' ? rng.float(0.2, 0.4) : 0
  pt.cup = rng.float(0.12, 0.62)
  pt.arch = rng.float(-0.04, 0.26)
  pt.droop = rng.float(0, 0.15)
  pt.reflex = rng.float(-0.06, 0.5)
  pt.twist = rng.float(0.04, 0.3)
  pt.ruffle = rng.float(0.015, 0.2)
  pt.ruffleFreq = rng.float(2, 4.6)
  pt.asym = rng.float(0.02, 0.12)
  pt.plump = rng.float(0.05, 0.2)
  pt.keel = rng.float(0.06, 0.26)

  const hue = rng.next()
  const sat = rng.float(0.45, 0.8)
  m.baseColor = hslToHex(hue, sat, rng.float(0.42, 0.6))
  m.tipColor = hslToHex((hue + rng.float(-0.03, 0.05) + 1) % 1, sat * 0.55, rng.float(0.8, 0.93))
  m.throatColor = hslToHex((hue + 0.02) % 1, Math.min(1, sat + 0.15), rng.float(0.28, 0.4))
  m.leafColor = hslToHex(0.3 + rng.float(-0.03, 0.03), 0.4, rng.float(0.24, 0.34))
  m.leafTipColor = hslToHex(0.28 + rng.float(-0.02, 0.03), 0.5, 0.46)
  m.centerColor = hslToHex(rng.float(0.1, 0.16), 0.7, 0.55)
  m.stemColor = hslToHex(0.3, 0.4, 0.3)

  state.presetId = 'custom'
  state.lastAction = '随机花 (形变 + 配色)'
  rebuildNow('all')
}

/** 恢复当前花型预设 (形变/配色都回到预设值) */
export function resetPreset() {
  applyPreset(state.presetId === 'custom' ? 'rose' : state.presetId)
}

export function setWireframe(mode) {
  state.params.quality.wireframe = mode
  if (sceneApi.setWireframe) sceneApi.setWireframe(mode)
}

export function updateStats(payload) {
  if (payload.stats) Object.assign(state.stats, payload.stats)
  if (typeof payload.fps === 'number') state.fps = payload.fps
  if (typeof payload.calls === 'number') state.calls = payload.calls
}

export function exportJSON() {
  const text = JSON.stringify(state.params, null, 2)
  const blob = new Blob([text], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `fastflower-${state.params.seed}.json`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 3000)
  // 返回文本, 便于控制台/自动化复用
  return text
}

export function importJSON(text) {
  try {
    const p = JSON.parse(text)
    if (!p.flower || !p.petal) throw new Error('缺少 flower/petal 字段')
    // 同 loadSaved: 导入的 JSON 可能是旧版本, 缺的字段用默认值补齐
    state.params = deepMerge(createParams(p.preset || 'rose'), p)
    state.presetId = p.preset || 'custom'
    rebuildNow('all')
    return true
  } catch (e) {
    state.error = `导入失败: ${e.message}`
    return false
  }
}

export const presetList = PRESETS
export { createParams, cloneParams }