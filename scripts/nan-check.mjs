// 诊断: 逐个预设构建, 检查几何里是否有 NaN/Infinity 顶点, 以及包围盒是否有效。
// 出现极小/极大 bbox 或 NaN 顶点时, 相机会被 NaN 带飞 → 整屏黑。
import * as THREE from 'three'
import { buildFlower } from '../src/core/flowerBuilder.js'
import { createMaterials } from '../src/core/materials.js'
import { createParams, resolveSegments } from '../src/core/params.js'
import { PRESETS } from '../src/core/presets.js'

for (const p of PRESETS) {
  const params = createParams(p.id)
  const mats = createMaterials(params)
  const seg = resolveSegments(params)
  const t0 = performance.now()
  const { group, stats } = buildFlower(params, mats, seg)
  let bad = 0
  let total = 0
  const badNames = new Set()
  group.traverse((o) => {
    if (!o.isMesh || !o.geometry) return
    const arr = o.geometry.attributes.position.array
    for (let i = 0; i < arr.length; i++) {
      total++
      if (!Number.isFinite(arr[i])) { bad++; badNames.add(o.name) }
    }
  })
  const box = new THREE.Box3().setFromObject(group)
  const ok = Number.isFinite(box.min.x) && Number.isFinite(box.max.y)
  const size = ok ? box.getSize(new THREE.Vector3()) : null
  const flag = bad > 0 || !ok || (size && (size.x > 100 || size.y > 100 || size.y < 0.05))
  console.log(
    `${flag ? 'X' : '.'} ${p.name.padEnd(4)} ${p.id.padEnd(14)}` +
    ` verts=${String(stats.verts).padStart(8)}` +
    ` nan=${String(bad).padStart(6)}` +
    ` bbox=${size ? `${size.x.toFixed(2)}x${size.y.toFixed(2)}x${size.z.toFixed(2)}` : 'INVALID'}` +
    ` ms=${(performance.now() - t0).toFixed(0)}` +
    (badNames.size ? ` bad=${[...badNames].join(',')}` : ''),
  )
}