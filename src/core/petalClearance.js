import * as THREE from 'three'

/**
 * 构建期"花瓣零穿模"求解 (静态清障)
 * ============================================================
 * 运行时解算 (petalContact.js) 只能让"这一帧的接触"松一点: 它受时间预算、钉瓣基、
 * 时间平滑限制, 位移量级只有零点几毫米 —— 而花瓣在**初始姿势**里就已经互相插进去了。
 * 初始姿势就相交, 再往后开合/风场只会在更深的交错里继续, 屏幕上就是一道道硬切缝。
 *
 * 所以真正的解法是在出图之前把几何本身理顺: 拿每片花瓣的中面代理网格 (5×7),
 * 逐对求"点到邻片三角面的精确最近点", 沿邻片外法线把重叠量对半推开,
 * 位移带 v 权重 (瓣爪钉死, 不会把花瓣从花托里拔出来), 迭代到收敛或触到上限为止。
 *
 * 位移最后按 uv 双线性铺回整片顶点 (上下壳 + 侧壁一起动, 厚度不变),
 * 并同步写回 contactGrid —— 接触解算读的必须是同一份几何。
 */

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v)
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

/* 点到三角形最近点: 结果写在模块级变量里, 热循环零分配 */
let cd2 = 0
let cw0 = 0
let cw1 = 0
let cw2 = 0
function closestTri(qx, qy, qz, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const abx = bx - ax
  const aby = by - ay
  const abz = bz - az
  const acx = cx - ax
  const acy = cy - ay
  const acz = cz - az
  const apx = qx - ax
  const apy = qy - ay
  const apz = qz - az
  const d1 = abx * apx + aby * apy + abz * apz
  const d2v = acx * apx + acy * apy + acz * apz
  let px = ax
  let py = ay
  let pz = az
  if (d1 <= 0 && d2v <= 0) {
    cw0 = 1
    cw1 = 0
    cw2 = 0
  } else {
    const bpx = qx - bx
    const bpy = qy - by
    const bpz = qz - bz
    const d3 = abx * bpx + aby * bpy + abz * bpz
    const d4 = acx * bpx + acy * bpy + acz * bpz
    if (d3 >= 0 && d4 <= d3) {
      px = bx
      py = by
      pz = bz
      cw0 = 0
      cw1 = 1
      cw2 = 0
    } else {
      const vc = d1 * d4 - d3 * d2v
      if (vc <= 0 && d1 >= 0 && d3 <= 0) {
        const v = d1 / (d1 - d3)
        px = ax + abx * v
        py = ay + aby * v
        pz = az + abz * v
        cw0 = 1 - v
        cw1 = v
        cw2 = 0
      } else {
        const cpx = qx - cx
        const cpy = qy - cy
        const cpz = qz - cz
        const d5 = abx * cpx + aby * cpy + abz * cpz
        const d6 = acx * cpx + acy * cpy + acz * cpz
        if (d6 >= 0 && d5 <= d6) {
          px = cx
          py = cy
          pz = cz
          cw0 = 0
          cw1 = 0
          cw2 = 1
        } else {
          const vb = d5 * d2v - d1 * d6
          if (vb <= 0 && d2v >= 0 && d6 <= 0) {
            const w = d2v / (d2v - d6)
            px = ax + acx * w
            py = ay + acy * w
            pz = az + acz * w
            cw0 = 1 - w
            cw1 = 0
            cw2 = w
          } else {
            const va = d3 * d6 - d5 * d4
            if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
              const w = (d4 - d3) / (d4 - d3 + (d5 - d6))
              px = bx + (cx - bx) * w
              py = by + (cy - by) * w
              pz = bz + (cz - bz) * w
              cw0 = 0
              cw1 = 1 - w
              cw2 = w
            } else {
              let den = va + vb + vc
              if (!(Math.abs(den) > 1e-18)) den = 1e-18
              const v = clamp(vb / den, 0, 1)
              const w = clamp(vc / den, 0, 1 - v)
              px = ax + abx * v + acx * w
              py = ay + aby * v + acy * w
              pz = az + abz * v + acz * w
              cw0 = 1 - v - w
              cw1 = v
              cw2 = w
            }
          }
        }
      }
    }
  }
  const dx = qx - px
  const dy = qy - py
  const dz = qz - pz
  cd2 = dx * dx + dy * dy + dz * dz
}

