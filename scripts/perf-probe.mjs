/**
 * 构建性能探针: 在 Node 里直接跑几何生成 (不启浏览器), 输出每个花型的
 * 花瓣数 / 顶点 / 三角面 / 构建毫秒, 用于守住"快速生成"的预算。
 * 运行: node scripts/perf-probe.mjs
 */
import * as THREE from 'three'
import { createParams, PRESETS, resolveSegments } from '../src/core/params.js'
import { buildFlower } from '../src/core/flowerBuilder.js'

const mats = {
  petal: new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
  leaf: new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
  sepal: new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
  stem: new THREE.MeshBasicMaterial({ vertexColors: true }),
  filament: new THREE.MeshBasicMaterial(),
  anther: new THREE.MeshBasicMaterial(),
  disc: new THREE.MeshBasicMaterial(),
  seed: new THREE.MeshBasicMaterial({ vertexColors: true }),
  pistil: new THREE.MeshBasicMaterial(),
}

const only = process.argv[2]
for (const preset of PRESETS) {
  if (only && preset.id !== only) continue
  const params = createParams(preset.id)
  const seg = resolveSegments(params)
  // 预热一次, 排除首次 JIT 的噪声
  buildFlower(params, mats, { uSeg: 10, vSeg: 12 })
  const t0 = performance.now()
  const res = buildFlower(params, mats, seg)
  const ms = performance.now() - t0
  const s = res.stats
  console.log(
    `${preset.id.padEnd(16)} petals=${String(s.petals).padStart(3)} ` +
    `verts=${String(s.verts).padStart(7)} tris=${String(s.tris).padStart(7)} ` +
    `meshes=${String(s.meshes).padStart(2)} build=${ms.toFixed(1)}ms ` +
    `seg=${seg.uSeg}x${seg.vSeg}`,
  )
  res.group.traverse((o) => { if (o.isMesh) o.geometry.dispose() })
}