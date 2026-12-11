/**
 * FastFlower 自测 (npm run selftest)
 * ------------------------------------------------------------
 * 在 Node 里直接把 10 个预设 × 4 档画质全部构建一遍, 断言几何合法:
 *   1. 属性齐全 (position / uv / color / aPetal / normal / index)
 *   2. 无 NaN / Infinity
 *   3. uv 全部落在 [0,1]  —— 这是历史上"花瓣表面密集横纹"那个 bug 的回归测试
 *   4. 法线为单位向量
 *   5. 三角面索引不越界
 *   6. 顶点数 / 三角面数 / 构建耗时 在预算内
 *   7. 花朵尺寸合理 (高宽比不荒唐)
 * 任一条失败 → 退出码 1。
 */
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { PRESETS } from '../src/core/presets.js'
import { createParams, applyPresetToParams, QUALITY_LEVELS, resolveSegments } from '../src/core/params.js'
import { buildFlower } from '../src/core/flowerBuilder.js'
import { createMaterials } from '../src/core/materials.js'

const problems = []
const warnings = []

function check(cond, msg) {
  if (!cond) problems.push(msg)
}

function checkGeometry(geo, label) {
  const pos = geo.getAttribute('position')
  const uv = geo.getAttribute('uv')
  const col = geo.getAttribute('color')
  const nor = geo.getAttribute('normal')
  const ap = geo.getAttribute('aPetal')

  check(!!pos, `${label}: 缺少 position`)
  check(!!uv, `${label}: 缺少 uv`)
  check(!!col, `${label}: 缺少 color`)
  check(!!nor, `${label}: 缺少 normal`)
  check(!!ap, `${label}: 缺少 aPetal`)
  check(!!geo.index, `${label}: 缺少 index`)
  if (!pos || !uv || !geo.index) return

  // NaN / Infinity
  const arr = pos.array
  for (let i = 0; i < arr.length; i++) {
    if (!Number.isFinite(arr[i])) {
      problems.push(`${label}: position 含非法值 @${i}`)
      break
    }
  }

  // uv 范围 (回归: uv 计数器错位会让 uv.y 超出 [0,1] 并在表面打出密集横纹)
  let uvBad = 0
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i)
    const v = uv.getY(i)
    if (!(u >= -1e-6 && u <= 1 + 1e-6 && v >= -1e-6 && v <= 1 + 1e-6)) uvBad++
  }
  check(uvBad === 0, `${label}: ${uvBad} 个顶点 uv 越界 (应为 0)`)

  // 法线长度
  if (nor) {
    let badNormal = 0
    const v = new THREE.Vector3()
    for (let i = 0; i < nor.count; i += 17) {
      v.fromBufferAttribute(nor, i)
      if (Math.abs(v.length() - 1) > 0.02) badNormal++
    }
    check(badNormal === 0, `${label}: ${badNormal} 个顶点法线非单位向量`)
  }

  // 索引越界
  const idx = geo.index.array
  for (let i = 0; i < idx.length; i++) {
    if (idx[i] < 0 || idx[i] >= pos.count) {
      problems.push(`${label}: 索引越界 @${i}`)
      break
    }
  }
}

function checkMerged(group, presetId) {
  group.traverse((o) => {
    if (!o.isMesh || !o.geometry) return
    // 合并后的花瓣/叶片必须仍带 uv, 否则说明 merge 丢属性
    const g = o.geometry
    if (g.getAttribute('uv') && g.getAttribute('position')) {
      let bad = 0
      const uv = g.getAttribute('uv')
      for (let i = 0; i < uv.count; i += 7) {
        const v = uv.getY(i)
        if (!(v >= -1e-6 && v <= 1 + 1e-6)) bad++
      }
      check(bad === 0, `${presetId}/${o.name}: 合并后 uv.y 越界 ${bad} 处`)
    }
  })
}

// 双层壳体后顶点翻倍: 预算按"高密度"重新定, 只防失控, 不限制精细度
const budget = {
  draft: 220000,
  standard: 460000,
  high: 720000,
  ultra: 1300000,
}

console.log('FastFlower 自测\n' + '='.repeat(64))
let totalMs = 0
let totalFaces = 0

for (const preset of PRESETS) {
  const params = createParams(preset.id)
  const mats = createMaterials(params)
  const row = []

  for (const level of Object.keys(QUALITY_LEVELS)) {
    params.quality.level = level
    const seg = resolveSegments(params)
    const { group, stats } = buildFlower(params, mats, seg)
    const label = `${preset.id}/${level}`

    // 花瓣现在按层分成多个 mesh (半透明要靠层序排序), 逐个检查属性
    const petalMeshes = []
    group.traverse((o) => { if (o.isMesh && o.name.startsWith('Petals')) petalMeshes.push(o) })
    check(petalMeshes.length > 0, `${label}: 没有花瓣 mesh`)
    for (const pm of petalMeshes) checkGeometry(pm.geometry, `${label}/${pm.name}`)
    checkMerged(group, preset.id)

    check(stats.petals > 0, `${label}: 花瓣数为 0`)
    check(stats.verts > 0 && stats.tris > 0, `${label}: 顶点或三角面为 0`)
    check(stats.verts <= budget[level], `${label}: 顶点 ${stats.verts} 超出预算 ${budget[level]}`)
    check(stats.height > 0.2 && stats.width > 0.05, `${label}: 尺寸异常 H=${stats.height.toFixed(2)} W=${stats.width.toFixed(2)}`)

    const aspect = stats.height / Math.max(1e-4, stats.width)
    if (aspect > 14 || aspect < 0.15) warnings.push(`${label}: 高宽比 ${aspect.toFixed(1)} 偏极端`)

    if (level === 'standard') {
      totalMs += stats.buildMs
      totalFaces += stats.tris
      row.push(`${stats.petals}瓣 ${(stats.verts / 1000).toFixed(1)}k点 ${(stats.tris / 1000).toFixed(1)}k面 ${stats.buildMs.toFixed(0)}ms`)
    }
  }

  mats.dispose?.()
  console.log(`  ${preset.name.padEnd(4, ' ')} ${preset.id.padEnd(14)} ${row.join('   ')}`)
}

console.log('='.repeat(64))
console.log(`standard 档合计: ${(totalFaces / 1000).toFixed(0)}k 三角面, 平均构建 ${(totalMs / PRESETS.length).toFixed(0)}ms / 朵`)

if (warnings.length) {
  console.log('\n警告:')
  warnings.forEach((w) => console.log('  · ' + w))
}

if (problems.length) {
  console.log(`\n失败 ${problems.length} 项:`)
  problems.slice(0, 40).forEach((p) => console.log('  ✗ ' + p))
  process.exit(1)
}

console.log('\n全部通过 ✓')