/** 在 B 的网格上找 q 的最近点 (种子顶点周围 4 格 × 2 三角), 更新 seed */
function projectOnGrid(B, seed, qx, qy, qz, out) {
  const nu = B.nu
  const nv = B.nv
  const sa = seed % nu
  const sb = (seed - sa) / nu
  let best = Infinity
  let bi = seed
  let bw0 = 0
  let bw1 = 0
  let bw2 = 0
  let b0i = 0
  let b1i = 0
  let b2i = 0
  for (let db = 0; db >= -1; db--) {
    const b0 = sb + db
    if (b0 < 0 || b0 >= nv - 1) continue
    for (let da = 0; da >= -1; da--) {
      const a0 = sa + da
      if (a0 < 0 || a0 >= nu - 1) continue
      const i00 = b0 * nu + a0
      const i10 = i00 + 1
      const i01 = i00 + nu
      const i11 = i01 + 1
      for (let t = 0; t < 2; t++) {
        const t0 = i00
        const t1 = t === 0 ? i10 : i11
        const t2 = t === 0 ? i11 : i01
        closestTri(
          qx, qy, qz,
          B.p[t0 * 3], B.p[t0 * 3 + 1], B.p[t0 * 3 + 2],
          B.p[t1 * 3], B.p[t1 * 3 + 1], B.p[t1 * 3 + 2],
          B.p[t2 * 3], B.p[t2 * 3 + 1], B.p[t2 * 3 + 2],
        )
        if (cd2 < best) {
          best = cd2
          bw0 = cw0
          bw1 = cw1
          bw2 = cw2
          b0i = t0
          b1i = t1
          b2i = t2
        }
      }
    }
  }
  if (!isFinite(best)) {
    out[0] = qx
    out[1] = qy
    out[2] = qz
    out[3] = 0
    out[4] = 1
    out[5] = 0
    out[6] = Infinity
    out[10] = 0
    out[11] = 1
    out[12] = 0
    out[13] = 0
    return seed
  }
  out[3] = bw0
  out[4] = bw1
  out[5] = bw2
  out[6] = best
  out[7] = b0i
  out[8] = b1i
  out[9] = b2i
  // 最近点位置与法线 (重心插值)
  for (let k = 0; k < 3; k++) {
    out[k] =
      bw0 * B.p[b0i * 3 + k] + bw1 * B.p[b1i * 3 + k] + bw2 * B.p[b2i * 3 + k]
  }
  const ps = [b0i, b1i, b2i]
  const ws = [bw0, bw1, bw2]
  let nx = 0
  let ny = 0
  let nz = 0
  for (let k = 0; k < 3; k++) {
    nx += ws[k] * B.n[ps[k] * 3]
    ny += ws[k] * B.n[ps[k] * 3 + 1]
    nz += ws[k] * B.n[ps[k] * 3 + 2]
  }
  const nl = Math.hypot(nx, ny, nz) || 1
  out[10] = nx / nl
  out[11] = ny / nl
  out[12] = nz / nl
  let half = 0
  for (let k = 0; k < 3; k++) half += ws[k] * B.half[ps[k]]
  out[13] = half
  // 种子跟着最近的重心顶点走
  const wmax = Math.max(bw0, bw1, bw2)
  return wmax === bw0 ? b0i : wmax === bw1 ? b1i : b2i
}

/**
 * @param {Array} jobs 花瓣 job (已 applyMatrix4: geo 顶点在花头空间)
 * @param {object} opt { thickness, iterations, maxTotal, relax }
 * @returns {{ worstMM:number, movedMM:number, pairs:number, iters:number }}
 */
