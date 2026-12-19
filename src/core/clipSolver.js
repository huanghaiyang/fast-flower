/**
 * clipSolver.js —— 构建期"真几何"互穿消解
 *
 * 旧方案为什么不行: 5×7 的碰撞代理点距 7cm 量级, 拿它去判 2.4mm 的层间关系,
 * 采样点根本落不进对方的厚度里 —— pairs 永远是 0, 而画面上照样是直刀口。
 *
 * 这里直接对**真实三角网格**做三角形-三角形相交 (线段-三角 ×6), 让径向更外的
 * 那一片沿自身外法线让开 (单侧单调, 不会互顶成死结), 位移摊回真实顶点, 顺带
 * 按 uv 摊到碰撞网格上。必须在 applyMatrix4 之后、合并之前: 那时顶点已是世界坐标。
 *
 * 性能: 全程 TypedArray + 整数 cell key, 不建三角对象、不用 Map<string>。
 */
import * as THREE from 'three'

const CELL = 0.035
const OFF = 96
const SPAN = 192
const SPAN2 = SPAN * SPAN

const _n = new THREE.Vector3()

function triNormal(ax, ay, az, bx, by, bz, cx, cy, cz, out) {
  const e1x = bx - ax, e1y = by - ay, e1z = bz - az
  const e2x = cx - ax, e2y = cy - ay, e2z = cz - az
  let nx = e1y * e2z - e1z * e2y
  let ny = e1z * e2x - e1x * e2z
  let nz = e1x * e2y - e1y * e2x
  const l = Math.sqrt(nx * nx + ny * ny + nz * nz)
  if (!(l > 1e-12)) return false
  nx /= l; ny /= l; nz /= l
  // 朝外: 花瓣法线必须背离花轴
  const mx = (ax + bx + cx) / 3
  const mz = (az + bz + cz) / 3
  if (nx * mx + nz * mz < 0) { nx = -nx; ny = -ny; nz = -nz }
  out.set(nx, ny, nz)
  return true
}

function segTri(px, py, pz, qx, qy, qz, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const e1x = bx - ax, e1y = by - ay, e1z = bz - az
  const e2x = cx - ax, e2y = cy - ay, e2z = cz - az
  const dx = qx - px, dy = qy - py, dz = qz - pz
  const hx = dy * e2z - dz * e2y
  const hy = dz * e2x - dx * e2z
  const hz = dx * e2y - dy * e2x
  const a = e1x * hx + e1y * hy + e1z * hz
  if (Math.abs(a) < 1e-12) return false
  const f = 1 / a
  const sx = px - ax, sy = py - ay, sz = pz - az
  const u = f * (sx * hx + sy * hy + sz * hz)
  if (u < 0 || u > 1) return false
  const wx = sy * e1z - sz * e1y
  const wy = sz * e1x - sx * e1z
  const wz = sx * e1y - sy * e1x
  const v = f * (dx * wx + dy * wy + dz * wz)
  if (v < 0 || u + v > 1) return false
  const t = f * (e2x * wx + e2y * wy + e2z * wz)
  return t > 1e-6 && t < 1 - 1e-6
}

function triTri(A, sa, sb) {
  const a0 = A[sa], a1 = A[sa + 1], a2 = A[sa + 2]
  const a3 = A[sa + 3], a4 = A[sa + 4], a5 = A[sa + 5]
  const a6 = A[sa + 6], a7 = A[sa + 7], a8 = A[sa + 8]
  const b0 = A[sb], b1 = A[sb + 1], b2 = A[sb + 2]
  const b3 = A[sb + 3], b4 = A[sb + 4], b5 = A[sb + 5]
  const b6 = A[sb + 6], b7 = A[sb + 7], b8 = A[sb + 8]
  return (
    segTri(a0, a1, a2, a3, a4, a5, b0, b1, b2, b3, b4, b5, b6, b7, b8) ||
    segTri(a3, a4, a5, a6, a7, a8, b0, b1, b2, b3, b4, b5, b6, b7, b8) ||
    segTri(a6, a7, a8, a0, a1, a2, b0, b1, b2, b3, b4, b5, b6, b7, b8) ||
    segTri(b0, b1, b2, b3, b4, b5, a0, a1, a2, a3, a4, a5, a6, a7, a8) ||
    segTri(b3, b4, b5, b6, b7, b8, a0, a1, a2, a3, a4, a5, a6, a7, a8) ||
    segTri(b6, b7, b8, b0, b1, b2, a0, a1, a2, a3, a4, a5, a6, a7, a8)
  )
}

