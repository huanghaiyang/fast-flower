/**
 * 光线追踪遮蔽烘焙 (Ray-traced AO)
 * ------------------------------------------------------------
 * WebGL2 没有硬件光追, 但"光追"本身不是硬件概念 —— 它就是对场景发射光线、
 * 和几何求交、看这条光线有没有被挡住。这里做的是**真正的光线求交**:
 *
 *   1. 每片花瓣在构建时被压成一个四边形代理 (两张三角形), 位置就是它在花头里的实际位置;
 *   2. 在花瓣上铺一张 nu×nv 的采样网格, 每个采样点沿法线半球发射 `rays` 条余弦加权光线
 *      —— 余弦权重意味着"天光从正上方来的概率更大", 这正是环境光遮蔽的物理定义;
 *   3. 光线和**所有**代理三角形做 Möller–Trumbore 求交 (跳过自己那片), 有交点 = 被挡住;
 *   4. 可见比例烘进顶点属性 aAO, 着色器直接拿它压环境光和主光。
 *
 * 为什么值得算: 花瓣层层叠压时, 越往里越暗, 而且这种暗是**有形状的** ——
 * 沿着花瓣的缝隙变暗、在瓣尖上淡出。以前用的"按层压暗"只能整层一起暗,
 * 所以花心永远是糊的一团, 这是程序化花朵最典型的假。
 *
 * 用代理四边形而不是真实三角形 (单朵 38 万面): 代理只有 54×2 = 108 个三角形,
 * 求交成本可以忽略, 而花瓣本身近似一张薄板, 遮挡关系几乎一致。
 */
import * as THREE from 'three'

