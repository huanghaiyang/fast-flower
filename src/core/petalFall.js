/**
 * 落瓣系统
 * ------------------------------------------------------------
 * 掉下来的花瓣是一个 InstancedMesh: 一片薄壳几何 + 每帧写实例矩阵, 一次 draw call。
 * 物理很简单, 但按"花瓣"而不是"石子"来调:
 *   - 重力 + 强空气阻力 (薄片下落终速很低, 约 0.4~0.8 m/s)
 *   - 横向飘摆: 用每片自己的相位做 sin 摆, 才会像纸片一样左右荡着落
 *   - 翻滚: 三轴角速度不同, 视觉上才不是"平着贴下去"
 *   - 落地/超时后缩小消失, 不做淡出 (实例化材质没法逐实例改透明度)
 */
import * as THREE from 'three'

const MAX = 180

/** 一片薄壳: 瓣爪收窄 → 中段最宽 → 瓣尖收拢并反卷, 顶点色按 瓣基→瓣尖 渐变 */
function buildPetalCard() {
  const nu = 8
  const nv = 14
  const w = 0.098
  const len = 0.185
  const pos = []
  const col = []
  const idx = []
  const uv = []
  const nrm = []

  for (let j = 0; j <= nv; j++) {
    const v = j / nv
    // 宽度曲线: 基部收成瓣爪 → 中后段最宽 → 瓣尖收成尖
    const wid = 0.32 + 0.92 * Math.pow(Math.sin(Math.PI * Math.pow(v, 1.25)), 0.6)
    const tipCut = 1 - Math.pow(Math.max(0, v - 0.8) / 0.2, 1.1) * 0.93
    for (let i = 0; i <= nu; i++) {
      const u = i / nu
      const s = (u - 0.5) * 2
      const x = s * w * wid * tipCut
      const z = v * len
      // 纵向弓起 + 横向杯状(中线略凹) + 瓣尖反卷 + 边缘轻微波浪
      const y = 0.032 * Math.sin(Math.PI * v)
        - 0.026 * s * s * (0.35 + v)
        + 0.017 * Math.pow(Math.max(0, v - 0.72) / 0.28, 2)
        + 0.0045 * Math.sin(s * 3.1) * (0.3 + v)
      pos.push(x, y, z)
      uv.push(u, v)
      nrm.push(0, 1, 0)
      col.push(1, 1, 1)
    }
  }
  const dims = { nu, nv }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i
      const b = a + 1
      const c = a + nu + 1
      const d = c + 1
      idx.push(a, c, b, b, c, d)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  g.userData.dims = dims
  return g
}

