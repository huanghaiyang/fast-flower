import * as THREE from 'three'

/**
 * 花瓣接触解算 (花瓣之间不穿模)
 * ============================================================
 * 为什么不能只靠建模时把花瓣挪开:
 *   建模期的"松弛"(relaxPetalCollisions) 是把整片花瓣当一个定向盒, 沿法线整体平移。
 *   它只能保证"静姿势大致不撞", 而且整片平移会把瓣基从花托里拔出来 —— 缝就是从这里来的。
 *   更重要的是: 开合动画 (花瓣绕铰链旋转)、生长、风场每一帧都在改变姿态,
 *   静姿势干净不等于动起来不互穿。
 *
 * 这里的做法: 每片花瓣在中面上取一张 5×7 的小网格 (petal.js 的 contactGrid),
 * 每帧把这些点按当前开合角变换到花头空间, 用"点到邻瓣中面的有符号距离"量出侵入深度,
 * 然后把深度积分成一张**位移场**, 做拉普拉斯平滑 (这才是"形变"而不是"整片平移"),
 * 瓣基按权重钉死 (pin≈0, 不从花托里脱开), 最后写进一张浮点纹理。
 * 顶点着色器按 uv 双线性采样这张纹理, 把位移加在顶点上 —— 50 万顶点也不额外花 CPU。
 *
 * 结果: 花瓣互相顶开、互相压弯, 瓣基不动、瓣尖让开, 看起来是"花在长开时被邻瓣推着走"。
 */

const TAU = Math.PI * 2
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v)

/* 点到三角形最近点 (Ericson, Real-Time Collision Detection 5.1.5)
 * 结果写进模块级变量, 热循环里不产生任何对象: triD2 / triW0..2 / 坐标。
 */
let triD2 = 0
let triW0 = 0
let triW1 = 0
let triW2 = 0
function closestTri(
  qx, qy, qz,
  ax, ay, az,
  bx, by, bz,
  cx, cy, cz,
) {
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
  let px
  let py
  let pz
  if (d1 <= 0 && d2v <= 0) {
    px = ax; py = ay; pz = az
    triW0 = 1; triW1 = 0; triW2 = 0
  } else {
    const bpx = qx - bx
    const bpy = qy - by
    const bpz = qz - bz
    const d3 = abx * bpx + aby * bpy + abz * bpz
    const d4 = acx * bpx + acy * bpy + acz * bpz
    if (d3 >= 0 && d4 <= d3) {
      px = bx; py = by; pz = bz
      triW0 = 0; triW1 = 1; triW2 = 0
    } else {
      const vc = d1 * d4 - d3 * d2v
      if (vc <= 0 && d1 >= 0 && d3 <= 0) {
        const v = d1 / (d1 - d3)
        px = ax + abx * v; py = ay + aby * v; pz = az + abz * v
        triW0 = 1 - v; triW1 = v; triW2 = 0
      } else {
        const cpx = qx - cx
        const cpy = qy - cy
        const cpz = qz - cz
        const d5 = abx * cpx + aby * cpy + abz * cpz
        const d6 = acx * cpx + acy * cpy + acz * cpz
        if (d6 >= 0 && d5 <= d6) {
          px = cx; py = cy; pz = cz
          triW0 = 0; triW1 = 0; triW2 = 1
        } else {
          const vb = d5 * d2v - d1 * d6
          if (vb <= 0 && d2v >= 0 && d6 <= 0) {
            const w = d2v / (d2v - d6)
            px = ax + acx * w; py = ay + acy * w; pz = az + acz * w
            triW0 = 1 - w; triW1 = 0; triW2 = w
          } else {
            const va = d3 * d6 - d5 * d4
            if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
              const w = (d4 - d3) / (d4 - d3 + (d5 - d6))
              px = bx + (cx - bx) * w; py = by + (cy - by) * w; pz = bz + (cz - bz) * w
              triW0 = 0; triW1 = 1 - w; triW2 = w
            } else {
              const den = 1 / (va + vb + vc)
              const v = vb * den
              const w = vc * den
              px = ax + abx * v + acx * w
              py = ay + aby * v + acy * w
              pz = az + abz * v + acz * w
              triW0 = 1 - v - w; triW1 = v; triW2 = w
            }
          }
        }
      }
    }
  }
  const dx = qx - px
  const dy = qy - py
  const dz = qz - pz
  triD2 = dx * dx + dy * dy + dz * dz
}

