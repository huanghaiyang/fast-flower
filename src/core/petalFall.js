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
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))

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
      // 杯子要收得深: 落瓣是一张薄卡, 太平了在屏幕上就是一块硬纸板
      const y = 0.032 * Math.sin(Math.PI * v)
        - 0.042 * s * s * (0.35 + v)
        + 0.022 * Math.pow(Math.max(0, v - 0.72) / 0.28, 2)
        + 0.0065 * Math.sin(s * 3.1) * (0.3 + v)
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
    roughness: 0.78,
    metalness: 0.0,
    sheen: 0.22,
    sheenColor: new THREE.Color('#ffc9d8'),
    sheenRoughness: 0.6,
    flatShading: false,
    // 薄瓣对光: 一点点透明, 边缘就不会像塑料片
    transparent: true,
    opacity: 0.95,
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
  const Q2 = new THREE.Quaternion()
  // 落地姿态: 瓣面朝上平躺
  const FLAT = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0))
  const UP = new THREE.Vector3(0, 1, 0)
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

      // 落地之后就完全冻住 (不再积分): 否则重力会把它一路按到地面以下
      if (!f.landed) {
      // 重力 + 强阻力: 薄片终速很低, 不会像石头一样砸下来
      f.v.y -= g * dt
      const drag = Math.min(0.94, 4.2 * dt)
      f.v.multiplyScalar(1 - drag)

      // 横向飘摆: 每片自己一个相位, 才像纸片左右荡
      f.phase += dt * (1.4 + (f.spin ? f.spin.y : f.spinAng * 0.4) * 0.2)
      const flutter = Math.sin(f.phase) * 0.22
      f.v.x += (wind.x * 0.55 + flutter) * windK * dt * 2.2
      f.v.z += (wind.z * 0.55 + Math.cos(f.phase * 1.3) * 0.16) * windK * dt * 2.2
      f.v.y += Math.sin(f.phase * 1.7) * 0.12 * dt

      f.p.addScaledVector(f.v, dt)

      // 翻滚
      if (f.q0) {
        // 从花上摘下来的那片: 角度从 0 开始累加, 起步姿态就是它在花上的姿态,
        // 不会有"啪一下换个角度"的跳变
        f.spinAng += dt * (1.0 + (f.spinAxis.length() - 0.6) * 0.5)
        f.spinAxis.multiplyScalar(1 - Math.min(0.45, dt * 0.5))
      } else {
        f.rot.x += f.spin.x * dt
        f.rot.y += f.spin.y * dt
        f.rot.z += f.spin.z * dt
        // 进入终速区之后转速降下来 (空气托着, 不再翻得那么快)
        f.spin.multiplyScalar(1 - Math.min(0.5, dt * 0.55))
      }

      // 落地: 贴地停住并缩小
      if (f.p.y <= (opts.groundY ?? 0.01)) {
        const gy = opts.groundY ?? 0.01
        f.p.y = gy
        f.landed = true
        f.v.set(0, 0, 0)
        if (f.q0) f.spinAxis.set(0, 0, 0)
        else f.spin.set(0, 0, 0)
        if (!f.q0) f.rot.x = 0
        // 落地后往四周散开一点: 几十片全落在茎根同一个点上会堆成一坨, 看不出是"一片片掉下来的"
        const ang = Math.random() * Math.PI * 2
        const rr = 0.08 + Math.random() * 0.55
        f.p.x += Math.cos(ang) * rr
        f.p.z += Math.sin(ang) * rr
        f.p.y = gy + Math.random() * 0.004
        f.flatYaw = Math.random() * Math.PI * 2
        // 落地之后不用留太久: 地面上铺满 30 多片就没法看了, 2~3 秒收掉
        f.maxLife = Math.min(f.maxLife, f.life + 2.2 + Math.random() * 1.2)
      }
      } // end !landed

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
      const k = f.scaleK ?? 1
      if (f.q0) {
        // 摘下来的花瓣: 用自身四元数 × 自转; 落地后平躺
        if (f.landed) {
          // 卡片本来就是"躺在 XZ 平面"上的 (x=宽, z=长, y=起伏),
          // 所以落地只需要绕竖轴随机转一下; 千万别再绕 X 转 -90°, 那样花瓣会立起来
          q.setFromAxisAngle(UP, f.flatYaw ?? 0)
          scl.set(f.sx * k, f.sy * k, f.sz * k)
        } else {
          Q2.setFromAxisAngle(f.spinAxis.clone().normalize(), f.spinAng)
          q.copy(f.q0).multiply(Q2)
          scl.set(f.sx * k, f.sy * k, f.sz * k)
        }
        m4.compose(f.p, q, scl)
        mesh.setMatrixAt(i, m4)
      } else {
        eul.set(
          f.landed ? f.rot.x : f.rot.x + Math.sin(f.phase * 1.6) * 0.55 * f.wob,
          f.rot.y + Math.sin(f.phase * 0.8) * 0.25,
          f.landed ? f.rot.z : f.rot.z + Math.cos(f.phase * 1.2) * 0.42 * f.wob,
        )
        q.setFromEuler(eul)
        const s = f.scale * k
        scl.set(s * f.widthK, s, s)
        m4.compose(f.p, q, scl)
        mesh.setMatrixAt(i, m4)
      }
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

  /**
   * 从花头上"摘"下一片: 用这片花瓣构建时的真实位姿出生, 掉落的瞬间和留在花上的
   * 那片完全重合, 看不出是换了一个模型 —— 这是"一片一片掉"能成立的前提。
   * @param matrix 花瓣构建时的矩阵 (含缩放)
   * @param len/wid 花瓣实际长宽, 用来把卡片缩放到同一尺寸
   */
  function shedOne(matrix, len, wid, life = 9, world = null) {
    if (list.length >= MAX) return
    const p = new THREE.Vector3()
    const q0 = new THREE.Quaternion()
    const s = new THREE.Vector3()
    matrix.decompose(p, q0, s)
    // 花瓣矩阵是"相对花头"的, 花头在世界里还有位置/风摆 —— 不乘这一步,
    // 摘下来的花瓣会从花头上瞬移到地面附近, 看起来像凭空冒出。
    if (world) {
      const wq = new THREE.Quaternion()
      const ws = new THREE.Vector3()
      const wp = new THREE.Vector3()
      world.decompose(wp, wq, ws)
      p.applyMatrix4(world)
      q0.premultiply(wq)
    }
    // 卡片尺寸: 尺寸按"花瓣世界长度"折算, 再打 0.35 的折扣 ——
    // 花上那片是卷曲杯状的, 摊平之后视觉上会大一圈, 照原尺寸放出来能盖住半个画面。
    const sLen = Math.max(0.03, Math.abs(len))
    const sWid = Math.max(0.01, Math.abs(wid))
    const k = (sLen / 0.185) * 0.35
    const asp = clamp(sWid / sLen / 1.06, 0.5, 1.6)
    const sx = k * asp
    const sz = k
    const sy = (sx + sz) * 0.5
    list.push({
      p,
      v: new THREE.Vector3(
        (Math.random() - 0.5) * 0.05,
        -0.015 - Math.random() * 0.03,
        (Math.random() - 0.5) * 0.05,
      ),
      q0,
      spinAxis: new THREE.Vector3(
        (Math.random() - 0.5) * 2.4,
        (Math.random() - 0.5) * 2.0,
        (Math.random() - 0.5) * 2.4,
      ),
      spinAng: 0,
      phase: Math.random() * 6.28,
      life: 0,
      maxLife: life * (0.85 + Math.random() * 0.4),
      sx,
      sy,
      sz,
      wob: 0.35 + Math.random() * 0.5,
      tint: 0.9 + Math.random() * 0.2,
      tintB: 0.96 + Math.random() * 0.08,
      landed: false,
    })
  }

  function clear() {
    list.length = 0
    mesh.count = 0
  }

  setColors('#c4245a', '#ff8fb4')

  return {
    mesh,
    update,
    emit,
    spawn,
    shedOne,
    clear,
    setColors,
    get count() { return list.length },
  }
}