export function createPetalFall() {
  const geo = buildPetalCard()
  const mat = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.68,
    metalness: 0.0,
    sheen: 0.12,
    sheenColor: new THREE.Color('#ffc9d8'),
    sheenRoughness: 0.55,
    flatShading: false,
  })
  const mesh = new THREE.InstancedMesh(geo, mat, MAX)
  mesh.name = 'FallingPetals'
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  mesh.frustumCulled = false
  mesh.count = 0
  mesh.castShadow = false
  // 每片一个亮度/色偏系数, 避免几十片花瓣颜色一模一样 (instanceColor 与顶点色相乘)
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3).fill(1), 3)

  const list = []
  const m4 = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const eul = new THREE.Euler()
  const scl = new THREE.Vector3(1, 1, 1)
  const vec = new THREE.Vector3()
  const baseCol = new THREE.Color('#c4245a')
  const tipCol = new THREE.Color('#ff8fb4')

  let acc = 0

  /** 顶点色 = 瓣基色 → 瓣尖色; 行 stride 必须等于 (nu+1), 否则会写错顶点变成粉白条纹 */
  function setColors(base, tip) {
    baseCol.setStyle(base)
    tipCol.setStyle(tip)
    const c = geo.attributes.color
    const { nu, nv } = geo.userData.dims
    const stride = nu + 1
    // 瓣尖不要用花头的"最亮色", 先往瓣基色拉回来, 否则单层花瓣被标准材质打光后偏粉白
    const tipMix = tipCol.clone().lerp(baseCol, 0.5)
    for (let j = 0; j <= nv; j++) {
      const v = j / nv
      const col = baseCol.clone().lerp(tipMix, Math.pow(v, 1.1)).multiplyScalar(0.66)
      for (let i = 0; i <= nu; i++) {
        const k = (j * stride + i) * 3
        c.array[k] = col.r
        c.array[k + 1] = col.g
        c.array[k + 2] = col.b
      }
    }
    c.needsUpdate = true
  }

  /** 从花头某点甩出一片 */
  function spawn(origin, spread, outward, life, speed = 0.16) {
    if (list.length >= MAX) return
    const dir = new THREE.Vector3(
      Math.random() - 0.5,
      Math.random() * 0.7 - 0.15,
      Math.random() - 0.5,
    ).normalize()
    list.push({
      p: new THREE.Vector3(
        origin.x + dir.x * spread * Math.random(),
        origin.y + (Math.random() - 0.3) * spread * 0.6,
        origin.z + dir.z * spread * Math.random(),
      ),
      v: dir.clone().multiplyScalar(speed).addScaledVector(outward, 0.08 + Math.random() * 0.1),
      rot: new THREE.Euler(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28),
      spin: new THREE.Vector3(
        (Math.random() - 0.5) * 3.2,
        (Math.random() - 0.5) * 2.6,
        (Math.random() - 0.5) * 3.2,
      ),
      phase: Math.random() * 6.28,
      life: 0,
      maxLife: life * (0.7 + Math.random() * 0.6),
      scale: 0.85 + Math.random() * 0.45,
      widthK: 0.82 + Math.random() * 0.4,
      wob: 0.5 + Math.random() * 0.8,
      tint: 0.82 + Math.random() * 0.26,
      tintB: 0.94 + Math.random() * 0.12,
      landed: false,
    })
  }

  /**
   * @param dt 秒
   * @param opts { windVec: Vector3, windSpeed: number, groundY: number, gravity: number }
   */
  function update(dt, opts) {
    const g = opts.gravity ?? 3.2
    const wind = opts.windVec || vec.set(0, 0, 0)
    const windK = opts.windSpeed ?? 0

    for (let i = list.length - 1; i >= 0; i--) {
      const f = list[i]
      f.life += dt

      // 重力 + 强阻力: 薄片终速很低, 不会像石头一样砸下来
      f.v.y -= g * dt
      const drag = Math.min(0.94, 4.2 * dt)
      f.v.multiplyScalar(1 - drag)

      // 横向飘摆: 每片自己一个相位, 才像纸片左右荡
      f.phase += dt * (1.4 + f.spin.y * 0.2)
      const flutter = Math.sin(f.phase) * 0.22
      f.v.x += (wind.x * 0.55 + flutter) * windK * dt * 2.2
      f.v.z += (wind.z * 0.55 + Math.cos(f.phase * 1.3) * 0.16) * windK * dt * 2.2
      f.v.y += Math.sin(f.phase * 1.7) * 0.12 * dt

      f.p.addScaledVector(f.v, dt)

      // 翻滚
      f.rot.x += f.spin.x * dt
      f.rot.y += f.spin.y * dt
      f.rot.z += f.spin.z * dt
      // 进入终速区之后转速降下来 (空气托着, 不再翻得那么快)
      f.spin.multiplyScalar(1 - Math.min(0.5, dt * 0.55))

      // 落地: 贴地停住并缩小
      if (f.p.y <= (opts.groundY ?? 0.01)) {
        f.p.y = opts.groundY ?? 0.01
        f.landed = true
        f.v.set(0, 0, 0)
        f.spin.set(0, 0, 0)
        f.rot.x = -Math.PI / 2
      }

      // 超时或落地一段时间后缩小消失
      const fadeStart = f.maxLife * 0.75
      let k = 1
      if (f.landed) k = Math.max(0, 1 - (f.life - fadeStart) / Math.max(0.001, f.maxLife * 0.25))
      else if (f.life > fadeStart) k = Math.max(0, 1 - (f.life - fadeStart) / Math.max(0.001, f.maxLife * 0.25))
      f.scaleK = k

      if (f.life > f.maxLife || (f.landed && k <= 0.01)) {
        list.splice(i, 1)
      }
    }

    // 写实例矩阵
    mesh.count = list.length
    for (let i = 0; i < list.length; i++) {
      const f = list[i]
      eul.set(
        f.landed ? f.rot.x : f.rot.x + Math.sin(f.phase * 1.6) * 0.55 * f.wob,
        f.rot.y + Math.sin(f.phase * 0.8) * 0.25,
        f.landed ? f.rot.z : f.rot.z + Math.cos(f.phase * 1.2) * 0.42 * f.wob,
      )
      q.setFromEuler(eul)
      const s = f.scale * (f.scaleK ?? 1)
      scl.set(s * f.widthK, s, s)
      m4.compose(f.p, q, scl)
      mesh.setMatrixAt(i, m4)
      const t = f.tint ?? 1
      const ca = mesh.instanceColor.array
      ca[i * 3] = t
      ca[i * 3 + 1] = t * 0.97
      ca[i * 3 + 2] = t * (f.tintB ?? 1)
    }
    mesh.instanceMatrix.needsUpdate = true
    mesh.instanceColor.needsUpdate = true
  }

  /** 按频率累积生成 */
  function emit(dt, rate, origin, spread, outward, life) {
    acc += dt * rate
    while (acc >= 1) {
      acc -= 1
      spawn(origin, spread, outward, life)
    }
  }

  function clear() {
    list.length = 0
    mesh.count = 0
  }

  setColors('#c4245a', '#ff8fb4')

  return { mesh, update, emit, spawn, clear, setColors, get count() { return list.length } }
}