const NEI = []
for (let dx = -1; dx <= 1; dx++) {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dz = -1; dz <= 1; dz++) {
      if (dx === 0 && dy === 0 && dz === 0) continue
      NEI.push(dx, dy, dz)
    }
  }
}

export function resolveClipping(jobs, opts = {}) {
  const thickness = opts.thickness ?? 0.0024
  const gap = Math.max(0.0009, thickness) * 1.9
  const iterations = opts.iterations ?? 6
  const relax = opts.relax ?? 0.7
  const maxPush = opts.maxPush ?? Math.max(0.008, thickness * 4)
  const budget = opts.sampleTris ?? 1600
  const limit = opts.pairLimit ?? 40

  const entries = jobs.filter((j) => j && j.geo && j.geo.getAttribute('position'))
  if (entries.length < 2) return { meshes: entries.length, pairs: 0, hits: 0, iters: 0, movedMM: 0 }

  let total = 0
  for (const j of entries) {
    const geo = j.geo
    const pos = geo.getAttribute('position')
    j._arr = pos.array
    const idx = geo.getIndex()
    const n = idx ? idx.count : pos.count
    const per = Math.max(3, Math.floor(n / 3 / budget) * 3)
    const count = Math.floor((n - 3) / per) + 1
    const tri = new Int32Array(count * 3)
    let w = 0
    for (let i = 0; i + 2 < n; i += per) {
      tri[w++] = idx ? idx.array[i] : i
      tri[w++] = idx ? idx.array[i + 1] : i + 1
      tri[w++] = idx ? idx.array[i + 2] : i + 2
    }
    j._tri = tri
    j._disp = new Float32Array(pos.count * 3)
    if (!j._inv) {
      try {
        j._inv = new THREE.Matrix3().setFromMatrix4(j.matrix).invert()
      } catch {
        j._inv = new THREE.Matrix3()
      }
    }
    total += tri.length / 3
  }

  const CO = new Float64Array(total * 9)
  const MI = new Int32Array(total)
  const VI = new Int32Array(total * 3)
  const GR = new Float64Array(total)
  const GC = new Float64Array(total * 3)
  const HK = new Int32Array(total)

  let hits = 0
  let pairs = 0
  let movedMM = 0
  let it = 0

  for (it = 0; it < iterations; it++) {
    let t = 0
    for (let m = 0; m < entries.length; m++) {
      const j = entries[m]
      const arr = j._arr
      const tri = j._tri
      for (let k = 0; k < tri.length; k += 3) {
        const i0 = tri[k], i1 = tri[k + 1], i2 = tri[k + 2]
        const o = t * 9
        CO[o] = arr[i0 * 3]; CO[o + 1] = arr[i0 * 3 + 1]; CO[o + 2] = arr[i0 * 3 + 2]
        CO[o + 3] = arr[i1 * 3]; CO[o + 4] = arr[i1 * 3 + 1]; CO[o + 5] = arr[i1 * 3 + 2]
        CO[o + 6] = arr[i2 * 3]; CO[o + 7] = arr[i2 * 3 + 1]; CO[o + 8] = arr[i2 * 3 + 2]
        MI[t] = m
        VI[t * 3] = i0; VI[t * 3 + 1] = i1; VI[t * 3 + 2] = i2
        const gx = (CO[o] + CO[o + 3] + CO[o + 6]) / 3
        const gy = (CO[o + 1] + CO[o + 4] + CO[o + 7]) / 3
        const gz = (CO[o + 2] + CO[o + 5] + CO[o + 8]) / 3
        GC[t * 3] = gx; GC[t * 3 + 1] = gy; GC[t * 3 + 2] = gz
        GR[t] = Math.sqrt(gx * gx + gz * gz)
        const ix = Math.floor(gx / CELL) + OFF
        const iy = Math.floor(gy / CELL) + OFF
        const iz = Math.floor(gz / CELL) + OFF
        HK[t] = ix * SPAN2 + iy * SPAN + iz
        t++
      }
    }

    const buckets = new Map()
    for (let i = 0; i < total; i++) {
      let a = buckets.get(HK[i])
      if (!a) { a = []; buckets.set(HK[i], a) }
      a.push(i)
    }

    hits = 0
    const pairSet = new Set()
    for (let i = 0; i < total; i++) {
      const key = HK[i]
      const sa = i * 9
      const rA = GR[i]
      const mA = MI[i]
      const list = buckets.get(key)
      if (!list) continue
      for (let nb = -1; nb < NEI.length / 3; nb++) {
        let arr = list
        if (nb >= 0) {
          const dx = NEI[nb * 3], dy = NEI[nb * 3 + 1], dz = NEI[nb * 3 + 2]
          arr = buckets.get(key + dx * SPAN2 + dy * SPAN + dz)
          if (!arr) continue
        }
        const stepB = arr.length > limit ? Math.ceil(arr.length / limit) : 1
        for (let bi = 0; bi < arr.length; bi += stepB) {
          const bIdx = arr[bi]
          if (bIdx === i) continue
          if (MI[bIdx] === mA) continue
          if (!triTri(CO, sa, bIdx * 9)) continue
          hits++
          pairSet.add(mA < MI[bIdx] ? mA * 1000 + MI[bIdx] : MI[bIdx] * 1000 + mA)

          const outer = rA > GR[bIdx] + 1e-6 ? i : bIdx
          const inner = outer === i ? bIdx : i
          const so = outer * 9
          const si = inner * 9
          if (!triNormal(CO[so], CO[so + 1], CO[so + 2], CO[so + 3], CO[so + 4], CO[so + 5], CO[so + 6], CO[so + 7], CO[so + 8], _n)) continue
          const d =
            (GC[outer * 3] - CO[si]) * _n.x +
            (GC[outer * 3 + 1] - CO[si + 1]) * _n.y +
            (GC[outer * 3 + 2] - CO[si + 2]) * _n.z
          const depth = gap - d
          if (!(depth > 0)) continue
          const push = Math.min(depth * relax, maxPush)
          const disp = entries[MI[outer]]._disp
          for (let v = 0; v < 3; v++) {
            const vi = VI[outer * 3 + v] * 3
            disp[vi] += _n.x * push
            disp[vi + 1] += _n.y * push
            disp[vi + 2] += _n.z * push
          }
        }
      }
    }
    pairs = pairSet.size
    if (!hits) break

    // 摊回真实顶点 + 同步碰撞网格 (cg 仍是局部坐标)
    for (const j of entries) {
      const arr = j._arr
      const disp = j._disp
      const pos = j.geo.getAttribute('position')
      const cg = j.geo.userData.contactGrid
      const uv = j.geo.getAttribute('uv')
      const uarr = uv ? uv.array : null
      const useCg = !!(cg && cg.pos && uarr && j._inv)
      const acc = useCg ? new Float32Array(cg.nu * cg.nv * 3) : null
      const cnt = useCg ? new Uint16Array(cg.nu * cg.nv) : null
      let touched = 0
      for (let i = 0, n3 = disp.length; i < n3; i += 3) {
        const dx = disp[i], dy = disp[i + 1], dz = disp[i + 2]
        if (dx === 0 && dy === 0 && dz === 0) continue
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz)
        const k = len > maxPush ? maxPush / len : 1
        const x = arr[i] + dx * k
        const y = arr[i + 1] + dy * k
        const z = arr[i + 2] + dz * k
        if (isFinite(x) && isFinite(y) && isFinite(z)) {
          arr[i] = x; arr[i + 1] = y; arr[i + 2] = z
          touched++
          if (len * 1000 > movedMM) movedMM = Math.min(len, maxPush) * 1000
          if (useCg) {
            const u = uarr[(i / 3) * 2], v = uarr[(i / 3) * 2 + 1]
            const a = Math.max(0, Math.min(cg.nu - 1, Math.round(u * (cg.nu - 1))))
            const b = Math.max(0, Math.min(cg.nv - 1, Math.round(v * (cg.nv - 1))))
            const g = (b * cg.nu + a) * 3
            acc[g] += dx * k; acc[g + 1] += dy * k; acc[g + 2] += dz * k
            cnt[b * cg.nu + a]++
          }
        }
        disp[i] = 0; disp[i + 1] = 0; disp[i + 2] = 0
      }
      if (touched) pos.needsUpdate = true
      if (useCg && touched) {
        const e = j._inv.elements
        for (let g = 0; g < cnt.length; g++) {
          if (!cnt[g]) continue
          const o = g * 3
          const wx = acc[o] / cnt[g], wy = acc[o + 1] / cnt[g], wz = acc[o + 2] / cnt[g]
          const lx = e[0] * wx + e[3] * wy + e[6] * wz
          const ly = e[1] * wx + e[4] * wy + e[7] * wz
          const lz = e[2] * wx + e[5] * wy + e[8] * wz
          if (!isFinite(lx) || !isFinite(ly) || !isFinite(lz)) continue
          cg.pos[o] += lx
          cg.pos[o + 1] += ly
          cg.pos[o + 2] += lz
        }
      }
    }
  }

  for (const j of entries) {
    const g = j.geo
    if (g.getAttribute('position')) {
      g.computeVertexNormals()
      g.computeBoundingSphere()
    }
  }
  return { meshes: entries.length, pairs, hits, iters: it, movedMM }
}

export default resolveClipping