/** 确定性伪随机: 同样的参数每次构建出同样的 AO, 不会一改滑杆就"重新随机" */
function makeRng(seed) {
  let s = (seed >>> 0) || 1
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

/**
 * 把每片花瓣的局部包围盒 (宽 wid × 长 len, 位于 y=0 平面) 经矩阵变换成世界四边形。
 * @param {Array<{matrix: THREE.Matrix4, len: number, wid: number}>} jobs
 * @returns {Array<THREE.Vector3[]>} 每个元素是 4 个角点 (逆时针)
 */
export function buildPetalQuads(jobs) {
  return jobs.map((j) => {
    const hw = j.wid * 0.5
    return [
      new THREE.Vector3(-hw, 0, 0),
      new THREE.Vector3(hw, 0, 0),
      new THREE.Vector3(hw, 0, j.len),
      new THREE.Vector3(-hw, 0, j.len),
    ].map((v) => v.applyMatrix4(j.matrix))
  })
}

/**
 * 对每片花瓣烘一张 AO 网格。
 *
 * @param {Array<{matrix: THREE.Matrix4, len: number, wid: number}>} jobs
 * @param {object} [opts]
 * @param {number} [opts.rays=6]   每个采样点的光线数
 * @param {number} [opts.nu=4]     横向采样数
 * @param {number} [opts.nv=6]     纵向采样数
 * @param {number} [opts.maxT=0.5] 光线最长距离 (世界单位, 1 ≈ 10cm); 超出算作"可见天空"
 * @param {number} [opts.seed=7]   随机种子
 * @param {THREE.Vector3} [opts.center] 花头中心, 用来决定法线朝外的一侧
 * @returns {Array<Float32Array>} 与 jobs 等长, 每个是 nu*nv 的可见度 (0..1)
 */
export function bakePetalAO(jobs, opts = {}) {
  const rays = Math.max(1, Math.round(Number(opts.rays ?? 6)) || 6)
  const nu = Math.max(2, opts.nu ?? 4)
  const nv = Math.max(2, opts.nv ?? 6)
  const maxT = opts.maxT ?? 0.5
  const rng = makeRng(opts.seed ?? 7)
  const center = opts.center ?? new THREE.Vector3(0, 0, 0)

  const quads = buildPetalQuads(jobs)

  // 扁平化三角形表: [ax,ay,az, bx,by,bz, cx,cy,cz, owner] × n, 用普通数组做求交最快
  const tri = []
  for (let i = 0; i < quads.length; i++) {
    const q = quads[i]
    tri.push(q[0], q[1], q[2], i)
    tri.push(q[0], q[2], q[3], i)
  }
  const triCount = tri.length / 4

  // 单条光线求交: 命中返回 true
  function occluded(ox, oy, oz, dx, dy, dz, self) {
    for (let t = 0; t < triCount; t++) {
      const b = t * 4
      const a = tri[b]
      const bb = tri[b + 1]
      const c = tri[b + 2]
      const owner = tri[b + 3]
      if (owner === self) continue
      // 跳过明显太远的三角形: 先做一次球心粗筛 (用三角形第一个顶点 + 保守半径)
      const ax = a.x, ay = a.y, az = a.z
      const e1x = bb.x - ax, e1y = bb.y - ay, e1z = bb.z - az
      const e2x = c.x - ax, e2y = c.y - ay, e2z = c.z - az
      // 射线-三角形: Möller–Trumbore (双面)
      const px = dy * e2z - dz * e2y
      const py = dz * e2x - dx * e2z
      const pz = dx * e2y - dy * e2x
      const det = e1x * px + e1y * py + e1z * pz
      if (Math.abs(det) < 1e-9) continue
      const inv = 1 / det
      const tx = ox - ax, ty = oy - ay, tz = oz - az
      const u = (tx * px + ty * py + tz * pz) * inv
      if (u < 0 || u > 1) continue
      const qx = ty * e1z - tz * e1y
      const qy = tz * e1x - tx * e1z
      const qz = tx * e1y - ty * e1x
      const v = (dx * qx + dy * qy + dz * qz) * inv
      if (v < 0 || u + v > 1) continue
      const dist = (e2x * qx + e2y * qy + e2z * qz) * inv
      if (dist > 1e-4 && dist < maxT) return true
    }
    return false
  }

  const out = []
  for (let i = 0; i < quads.length; i++) {
    const q = quads[i]
    // 四边形法线, 翻到背离花头中心的一侧: 花瓣是双面的, AO 必须按"朝外的那面"算
    const n = new THREE.Vector3()
      .subVectors(q[1], q[0])
      .cross(new THREE.Vector3().subVectors(q[3], q[0]))
      .normalize()
    const mid = new THREE.Vector3()
      .add(q[0])
      .add(q[1])
      .add(q[2])
      .add(q[3])
      .multiplyScalar(0.25)
    if (n.dot(new THREE.Vector3().subVectors(mid, center)) < 0) n.negate()

    // 法线正交基
    const t1 = new THREE.Vector3(1, 0, 0)
    if (Math.abs(n.x) > 0.9) t1.set(0, 1, 0)
    t1.crossVectors(n, t1).normalize()
    const t2 = new THREE.Vector3().crossVectors(n, t1).normalize()

    const grid = new Float32Array(nu * nv)
    for (let b = 0; b < nv; b++) {
      for (let a = 0; a < nu; a++) {
        const fu = (a + 0.5) / nu
        const fv = (b + 0.5) / nv
        // 四边形双线性插值 (q0 基线, q1 横向, q3 纵向)
        const p = q[0].clone()
        p.addScaledVector(new THREE.Vector3().subVectors(q[1], q[0]), fu)
        p.addScaledVector(new THREE.Vector3().subVectors(q[3], q[0]), fv)

        // 采样点沿法线抬一点, 避免和自己所在平面擦出假自遮挡
        const ox = p.x + n.x * 0.004
        const oy = p.y + n.y * 0.004
        const oz = p.z + n.z * 0.004

        let hit = 0
        for (let r = 0; r < rays; r++) {
          // 余弦加权半球采样
          const r1 = rng()
          const r2 = rng()
          const rad = Math.sqrt(r1)
          const phi = 2 * Math.PI * r2
          const cx = rad * Math.cos(phi)
          const cy = rad * Math.sin(phi)
          const cz = Math.sqrt(Math.max(0, 1 - r1))
          const dx = t1.x * cx + t2.x * cy + n.x * cz
          const dy = t1.y * cx + t2.y * cy + n.y * cz
          const dz = t1.z * cx + t2.z * cy + n.z * cz
          if (occluded(ox, oy, oz, dx, dy, dz, i)) hit++
        }
        grid[b * nu + a] = 1 - hit / rays
      }
    }
    out.push(grid)
  }
  return out
}

/**
 * 按顶点在花瓣局部坐标里的位置, 从 AO 网格做双线性采样。
 * @param {Float32Array} grid bakePetalAO 的单片结果
 * @param {number} nu @param {number} nv
 * @param {number} x 顶点局部 x
 * @param {number} z 顶点局部 z
 * @param {number} wid 花瓣宽 @param {number} len 花瓣长
 */
export function sampleAO(grid, nu, nv, x, z, wid, len) {
  const u = Math.min(0.9999, Math.max(0, x / Math.max(1e-6, wid) + 0.5))
  const v = Math.min(0.9999, Math.max(0, z / Math.max(1e-6, len)))
  const fx = u * nu - 0.5
  const fy = v * nv - 0.5
  const x0 = Math.max(0, Math.min(nu - 1, Math.floor(fx)))
  const y0 = Math.max(0, Math.min(nv - 1, Math.floor(fy)))
  const x1 = Math.min(nu - 1, x0 + 1)
  const y1 = Math.min(nv - 1, y0 + 1)
  const tx = Math.min(1, Math.max(0, fx - x0))
  const ty = Math.min(1, Math.max(0, fy - y0))
  const a = grid[y0 * nu + x0] * (1 - tx) + grid[y0 * nu + x1] * tx
  const b = grid[y1 * nu + x0] * (1 - tx) + grid[y1 * nu + x1] * tx
  return a * (1 - ty) + b * ty
}