export function refinePetalClearance(jobs, opt = {}) {
  const iterations = opt.iterations ?? 16
  const relax = opt.relax ?? 0.55
  const maxTotal = opt.maxTotal ?? 0.02
  const items = []
  const v3 = new THREE.Vector3()
  const m3 = new THREE.Matrix3()

  for (const j of jobs) {
    const cg = j.geo?.userData?.contactGrid
    if (!cg) continue
    const nu = cg.nu
    const nv = cg.nv
    const n = nu * nv
    const p = new Float32Array(n * 3)
    const base = new Float32Array(n * 3)
    const half = new Float32Array(n)
    const pin = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      // cg 是局部坐标, 先搬进花头空间, 后面全在这个空间里算
      v3.set(cg.pos[i * 3], cg.pos[i * 3 + 1], cg.pos[i * 3 + 2]).applyMatrix4(j.matrix)
      p[i * 3] = v3.x
      p[i * 3 + 1] = v3.y
      p[i * 3 + 2] = v3.z
      base[i * 3] = v3.x
      base[i * 3 + 1] = v3.y
      base[i * 3 + 2] = v3.z
      // 厚度下限 0.6mm: 厚度调成 0 时花瓣仍是"薄片", 不该被当成零厚度互相穿过
      half[i] = Math.max(cg.halfT[i], 0.0006)
      pin[i] = smoothstep(0.05, 0.4, nv > 1 ? Math.floor(i / nu) / (nv - 1) : 1)
    }
    const nrm = new Float32Array(n * 3)
    const A = new THREE.Vector3()
    const Bv = new THREE.Vector3()
    const N = new THREE.Vector3()
    for (let b = 0; b < nv; b++) {
      for (let a = 0; a < nu; a++) {
        const i = b * nu + a
        const iu = a < nu - 1 ? i + 1 : i
        const il = a > 0 ? i - 1 : i
        const iv = b < nv - 1 ? i + nu : i
        const ib = b > 0 ? i - nu : i
        A.set(p[iu * 3] - p[il * 3], p[iu * 3 + 1] - p[il * 3 + 1], p[iu * 3 + 2] - p[il * 3 + 2])
        Bv.set(p[iv * 3] - p[ib * 3], p[iv * 3 + 1] - p[ib * 3 + 1], p[iv * 3 + 2] - p[ib * 3 + 2])
        N.crossVectors(A, Bv)
        if (N.lengthSq() < 1e-14) N.set(0, 1, 0)
        N.normalize()
        nrm[i * 3] = N.x
        nrm[i * 3 + 1] = N.y
        nrm[i * 3 + 2] = N.z
      }
    }
    const cen = new THREE.Vector3()
    let rad = 0
    for (let i = 0; i < n; i++) cen.x += p[i * 3] / n
    for (let i = 0; i < n; i++) cen.y += p[i * 3 + 1] / n
    for (let i = 0; i < n; i++) cen.z += p[i * 3 + 2] / n
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(p[i * 3] - cen.x, p[i * 3 + 1] - cen.y, p[i * 3 + 2] - cen.z)
      if (d > rad) rad = d
    }
    items.push({
      j,
      nu,
      nv,
      n,
      p,
      base,
      half,
      pin,
      nrm,
      cen: cen.clone(),
      rad,
      cands: [],
    })
  }
  if (!items.length) return { worstMM: 0, movedMM: 0, pairs: 0, iters: 0 }

  /* ---- 候选对: 中面网格间距粗筛, 只保留最近 5 片 ---- */
  for (let a = 0; a < items.length; a++) {
    const A = items[a]
    const scored = []
    for (let b = 0; b < items.length; b++) {
      if (a === b) continue
      const B = items[b]
      if (A.cen.distanceTo(B.cen) > A.rad + B.rad + 0.02) continue
      let minD = Infinity
      for (let i = 0; i < A.n; i++) {
        for (let k = 0; k < B.n; k++) {
          const dx = A.p[i * 3] - B.p[k * 3]
          const dy = A.p[i * 3 + 1] - B.p[k * 3 + 1]
          const dz = A.p[i * 3 + 2] - B.p[k * 3 + 2]
          const d2 = dx * dx + dy * dy + dz * dz
          if (d2 < minD) minD = d2
        }
      }
      if (minD < 0.12 * 0.12) scored.push({ b, d: minD })
    }
    scored.sort((x, y) => x.d - y.d)
    for (const s of scored.slice(0, 5)) {
      const B = items[s.b]
      const seed = new Int32Array(A.n)
      for (let i = 0; i < A.n; i++) {
        let best = 0
        let bd = Infinity
        for (let k = 0; k < B.n; k++) {
          const dx = A.p[i * 3] - B.p[k * 3]
          const dy = A.p[i * 3 + 1] - B.p[k * 3 + 1]
          const dz = A.p[i * 3 + 2] - B.p[k * 3 + 2]
          const d2 = dx * dx + dy * dy + dz * dz
          if (d2 < bd) {
            bd = d2
            best = k
          }
        }
        seed[i] = best
      }
      A.cands.push({ b: s.b, seed })
    }
  }

  const out = new Float32Array(16)
  const moved = items.map((it) => new Float32Array(it.n * 3))
  let worstAll = 0
  let pairsHit = 0

  for (let iter = 0; iter < iterations; iter++) {
    worstAll = 0
    pairsHit = 0
    for (let a = 0; a < items.length; a++) {
      const A = items[a]
      const mv = moved[a]
      for (let c = 0; c < A.cands.length; c++) {
        const cand = A.cands[c]
        const B = items[cand.b]
        for (let i = 0; i < A.n; i++) {
          const qx = A.p[i * 3]
          const qy = A.p[i * 3 + 1]
          const qz = A.p[i * 3 + 2]
          cand.seed[i] = projectOnGrid(B, cand.seed[i], qx, qy, qz, out)
          const gap = A.half[i] + out[13]
          const ad = Math.sqrt(out[6])
          if (!isFinite(ad) || !isFinite(gap)) continue
          if (ad >= gap) continue
          const nx = out[10]
          const ny = out[11]
          const nz = out[12]
          if (!isFinite(nx) || !isFinite(ny) || !isFinite(nz)) continue
          const sd = (qx - out[0]) * nx + (qy - out[1]) * ny + (qz - out[2]) * nz
          // 只看"已经插进去了": 有符号距离在 ±gap 之外不算接触
          const depth = gap - Math.abs(sd)
          if (!(depth > 0.00002)) continue
          pairsHit++
          if (depth > worstAll) worstAll = depth
          // 沿邻片外法线让开一半 (对方也会让自己那一半), 瓣基按 pin 钉死
          const step = Math.min(depth * relax * A.pin[i], maxTotal)
          const len = Math.hypot(mv[i * 3], mv[i * 3 + 1], mv[i * 3 + 2])
          const room = Math.max(0, maxTotal - len)
          const k = Math.min(step, room)
          mv[i * 3] += nx * k
          mv[i * 3 + 1] += ny * k
          mv[i * 3 + 2] += nz * k
          // 立即生效, 同一轮里后面的点/片看到的是让过之后的几何
          A.p[i * 3] += nx * k
          A.p[i * 3 + 1] += ny * k
          A.p[i * 3 + 2] += nz * k
        }
      }
      // 每轮轻度平滑一次: 位移场是"整片弯", 不是一个个鼓包
      if (iter % 3 === 2) {
        const t = new Float32Array(A.n * 3)
        t.set(mv)
        for (let b = 1; b < A.nv - 1; b++) {
          for (let u = 1; u < A.nu - 1; u++) {
            const i = b * A.nu + u
            for (let k = 0; k < 3; k++) {
              t[i * 3 + k] =
                0.4 * mv[i * 3 + k] +
                0.15 * (mv[(i - 1) * 3 + k] + mv[(i + 1) * 3 + k] + mv[(i - A.nu) * 3 + k] + mv[(i + A.nu) * 3 + k])
            }
          }
        }
        mv.set(t)
        // 几何同步成平滑后的位移
        for (let i = 0; i < A.n; i++) {
          A.p[i * 3] = A.base[i * 3] + mv[i * 3]
          A.p[i * 3 + 1] = A.base[i * 3 + 1] + mv[i * 3 + 1]
          A.p[i * 3 + 2] = A.base[i * 3 + 2] + mv[i * 3 + 2]
        }
      }
    }
  }

  /* ---- 位移场铺回顶点 + 写回 contactGrid ---- */
  let maxMove = 0
  for (let a = 0; a < items.length; a++) {
    const it = items[a]
    const mv = moved[a]
    const geo = it.j.geo
    const posAttr = geo.getAttribute('position')
    const uvAttr = geo.getAttribute('uv')
    if (!posAttr || !uvAttr) continue
    const du = it.nu - 1
    const dv = it.nv - 1
    for (let k = 0; k < posAttr.count; k++) {
      const fu = clamp(uvAttr.getX(k), 0, 1) * du
      const fv = clamp(uvAttr.getY(k), 0, 1) * dv
      const u0 = Math.min(Math.floor(fu), du - 1)
      const v0 = Math.min(Math.floor(fv), dv - 1)
      const tu = fu - u0
      const tv = fv - v0
      const i00 = v0 * it.nu + u0
      const i10 = i00 + 1
      const i01 = i00 + it.nu
      const i11 = i01 + 1
      const w00 = (1 - tu) * (1 - tv)
      const w10 = tu * (1 - tv)
      const w01 = (1 - tu) * tv
      const w11 = tu * tv
      const dx = mv[i00 * 3] * w00 + mv[i10 * 3] * w10 + mv[i01 * 3] * w01 + mv[i11 * 3] * w11
      const dy = mv[i00 * 3 + 1] * w00 + mv[i10 * 3 + 1] * w10 + mv[i01 * 3 + 1] * w01 + mv[i11 * 3 + 1] * w11
      const dz = mv[i00 * 3 + 2] * w00 + mv[i10 * 3 + 2] * w10 + mv[i01 * 3 + 2] * w01 + mv[i11 * 3 + 2] * w11
      if (!isFinite(dx) || !isFinite(dy) || !isFinite(dz)) continue
      if (dx === 0 && dy === 0 && dz === 0) continue
      const m = Math.hypot(dx, dy, dz)
      if (m > maxMove) maxMove = m
      posAttr.setXYZ(k, posAttr.getX(k) + dx, posAttr.getY(k) + dy, posAttr.getZ(k) + dz)
    }
    posAttr.needsUpdate = true
    geo.computeVertexNormals()
    geo.computeBoundingSphere()
    // contactGrid 必须回到局部坐标 (运行时解算还会再乘 job.matrix)
    m3.setFromMatrix4(it.j.matrix).invert()
    const cg = geo.userData.contactGrid
    if (cg) {
      for (let i = 0; i < it.n; i++) {
        v3.set(mv[i * 3], mv[i * 3 + 1], mv[i * 3 + 2]).applyMatrix3(m3)
        cg.pos[i * 3] += v3.x
        cg.pos[i * 3 + 1] += v3.y
        cg.pos[i * 3 + 2] += v3.z
      }
    }
  }

  let planned = 0
  for (const it of items) planned += it.cands.length
  return {
    items: items.length,
    planned,
    worstMM: +(worstAll * 1000).toFixed(2),
    movedMM: +(maxMove * 1000).toFixed(2),
    pairs: pairsHit,
    iters: iterations,
  }
}