/** 复刻顶点着色器里的开合铰链变换 (必须逐字节等价, 否则 CPU 解算和画面不是同一个姿态) */
function hingeX(x, y, z, ang, hingeK, out) {
  if (Math.abs(ang) < 1e-5) {
    out[0] = x
    out[1] = y
    out[2] = z
    return
  }
  const r = Math.hypot(x, z)
  if (r < 1e-5) {
    out[0] = x
    out[1] = y
    out[2] = z
    return
  }
  const rx = x / r
  const rz = z / r
  const hinge = r * hingeK
  const dr = r - hinge
  const ca = Math.cos(ang)
  const sa = Math.sin(ang)
  const nr = hinge + dr * ca
  out[0] = rx * nr
  out[1] = y + dr * sa
  out[2] = rz * nr
}

/**
 * @param {Array} jobs   花瓣 job (geo / matrix / id / layer)
 * @param {object} opt   { rankOfId, hinge, coreJobs }
 */
export function buildPetalContacts(jobs, opt = {}) {
  const rankOfId = opt.rankOfId || new Map()
  const hingeK = opt.hinge ?? 0.34
  const coreJobs = opt.coreJobs || []
  const v = new THREE.Vector3()
  const out = [0, 0, 0]

  const recs = []
  const addRec = (job, mobile) => {
    const cg = job.geo?.userData?.contactGrid
    if (!cg) return
    const n = cg.nu * cg.nv
    const rest = new Float32Array(n * 3)
    const half = new Float32Array(n)
    // 局部 → 花头空间
    for (let i = 0; i < n; i++) {
      v.set(cg.pos[i * 3], cg.pos[i * 3 + 1], cg.pos[i * 3 + 2]).applyMatrix4(job.matrix)
      rest[i * 3] = v.x
      rest[i * 3 + 1] = v.y
      rest[i * 3 + 2] = v.z
      // 半厚度有个下限: 厚度参数被调到 0 时, 花瓣是"零厚薄片", 仍然不该互相穿过
      half[i] = Math.max(cg.halfT[i], 0.0008)
    }
    const nrm = new Float32Array(n * 3)
    const nu = cg.nu
    const nv = cg.nv
    const A = new THREE.Vector3()
    const B = new THREE.Vector3()
    const N = new THREE.Vector3()
    const up = new THREE.Vector3(0, 1, 0)
    for (let b = 0; b < nv; b++) {
      for (let a = 0; a < nu; a++) {
        const i = b * nu + a
        const iu = a < nu - 1 ? i + 1 : i
        const il = a > 0 ? i - 1 : i
        const iv = b < nv - 1 ? i + nu : i
        const ib = b > 0 ? i - nu : i
        A.set(rest[iu * 3] - rest[il * 3], rest[iu * 3 + 1] - rest[il * 3 + 1], rest[iu * 3 + 2] - rest[il * 3 + 2])
        B.set(rest[iv * 3] - rest[ib * 3], rest[iv * 3 + 1] - rest[ib * 3 + 1], rest[iv * 3 + 2] - rest[ib * 3 + 2])
        N.crossVectors(A, B)
        if (N.lengthSq() < 1e-14) N.set(0, 1, 0)
        N.normalize()
        // 朝向对齐: 花瓣局部 +Y 是外法线方向
        up.set(0, 1, 0).transformDirection(job.matrix)
        if (N.dot(up) < 0) N.multiplyScalar(-1)
        nrm[i * 3] = N.x
        nrm[i * 3 + 1] = N.y
        nrm[i * 3 + 2] = N.z
      }
    }
    // 瓣基钉死: v<0.12 完全不动, 0.45 之后才是完全自由。位移必须从瓣基渐入,
    // 否则"把花瓣从花托里推出去"就是新的分离 bug。
    const pin = new Float32Array(n)
    for (let b = 0; b < nv; b++) {
      const t = nv > 1 ? b / (nv - 1) : 1
      const w = clamp((t - 0.04) / 0.30, 0, 1)
      const s = w * w * (3 - 2 * w)
      for (let a = 0; a < nu; a++) pin[b * nu + a] = s
    }
    // 网格平均边长: 用来卡"多远之外不算接触"
    let edge = 0
    let cnt = 0
    for (let b = 0; b < nv; b++) {
      for (let a = 0; a < nu; a++) {
        const i = b * nu + a
        if (a < nu - 1) {
          edge += Math.hypot(
            rest[(i + 1) * 3] - rest[i * 3],
            rest[(i + 1) * 3 + 1] - rest[i * 3 + 1],
            rest[(i + 1) * 3 + 2] - rest[i * 3 + 2],
          )
          cnt++
        }
        if (b < nv - 1) {
          edge += Math.hypot(
            rest[(i + nu) * 3] - rest[i * 3],
            rest[(i + nu) * 3 + 1] - rest[i * 3 + 1],
            rest[(i + nu) * 3 + 2] - rest[i * 3 + 2],
          )
          cnt++
        }
      }
    }
    edge = cnt > 0 ? edge / cnt : 0.02
    // 包围球 (只用于粗筛, 半径要带上厚度与网格间距)
    const sph = new THREE.Sphere()
    const pts = []
    for (let i = 0; i < n; i++) pts.push(rest[i * 3], rest[i * 3 + 1], rest[i * 3 + 2])
    const bbox = new THREE.Box3()
    bbox.setFromArray(pts)
    bbox.getBoundingSphere(sph)
    const openAttr = job.geo.getAttribute('aOpenW')
    recs.push({
      id: job.id,
      row: mobile ? (rankOfId.has(job.id) ? rankOfId.get(job.id) + 1 : -1) : -1,
      mobile,
      nu,
      nv,
      n,
      rest,
      nrm,
      half,
      pin,
      openW: openAttr ? openAttr.array[0] : 1,
      def: new Float32Array(n * 3),
      state: new Float32Array(n * 3),
      target: new Float32Array(n * 3),
      tmp: new Float32Array(n * 3),
      edge,
      center: sph.center.clone(),
      radius: sph.radius + edge,
      cands: [],
      curC: new Float32Array(3),
    })
  }
  for (const j of jobs) addRec(j, true)
  for (const j of coreJobs) addRec(j, false)
  if (!recs.length) return null

  /* ---- 候选对: 只解"附近"的瓣, 远的两片没有接触的可能 ----
   * 每个花瓣最多挂 6 个邻瓣, 每个采样点缓存它在邻瓣网格上的最近点索引 (每帧只做局部精修),
   * 这样每帧的计算量是 花瓣数 × 采样点 × 邻居数 × 5 次距离, 千级而不是百万级。
   */
  for (let a = 0; a < recs.length; a++) {
    const A = recs[a]
    const scored = []
    for (let b = 0; b < recs.length; b++) {
      if (a === b) continue
      const B = recs[b]
      // 包围球粗筛: 留两倍网格间距的余量 (网格是粗采样的, 球要放大)
      if (A.center.distanceTo(B.center) > A.radius + B.radius + A.edge * 2.5) continue
      let minD = Infinity
      for (let i = 0; i < A.n; i++) {
        for (let j = 0; j < B.n; j++) {
          const dx = A.rest[i * 3] - B.rest[j * 3]
          const dy = A.rest[i * 3 + 1] - B.rest[j * 3 + 1]
          const dz = A.rest[i * 3 + 2] - B.rest[j * 3 + 2]
          const d2 = dx * dx + dy * dy + dz * dz
          if (d2 < minD) minD = d2
        }
      }
      if (minD < Math.pow(A.edge * 6, 2)) scored.push({ b, d: minD })
    }
    scored.sort((p, q) => p.d - q.d)
    for (const s of scored.slice(0, 6)) {
      const B = recs[s.b]
      const near = new Int32Array(A.n)
      // 静姿势下的"内外侧": 运行时被压到穿透时, 靠这个符号决定往哪边让。
      // 用当帧 d 的符号是不行的 —— 两片中面重合时 d≈0, 符号每帧翻转, 就会互相顶着抖。
      const side = new Int8Array(A.n)
      for (let i = 0; i < A.n; i++) {
        let best = 0
        let bd = Infinity
        for (let j = 0; j < B.n; j++) {
          const dx = A.rest[i * 3] - B.rest[j * 3]
          const dy = A.rest[i * 3 + 1] - B.rest[j * 3 + 1]
          const dz = A.rest[i * 3 + 2] - B.rest[j * 3 + 2]
          const d2 = dx * dx + dy * dy + dz * dz
          if (d2 < bd) {
            bd = d2
            best = j
          }
        }
        near[i] = best
        const d0 =
          (A.rest[i * 3] - B.rest[best * 3]) * B.nrm[best * 3] +
          (A.rest[i * 3 + 1] - B.rest[best * 3 + 1]) * B.nrm[best * 3 + 1] +
          (A.rest[i * 3 + 2] - B.rest[best * 3 + 2]) * B.nrm[best * 3 + 2]
        // |d0| 太小说明静姿势就是"贴着"的, 符号不可信 → 0, 运行时退回按径向让开
        side[i] = Math.abs(d0) > 0.0015 ? (d0 > 0 ? 1 : -1) : 0
      }
      A.cands.push({ b: s.b, near, side })
    }
  }

  /* ---- 位移场纹理 ----
   * 每片花瓣占 nv 行, 每行 nu 列。x 方向交给硬件的线性插值 (同一行内 = 沿 u),
   * y 方向在着色器里取相邻两行再手插值 —— 这样横向永远不会跨到别的花瓣的行上。
   */
  const NU = recs[0].nu
  const NV = recs[0].nv
  let maxRow = 0
  for (const r of recs) if (r.row > maxRow) maxRow = r.row
  const ROWS = maxRow + 1
  const H = ROWS * NV
  const data = new Uint16Array(NU * H * 4)
  const tex = new THREE.DataTexture(data, NU, H, THREE.RGBAFormat, THREE.HalfFloatType)
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.wrapS = THREE.ClampToEdgeWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  tex.generateMipmaps = false
  tex.needsUpdate = true

  const toHalf = THREE.DataUtils.toHalfFloat
  const stats = { worst: 0, pairs: 0, samples: 0, ms: 0, at: null, byV: new Float32Array(NV) }
  let acc = 0
  let enabled = true

  const byRow = new Array(ROWS).fill(null)
  for (const r of recs) if (r.row >= 0) byRow[r.row] = r

  function updateDef(rec, openAmt) {
    const ang = openAmt * rec.openW
    const d = rec.def
    const s = rec.rest
    let cx = 0
    let cy = 0
    let cz = 0
    for (let i = 0; i < rec.n; i++) {
      hingeX(s[i * 3], s[i * 3 + 1], s[i * 3 + 2], ang, hingeK, out)
      d[i * 3] = out[0]
      d[i * 3 + 1] = out[1]
      d[i * 3 + 2] = out[2]
      cx += out[0]
      cy += out[1]
      cz += out[2]
    }
    // 当前姿态下的粗筛中心: 一一对粗筛只在"两片当前的球"相交时才做精确三角形搜索
    rec.curC[0] = cx / rec.n
    rec.curC[1] = cy / rec.n
    rec.curC[2] = cz / rec.n
  }

  /** 单次接触计算 (不写纹理): 返回该花瓣的最大侵入深度 */
  function accumulate(A, openAmt, strength, maxPush, collect) {
    const t = A.target
    t.fill(0)
    let worst = 0
    let hits = 0
    let worstI = 0
    let worstB = -1
    let worstD = 0
    let worstR = 0
    let worstQy = 0
    let sumD = 0
    let cntD = 0
    for (let i = 0; i < A.n; i++) {
      const qx = A.def[i * 3] + A.state[i * 3]
      const qy = A.def[i * 3 + 1] + A.state[i * 3 + 1]
      const qz = A.def[i * 3 + 2] + A.state[i * 3 + 2]
      let bestDepth = 0
      let bx = 0
      let by = 0
      let bz = 0
      let curB = -1
      let curD = 0
      for (let c = 0; c < A.cands.length; c++) {
        const cd = A.cands[c]
        const B = recs[cd.b]
        const near = cd.near
        // 当前姿态粗筛: 两片的动态包围球不相交就一定没有接触 (省掉绝大多数三角形搜索)
        const cdx = A.curC[0] - B.curC[0]
        const cdy = A.curC[1] - B.curC[1]
        const cdz = A.curC[2] - B.curC[2]
        const rr2 = A.radius + B.radius
        if (cdx * cdx + cdy * cdy + cdz * cdz > rr2 * rr2) continue
        /* 精确最近点: 在 B 的代理网格上找"到 q 最近的那个三角形"。
         * 之前是"取最近顶点 + 顶点切平面" —— 5×7 的网格间距有 7cm 量级,
         * 拿 7cm 外的顶点切平面去判 8mm 的接触, 得到的距离纯粹是噪声
         * (实测不管几何怎么改, "侵入量"都恒定等于 gap, 就是这个原因)。
         * 现在按真实三角面求最近点 + 重心插值法线/半厚度。
         */
        const seed = near[i]
        const sa = seed % B.nu
        const sb = (seed - sa) / B.nu
        let bd = Infinity
        let bw0 = 0
        let bw1 = 0
        let bw2 = 0
        let bI0 = 0
        let bI1 = 0
        let bI2 = 0
        for (let pass = 0; pass < 2; pass++) {
          // pass 0: 只查种子所在的那一格 (命中内部就够, 绝大多数点都是这种情况)
          for (let db = 0; db >= -1; db--) {
            if (pass === 1 && db === 0) continue
            const b0 = sb + db
            if (b0 < 0 || b0 >= B.nv - 1) continue
            for (let da = 0; da >= -1; da--) {
              if (pass === 1 && da === 0) continue
              const a0 = sa + da
              if (a0 < 0 || a0 >= B.nu - 1) continue
              const i00 = b0 * B.nu + a0
              const i10 = i00 + 1
              const i01 = i00 + B.nu
              const i11 = i01 + 1
              for (let t = 0; t < 2; t++) {
                const t0 = t === 0 ? i00 : i00
                const t1 = t === 0 ? i10 : i11
                const t2 = t === 0 ? i11 : i01
                closestTri(
                  qx, qy, qz,
                  B.def[t0 * 3] + B.state[t0 * 3], B.def[t0 * 3 + 1] + B.state[t0 * 3 + 1], B.def[t0 * 3 + 2] + B.state[t0 * 3 + 2],
                  B.def[t1 * 3] + B.state[t1 * 3], B.def[t1 * 3 + 1] + B.state[t1 * 3 + 1], B.def[t1 * 3 + 2] + B.state[t1 * 3 + 2],
                  B.def[t2 * 3] + B.state[t2 * 3], B.def[t2 * 3 + 1] + B.state[t2 * 3 + 1], B.def[t2 * 3 + 2] + B.state[t2 * 3 + 2],
                )
                if (triD2 < bd) {
                  bd = triD2
                  bw0 = triW0
                  bw1 = triW1
                  bw2 = triW2
                  bI0 = t0
                  bI1 = t1
                  bI2 = t2
                }
              }
            }
          }
          // 最近点落在格内 → 不用再翻邻居格
          if (bw0 > 0.06 && bw1 > 0.06 && bw2 > 0.06) break
        }
        if (!isFinite(bd)) continue
        // 种子跟着走, 下一帧还在附近
        near[i] = bw0 >= bw1 && bw0 >= bw2 ? bI0 : bw1 >= bw2 ? bI1 : bI2
        const sx = bw0 * (B.def[bI0 * 3] + B.state[bI0 * 3]) + bw1 * (B.def[bI1 * 3] + B.state[bI1 * 3]) + bw2 * (B.def[bI2 * 3] + B.state[bI2 * 3])
        const sy = bw0 * (B.def[bI0 * 3 + 1] + B.state[bI0 * 3 + 1]) + bw1 * (B.def[bI1 * 3 + 1] + B.state[bI1 * 3 + 1]) + bw2 * (B.def[bI2 * 3 + 1] + B.state[bI2 * 3 + 1])
        const sz = bw0 * (B.def[bI0 * 3 + 2] + B.state[bI0 * 3 + 2]) + bw1 * (B.def[bI1 * 3 + 2] + B.state[bI1 * 3 + 2]) + bw2 * (B.def[bI2 * 3 + 2] + B.state[bI2 * 3 + 2])
        let nx = bw0 * B.nrm[bI0 * 3] + bw1 * B.nrm[bI1 * 3] + bw2 * B.nrm[bI2 * 3]
        let ny = bw0 * B.nrm[bI0 * 3 + 1] + bw1 * B.nrm[bI1 * 3 + 1] + bw2 * B.nrm[bI2 * 3 + 1]
        let nz = bw0 * B.nrm[bI0 * 3 + 2] + bw1 * B.nrm[bI1 * 3 + 2] + bw2 * B.nrm[bI2 * 3 + 2]
        const nl = Math.hypot(nx, ny, nz) || 1
        nx /= nl
        ny /= nl
        nz /= nl
        const halfB = bw0 * B.half[bI0] + bw1 * B.half[bI1] + bw2 * B.half[bI2]
        const gap = A.half[i] + halfB
        if (bd > gap * gap * 9) continue
        const dx = qx - sx
        const dy = qy - sy
        const dz = qz - sz
        const d = dx * nx + dy * ny + dz * nz
        const ad = Math.abs(d)
        if (ad >= gap) continue
        // 谁在外谁让: 只把"径向更外"的那一片往外推。两片互推会各自顶进下一个邻居,
        // 六个邻居互相顶 = 死结 (实测位移卡在 3mm, 侵入量纹丝不动)。
        // 只让外侧的走, 约束就变成单调的: 外圈让给更外圈, 与真实花瓣的叠压顺序一致。
        const rA2 = qx * qx + qz * qz
        const rB2 = sx * sx + sz * sz
        if (rA2 <= rB2 + 1e-8) continue
        const depth = gap - ad
        if (depth > bestDepth) {
          bestDepth = depth
          const rr = Math.sqrt(rA2)
          if (rr > 1e-4) {
            bx = qx / rr
            by = 0
            bz = qz / rr
          } else {
            bx = nx
            by = ny
            bz = nz
          }
          curB = cd.b
          curD = d
        }
      }
      if (bestDepth > 0.00005) {
        hits++
        if (bestDepth > worst) {
          worst = bestDepth
          worstI = i
          worstB = curB
          worstD = curD
          worstR = Math.hypot(qx, qz)
          worstQy = qy
        }
        const m = Math.min(bestDepth, maxPush) * A.pin[i] * strength
        t[i * 3] = bx * m
        t[i * 3 + 1] = by * m
        t[i * 3 + 2] = bz * m
        if (collect) {
          sumD += bestDepth
          cntD++
          const vi = Math.floor(i / A.nu)
          if (bestDepth > collect.byV[vi]) collect.byV[vi] = bestDepth
        }
      }
    }
    if (collect) {
      if (worst > collect.worst) {
        collect.worst = worst
        collect.at = { row: A.row, v: Math.floor(worstI / A.nu), i: worstI, b: worstB, dMM: +(worstD * 1000).toFixed(2), rMM: +(worstR * 1000).toFixed(1), yMM: +(worstQy * 1000).toFixed(1), halfMM: +(A.half[worstI] * 1000).toFixed(2) }
      }
      collect.samples += hits
      collect.sum += sumD
      collect.cnt += cntD
      if (hits) collect.pairs++
    }
    return worst
  }

  /** 位移场平滑: 把"点状顶开"抹成整片的弯 —— 这才是形变, 否则瓣上会鼓出一个个包 */
  function smoothTarget(rec, passes) {
    const { nu, nv, target: t } = rec
    const tmp = rec.tmp
    for (let p = 0; p < passes; p++) {
      tmp.set(t)
      for (let b = 0; b < nv; b++) {
        for (let a = 0; a < nu; a++) {
          const i = b * nu + a
          let sx = t[i * 3] * 0.4
          let sy = t[i * 3 + 1] * 0.4
          let sz = t[i * 3 + 2] * 0.4
          let w = 0.4
          if (a > 0) {
            sx += t[(i - 1) * 3] * 0.15
            sy += t[(i - 1) * 3 + 1] * 0.15
            sz += t[(i - 1) * 3 + 2] * 0.15
            w += 0.15
          }
          if (a < nu - 1) {
            sx += t[(i + 1) * 3] * 0.15
            sy += t[(i + 1) * 3 + 1] * 0.15
            sz += t[(i + 1) * 3 + 2] * 0.15
            w += 0.15
          }
          if (b > 0) {
            sx += t[(i - nu) * 3] * 0.15
            sy += t[(i - nu) * 3 + 1] * 0.15
            sz += t[(i - nu) * 3 + 2] * 0.15
            w += 0.15
          }
          if (b < nv - 1) {
            sx += t[(i + nu) * 3] * 0.15
            sy += t[(i + nu) * 3 + 1] * 0.15
            sz += t[(i + nu) * 3 + 2] * 0.15
            w += 0.15
          }
          tmp[i * 3] = sx / w
          tmp[i * 3 + 1] = sy / w
          tmp[i * 3 + 2] = sz / w
        }
      }
      t.set(tmp)
    }
  }

  function upload() {
    let dirty = false
    for (let row = 1; row < ROWS; row++) {
      const rec = byRow[row]
      for (let i = 0; i < NV * NU; i++) {
        const o = (row * NV * NU + i) * 4
        const sx = rec ? rec.state[i * 3] : 0
        const sy = rec ? rec.state[i * 3 + 1] : 0
        const sz = rec ? rec.state[i * 3 + 2] : 0
        data[o] = toHalf(sx)
        data[o + 1] = toHalf(sy)
        data[o + 2] = toHalf(sz)
        data[o + 3] = toHalf(0)
        if (sx || sy || sz) dirty = true
      }
    }
    tex.needsUpdate = true
  }

  let cursor = 0
  function solve(dt, opts2 = {}) {
    if (!enabled) return stats
    const openAmt = opts2.openAmt ?? 0
    const strength = opts2.strength ?? 1
    const maxPush = opts2.maxPush ?? 0.03
    const passes = opts2.smooth ?? 2
    const rate = opts2.rate ?? 16
    const warm = !!opts2.warmup
    // 30Hz 足够: 解算结果再经时间平滑, 60Hz 重算是白烧 CPU
    acc += dt
    if (!warm && acc < 1 / 32) return stats
    const kSm = warm ? 1 : 1 - Math.exp(-rate * Math.min(0.2, acc))
    acc = 0
    const t0 = performance.now()
    stats.worst = 0
    stats.pairs = 0
    stats.samples = 0
    stats.at = null
    stats.byV.fill(0)

    for (let a = 0; a < recs.length; a++) updateDef(recs[a], openAmt)
    /* 时间预算 + 轮转游标: 精确三角面搜索比"最近顶点"贵好几倍, 50 片一次算完要 ~20ms。
     * 花瓣之间是"慢慢让开"的过程, 不需要每帧把每一片都算完 ——
     * 每帧只花 ~5ms, 从上次停下的地方接着算, 几帧就把整朵花扫完一圈。
     * 位移还有时间平滑兜着, 轮转不会让画面看出"逐片更新"的痕迹。
     */
    const budgetEnd = warm ? Infinity : t0 + 5
    for (let k = 0; k < recs.length; k++) {
      const a = (cursor + k) % recs.length
      const A = recs[a]
      if (!A.mobile || !A.cands.length) continue
      if (performance.now() > budgetEnd && k > 0) {
        cursor = a
        break
      }
      accumulate(A, openAmt, strength, maxPush, stats)
      smoothTarget(A, passes)
      // 时间平滑: 位移场不能瞬间跳, 否则花瓣会"抖一下"
      for (let i = 0; i < A.n * 3; i++) A.state[i] += (A.target[i] - A.state[i]) * kSm
    }
    upload()
    stats.ms = performance.now() - t0
    return stats
  }

  /** 只测不写: 探针用 —— 报告当前姿态下的最大侵入深度 (单位 mm) */
  function measure(opts2 = {}) {
    const openAmt = opts2.openAmt ?? 0
    const out = { worst: 0, samples: 0, pairs: 0, at: null, sum: 0, cnt: 0, byV: new Float32Array(NV) }
    for (let a = 0; a < recs.length; a++) updateDef(recs[a], openAmt)
    for (let a = 0; a < recs.length; a++) {
      const A = recs[a]
      if (!A.cands.length) continue
      accumulate(A, openAmt, 1, 1e9, out)
    }
    let dispMM = 0
    for (const r of recs) {
      for (let i = 0; i < r.n; i++) {
        const m = Math.hypot(r.state[i * 3], r.state[i * 3 + 1], r.state[i * 3 + 2])
        if (m > dispMM) dispMM = m
      }
    }
    return {
      worst: out.worst * 1000,
      samples: out.samples,
      mean: out.cnt > 0 ? +((out.sum / out.cnt) * 1000).toFixed(2) : 0,
      cnt: out.cnt,
      at: out.at,
      disp: +(dispMM * 1000).toFixed(2),
      byV: Array.from(out.byV, (v) => +(v * 1000).toFixed(2)),
    }
  }

  return {
    recs,
    texture: tex,
    grid: { nu: NU, nv: NV },
    rows: ROWS,
    solve,
    measure,
    stats,
    setEnabled(v) {
      enabled = !!v
      return enabled
    },
    get enabled() {
      return enabled
    },
    reset() {
      for (const r of recs) {
        r.state.fill(0)
        r.target.fill(0)
      }
      upload()
    },
  }
}






