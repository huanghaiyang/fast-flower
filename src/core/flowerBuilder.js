/**
 * 花朵组装器
 * ------------------------------------------------------------
 * 输入: 一份参数 + 一组材质 + 细分段数
 * 输出: 一个 THREE.Group (花瓣/萼片/花心/花茎/叶片/花苞) + 统计信息
 *
 * 分层逻辑 (玫瑰/牡丹这类重瓣花的"螺旋"来源):
 *   第 L 层 (0 = 最内) 的 t = L/(layers-1)
 *   - 张角 pitch 从内层小 → 外层大, 再乘开放度系数
 *   - 半径/高度沿花托从中心 → 边缘
 *   - 每层方位角错开黄金角 137.5°, 保证任意角度都不出现"对缝"
 *   - 每片花瓣再叠加尺度/张角/滚转/褶皱相位的随机量
 *
 * 性能: 每片花瓣单独生成 (逐瓣曲面不同) → 一次性 merge 成单个 BufferGeometry,
 * 最终每类部件只有 1 次 draw call。高画质下 ~100 片花瓣 ≈ 15 万顶点, 构建 ~30ms。
 */
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { Rng } from './rng.js'
import { buildPetalGeometry, buildLeafGeometry } from './petal.js'

/**
 * 给花瓣几何体挂一个"开合权重"顶点属性。
 * 顶点着色器按它决定这片瓣收拢时转多少: 内瓣(贴花心)转得少, 外瓣摆幅最大。
 * 属性值在整个几何体上是常数, 不做插值 —— 一片瓣必须整体刚性旋转, 否则会自我拧麻花。
 */
function tagOpenWeight(geo, w) {
  const n = geo.attributes.position.count
  const arr = new Float32Array(n).fill(w)
  geo.setAttribute('aOpenW', new THREE.BufferAttribute(arr, 1))
}
import { bakePetalAO, sampleAO } from './raytrace.js'
import { buildTaperedTube, paintGeometry, geometryStats } from './geometryUtils.js'

const TAU = Math.PI * 2
const GOLDEN = 2.399963229728653
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const lerp = (a, b, t) => a + (b - a) * t
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

const AO_NU = 4
const AO_NV = 6

/**
 * 光追遮蔽烘焙: 对每片花瓣发射光线求交, 把可见度写进顶点属性 aAO。
 * 这里刻意只做"遮蔽"(与光源方向无关), 直接光仍然走阴影贴图 ——
 * 两者职责分开, 换灯光时不用重烘。
 */
function bakeAOForJobs(jobs, flower, opts = {}) {
  const cfg = opts.ao || {}
  if (!jobs.length || cfg.enabled === false) return
  const headRadius = flower.headRadius ?? 0.1
  const grids = bakePetalAO(jobs, {
    rays: cfg.rays ?? 6,
    nu: AO_NU,
    nv: AO_NV,
    // 射线最远只看 4~5 个花头半径: 再远的遮挡对花瓣亮度没有意义, 白烧算力
    maxT: cfg.maxT ?? Math.max(0.25, headRadius * 4.5),
    center: new THREE.Vector3(0, (flower.headHeight ?? 0.2) * 0.55, 0),
    seed: 17,
  })
  for (let i = 0; i < jobs.length; i++) {
    const j = jobs[i]
    const grid = grids[i]
    const pos = j.geo.attributes.position
    const attr = j.geo.attributes.aAO
    if (!attr) continue
    for (let k = 0; k < pos.count; k++) {
      attr.array[k] = sampleAO(grid, AO_NU, AO_NV, pos.getX(k), pos.getZ(k), j.wid, j.len)
    }
    attr.needsUpdate = true
  }
}

function paletteFromMaterial(m) {
  return {
    baseColor: m.baseColor,
    midColor: m.midColor,
    tipColor: m.tipColor,
    gradMode: m.gradMode,
    gradPos: m.gradPos,
    throatColor: m.throatColor,
    leafColor: m.leafColor,
    leafTipColor: m.leafTipColor,
    stemColor: m.stemColor,
    centerColor: m.centerColor,
  }
}

/**
 * 组装一朵花头 (不含花茎/叶片), 局部原点在花托底部中心, 花朵朝 +Y。
 * @param {object} flower flower 参数
 * @param {object} petal  petal 参数
 * @param {object} center center 参数
 * @param {object} pal    调色板
 * @param {object} seg    {uSeg, vSeg}
 * @param {Rng} rng
 * @param {object} mats   材质集合
 * @param {object} [opts] {withCenter, petalsOnly, scale}
 */
/**
 * 花瓣穿模松弛
 * ------------------------------------------------------------
 * 花瓣都是薄壳体, 内层瓣尖刺进邻瓣, 两个曲面相交会切出一条笔直的硬边 —— 这是
 * "程序生成"最藏不住的破绽, 和曲面精度没关系, 再细也救不回来。
 *
 * 做法: 把每片花瓣近似成定向盒 (半宽 × 厚 × 长), 检查内侧花瓣的中心线是否落进
 * 外侧花瓣的盒子; 落进去就沿被侵入面的法线把外侧那片让开, 距离 = 侵入深度。
 * 迭代几轮, 像插花时一片片把花瓣理顺。只推数组靠后的那片 —— 花由内向外开,
 * 内层定住外围的走向。
 */
function relaxPetalCollisions(jobs, { iterations = 3, thickness = 0.0085, maxStep = 0.0065 } = {}) {
  const n = jobs.length
  if (n < 2) return 0
  // 盒子厚度取真实厚度的 1.8 倍: 贴着表面擦过去的瓣不算穿插, 留一点容差
  const ht = Math.max(thickness * 1.8, 0.004)
  const samples = [0.18, 0.42, 0.66, 0.9]
  const p = new THREE.Vector3()
  const out = new THREE.Vector3()
  let moved = 0

  for (let it = 0; it < iterations; it++) {
    for (const j of jobs) {
      j.inv = new THREE.Matrix4().copy(j.matrix).invert()
      j.nrm = new THREE.Vector3().setFromMatrixColumn(j.matrix, 1).normalize()
      j.halfW = j.wid * 0.5
    }
    for (let a = 0; a < n; a++) {
      const A = jobs[a]
      for (let b = a + 1; b < n; b++) {
        const B = jobs[b]
        let depth = 0
        let sign = 0
        for (let k = 0; k < samples.length; k++) {
          p.set(0, 0, A.len * samples[k]).applyMatrix4(A.matrix).applyMatrix4(B.inv)
          if (Math.abs(p.x) > B.halfW || p.z < 0 || p.z > B.len) continue
          if (Math.abs(p.y) >= ht) continue
          const d = ht - Math.abs(p.y)
          if (d > depth) {
            depth = d
            sign = p.y >= 0 ? -1 : 1 // 往远离侵入点的一侧让开
          }
        }
        if (depth > 0) {
          out.copy(B.nrm).multiplyScalar(sign * Math.min(depth * 0.9, maxStep))
          B.matrix.premultiply(new THREE.Matrix4().makeTranslation(out.x, out.y, out.z))
          B.inv.copy(B.matrix).invert()
          B.nrm.setFromMatrixColumn(B.matrix, 1).normalize()
          moved++
        }
      }
    }
  }
  return moved
}

function buildHead(flower, petal, center, pal, seg, rng, mats, opts = {}) {
  const head = new THREE.Group()
  head.name = 'FlowerHead'
  const S = opts.scale ?? flower.size ?? 1
  head.scale.setScalar(S)

  const layers = Math.max(1, Math.round(flower.layers))
  const basePer = Math.max(1, Math.round(flower.petalsPerLayer))
  const open = clamp(flower.open, 0, 1)
  const openFactor = 0.16 + 0.84 * open
  const petalGeos = []
  // 光追遮蔽用: 每片花瓣的几何 + 它的组装矩阵 + 局部尺寸 (AO 要在局部坐标里采样)
  const petalJobs = []
  let petalCount = 0

  // 花心内卷: 一圈窄而向内合拢的小瓣, 把轴心封住, 形成玫瑰那种紧卷的花心
  const coreCount = Math.max(0, Math.round(flower.coreBud || 0))
  if (coreCount > 0) {
    const r0 = (flower.headRadius ?? 0.1) * 0.14
    const y0 = (flower.headHeight ?? 0.2) * 0.98
    const baseScale = (flower.scaleInner ?? 0.6) * 0.9
    const corePitch = THREE.MathUtils.degToRad(lerp(flower.pitchInner, -22, 0.75)) * openFactor
    for (let i = 0; i < coreCount; i++) {
      const yaw = (i / coreCount) * TAU + GOLDEN * 4
      const s = baseScale * (0.9 + 0.1 * (i % 2))
      const vary = {
        lengthScale: 1 + rng.jitter(0.06),
        widthScale: 0.62 + rng.jitter(0.08),
        rufflePhase: rng.float(0, TAU) * 0.4,
        ruffleScale: 1,
        asymScale: 1 + rng.jitter(0.35),
        tint: 0.94,
        tipShift: rng.jitter(0.05),
      }
      const geo = buildPetalGeometry(petal, seg, vary, pal, { rand: rng.next(), layerT: -0.1, petalT: i / coreCount })
      tagOpenWeight(geo, 0.55)
      const m = new THREE.Matrix4().makeTranslation(Math.sin(yaw) * r0, y0, Math.cos(yaw) * r0)
      m.multiply(new THREE.Matrix4().makeRotationY(yaw))
      m.multiply(new THREE.Matrix4().makeRotationX(corePitch - Math.PI / 2))
      m.multiply(new THREE.Matrix4().makeRotationZ(rng.jitter(0.25)))
      m.scale(new THREE.Vector3(s, s, s))
      geo.applyMatrix4(m)
      petalGeos.push(geo)
      petalCount++
    }
  }

  // 先把每层的花瓣数量算出来 —— 后面要用它反推"每个花瓣能分到多少圆周"
  const plan = []
  for (let L = 0; L < layers; L++) {
    const t = layers > 1 ? L / (layers - 1) : 0
    let count = Math.max(3, Math.round(basePer * (1 + (flower.layerGrowth || 0) * t)))
    if (flower.symmetry > 0) count = Math.round(flower.symmetry)
    plan.push({ L, t, count })
  }

  for (const { L, t, count } of plan) {
    const yawBase = L * (flower.goldenAngle ? GOLDEN : Math.PI / Math.max(3, count))
    const pitchTarget = lerp(flower.pitchInner, flower.pitchOuter, t)
    const pitch = THREE.MathUtils.degToRad(pitchTarget) * openFactor

    for (let i = 0; i < count; i++) {
      const yaw = yawBase + (i / count) * TAU + rng.jitter(flower.yawJitter ?? 0.05)
      const layerScale = lerp(flower.scaleInner ?? 0.6, flower.scaleOuter ?? 1, t)
      // 尺寸抖动按层放大: 真实玫瑰外层花瓣大小差异很大, 全层同一个 ±7% 会得到
      // 一个近乎正圆的外轮廓, 一眼就是"程序生成的"。外瓣放开到接近 ±15%。
      const sVar = (flower.sizeVar ?? 0.05) * lerp(0.55, 2.0, t)
      const s = layerScale * (1 + rng.jitter(sVar)) * (0.86 + 0.14 * open)
      const roll = rng.jitter(flower.rollJitter ?? 0.1)
      const pitchJ = THREE.MathUtils.degToRad(rng.jitter(flower.pitchJitter ?? 4))
      // 同层内每片略往外推一点: 像瓦片一样层层叠压, 而不是插进邻居的身体里
      const shingle = 1 + 0.16 * (i / Math.max(1, count))
      // 花瓣所在半径: rimStart 决定最内层花瓣离花心多远。
      //   玫瑰要包住花心 (0.42), 向日葵必须让开中央花盘, 直接从盘缘长出来 (≈0.92)。
      const rBase = flower.rimStart ?? 0.42
      const r = (flower.headRadius ?? 0.1) * (rBase + (1.14 - rBase) * t) * shingle * (1 + (i % 2) * 0.03)
      const y = (flower.headHeight ?? 0.2) * (1 - 0.92 * t) - 0.008 + (i % 2) * 0.006 + (i / Math.max(1, count)) * 0.014
      // ★ 宽度上限: 这一圈圆周被 count 片花瓣平分, 每片最多只能占 1.12 份弧长,
      //   再宽就一定和左右邻居相交 —— 两个曲面相交会切出一条笔直的硬边, 一眼就"假"。
      //   内层半径小, 弧长上限自然把花瓣收窄, 这正是花心为什么比外瓣窄。
      const arc = (TAU * r) / Math.max(3, count)
      // ★ 宽度上限: 只用来兜住"内层半径极小 + 花瓣极宽"这种病态情况。
      //   早期按 3.5r 卡包角会把玫瑰压成大丽花的尖刀片 —— 真实的玫瑰花瓣就是大叠抱,
      //   柔化穿插靠的是张角/滚转的随机化 + 内外层压深, 不是把瓣削窄。
      const capWidth = (arc * 7.5) / Math.max(1e-4, petal.width)

      const vary = {
        lengthScale: 1 + rng.jitter(0.045),
        // 外翻梯度: 内瓣竖直包住花心 (0.5×), 外瓣真正翻出去 (1.35×)
        reflexScale: layers > 1 ? lerp(0.5, 1.35, smoothstep(0.15, 1, t)) : 1,
        // 内层收窄 + 圆周上限: 窄半径处瓣要更窄, 否则必然互相穿插, 露出刀片状的相交残片
        widthScale: Math.min(
          lerp(0.6, 1.02, smoothstep(0, 0.8, t)) * (1 + rng.jitter(0.04)),
          capWidth,
        ),
        rufflePhase: rng.float(0, TAU) * (petal.ruffleVar ?? 0.5),
        // 褶皱也向外层递增: 外层花瓣是被撑开的, 边缘波浪最大; 内层紧卷的瓣几乎是平的。
        // 只让外层起浪, 轮廓线才会散开成"花瓣堆", 不再是一个规整的圆盘。
        ruffleScale: 1 + rng.jitter(0.35 * (petal.ruffleVar ?? 0.5)) + 0.5 * smoothstep(0.35, 1, t),
        asymScale: 1 + rng.jitter(0.5),
        tint: 1 + rng.jitter(0.09),
        hueShift: rng.jitter(1),
        tipShift: rng.jitter(0.06),
        // 内层压暗: 有了真实自阴影 + 光追遮蔽后, 这里只做很轻的补足 ——
// 之前 0.82 是给"没有 AO"的日子兜底的, 现在再压一档就会把花心糊成黑块
        shade: lerp(0.92, 1.03, smoothstep(0, 0.9, t)) * (1 + rng.jitter(0.03)),
      }
      const geo = buildPetalGeometry(petal, seg, vary, pal, {
        rand: rng.next(),
        layerT: t,
        petalT: i / count,
      })
      // 开合权重: 内层本来就是竖着包心的, 让它少转; 外层翻得最开, 收拢时摆幅最大
      tagOpenWeight(geo, layers > 1 ? lerp(0.45, 1.0, t) : 1.0)
      const m = new THREE.Matrix4()
        .makeTranslation(Math.sin(yaw) * r, y, Math.cos(yaw) * r)
      m.multiply(new THREE.Matrix4().makeRotationY(yaw))
      m.multiply(new THREE.Matrix4().makeRotationX(pitch + pitchJ - Math.PI / 2))
      m.multiply(new THREE.Matrix4().makeRotationZ(roll))
      m.scale(new THREE.Vector3(s, s, s))
      petalJobs.push({
        geo,
        matrix: m,
        len: petal.length * vary.lengthScale,
        wid: petal.width * vary.widthScale,
        layer: L,
      })
      petalCount++
    }
  }

  // 穿模松弛: 必须在烘 AO / applyMatrix4 之前做完, 因为 AO 要用最终位姿的代理四边形
  const pushes = relaxPetalCollisions(petalJobs, { thickness: petal.thickness ?? 0.0085 })

  // 光追遮蔽: 先按每片花瓣的实际姿态烘出可见度, 再统一做坐标变换与合并。
  // 必须在这之前不 applyMatrix4 —— 采样是在花瓣局部坐标 (x 宽, z 长) 里做的。
  bakeAOForJobs(petalJobs, flower, opts)

  // 按层分别合并, 而不是全部塞进一个 mesh —— 半透明材质要求"由内向外"绘制,
  // 一个 mesh 内部的三角形没有顺序可言, 混色会乱成一团。分层之后 three 会按
  // 包围球距离对透明物体排序, 层序天然就是内→外。
  const byLayer = new Map()
  for (const j of petalJobs) {
    j.geo.applyMatrix4(j.matrix)
    if (!byLayer.has(j.layer)) byLayer.set(j.layer, [])
    byLayer.get(j.layer).push(j.geo)
  }
  const petalGroup = new THREE.Group()
  petalGroup.name = 'Petals'
  // 花心最里面的几片小瓣 (core bud): 单独一个 mesh, 最后绘制 (最靠内)
  if (petalGeos.length) {
    const coreGeo = mergeGeometries(petalGeos, false)
    petalGeos.forEach((g) => g.dispose())
    const core = new THREE.Mesh(coreGeo, mats.petal)
    core.name = 'Petals-Core'
    core.castShadow = true
    core.userData.layer = -1
    core.renderOrder = 300
    petalGroup.add(core)
  }
  const layerIds = [...byLayer.keys()].sort((a, b) => a - b)
  for (const L of layerIds) {
    const geos = byLayer.get(L)
    const g = mergeGeometries(geos, false)
    geos.forEach((x) => x.dispose())
    const mesh = new THREE.Mesh(g, mats.petal)
    mesh.name = `Petals-L${L}`
    mesh.castShadow = true
    mesh.receiveShadow = false
    mesh.userData.layer = L
    // 半透明的绘制顺序 = 由外向内 (远的先画)。所有层 mesh 的 position 都是 0,
    // three 按物体位置排序时它们并列, 只能靠 renderOrder 强制指定 —— 否则内层
    // 先画, 外层再盖上去, 中间那几层就被彻底抹掉了。
    mesh.renderOrder = 100 - L
    petalGroup.add(mesh)
  }
  head.add(petalGroup)

  // 萼片: 花托下方一圈绿色小瓣, 向外下方翻
  const sepalCount = Math.round(opts.withCenter === false ? 3 : (opts.sepals ?? 0))
  if (sepalCount > 0) {
    const sepals = []
    const len = Math.max(0.06, (opts.sepalSize ?? 0.5) * 0.6)
    for (let i = 0; i < sepalCount; i++) {
      const yaw = (i / sepalCount) * TAU + 0.3
      const geo = buildLeafGeometry(len, {
        seg: { uSeg: 10, vSeg: 14 },
        aspect: 0.34,
        baseColor: pal.leafColor,
        tipColor: pal.leafTipColor,
        arch: 0.12,
        cup: 0.2,
      })
      const pitch = THREE.MathUtils.degToRad(102 + rng.jitter(10))
      const m = new THREE.Matrix4().makeTranslation(
        Math.sin(yaw) * (flower.headRadius ?? 0.1) * 0.85,
        (flower.headHeight ?? 0.2) * 0.02,
        Math.cos(yaw) * (flower.headRadius ?? 0.1) * 0.85,
      )
      m.multiply(new THREE.Matrix4().makeRotationY(yaw))
      m.multiply(new THREE.Matrix4().makeRotationX(pitch - Math.PI / 2))
      geo.applyMatrix4(m)
      sepals.push(geo)
    }
    const sepalGeo = mergeGeometries(sepals, false)
    sepals.forEach((g) => g.dispose())
    const sepalMesh = new THREE.Mesh(sepalGeo, mats.sepal)
    sepalMesh.name = 'Sepals'
    sepalMesh.castShadow = true
    head.add(sepalMesh)
  }

  if (opts.withCenter !== false && center.type !== 'none') {
    head.add(buildCenter(center, flower, pal, rng, mats))
  }

  head.userData.petalCount = petalCount
  head.userData.collisionPushes = pushes
  return head
}

/**
 * 花心: 雄蕊群 / 花盘 / 雌蕊
 * 雄蕊与花盘都是"大量小部件", 全部 merge, 只留 2-3 个 draw call。
 */
function buildCenter(center, flower, pal, rng, mats) {
  const g = new THREE.Group()
  g.name = 'Center'
  const R = Math.max(0.01, center.radius ?? 0.1)
  const topY = (flower.headHeight ?? 0.2) * 0.82 + 0.02
  const color = pal.centerColor

  if (center.type === 'stamens') {
    const count = Math.max(1, Math.round(center.count))
    const filaments = []
    const anthers = []
    for (let i = 0; i < count; i++) {
      const a = i * GOLDEN + rng.jitter(0.25)
      const rr = R * (0.08 + 0.92 * Math.sqrt(rng.next()))
      const bx = Math.cos(a) * rr
      const bz = Math.sin(a) * rr
      const theta = (center.spread ?? 0.7) * (0.18 + 0.82 * rng.next())
      const outA = a + rng.jitter(0.35)
      const dir = new THREE.Vector3(
        Math.sin(theta) * Math.cos(outA),
        Math.cos(theta),
        Math.sin(theta) * Math.sin(outA),
      ).normalize()
      const len = (center.length ?? 0.2) * (0.78 + 0.44 * rng.next())
      const p0 = new THREE.Vector3(bx, topY, bz)
      const p1 = p0.clone().addScaledVector(dir, len * 0.42).add(new THREE.Vector3(0, len * 0.08, 0))
      const p2 = p0.clone().addScaledVector(dir, len * 0.78).add(new THREE.Vector3(0, len * 0.1, 0))
      const p3 = p0.clone().addScaledVector(dir, len)
      const tip = p3.clone()
      // 花丝: 极细的变径管 (基部粗、顶端细)
      const fil = buildTaperedTube([p0, p1, p2, p3], (t) => (0.0055 + 0.0025 * (1 - t)) * (R / 0.1), 7, 5)
      filaments.push(fil)

      // 花药: 沿花丝末端的椭球
      const anther = new THREE.SphereGeometry(1, 8, 6)
      const tangent = p3.clone().sub(p2).normalize()
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent)
      const an = Math.max(0.008, (center.anther ?? 0.03) * (R / 0.1))
      const m = new THREE.Matrix4().compose(
        tip,
        q,
        new THREE.Vector3(an, an * 2.6, an),
      )
      anther.applyMatrix4(m)
      anthers.push(anther)
    }
    if (filaments.length) {
      const fg = mergeGeometries(filaments, false)
      filaments.forEach((x) => x.dispose())
      const fm = new THREE.Mesh(fg, mats.filament)
      fm.name = 'Filaments'
      fm.castShadow = true
      g.add(fm)
    }
    if (anthers.length) {
      const ag = mergeGeometries(anthers, false)
      anthers.forEach((x) => x.dispose())
      const am = new THREE.Mesh(ag, mats.anther)
      am.name = 'Anthers'
      am.castShadow = true
      g.add(am)
    }
    return g
  }

  if (center.type === 'disc') {
    const h = Math.max(0.02, center.length ?? 0.08)
    // 花盘: 旋转体的半球顶, 半径 R
    const profile = [
      new THREE.Vector2(0.0001, h),
      new THREE.Vector2(R * 0.32, h * 0.97),
      new THREE.Vector2(R * 0.62, h * 0.84),
      new THREE.Vector2(R * 0.86, h * 0.55),
      new THREE.Vector2(R * 0.98, h * 0.18),
      new THREE.Vector2(R, 0),
      new THREE.Vector2(R * 0.9, -0.01),
    ]
    const dome = new THREE.LatheGeometry(profile, 64)
    const dm = new THREE.Mesh(dome, mats.disc)
    dm.name = 'Disc'
    dm.position.y = topY - h * 0.4
    dm.castShadow = true
    g.add(dm)

    // 花盘上的小花 (螺旋排列): 小球拉长成"籽", 越靠外越亮
    const n = Math.max(6, Math.round(center.count))
    const seeds = []
    const seedColorA = new THREE.Color('#2a1608')
    const seedColorB = new THREE.Color(color)
    for (let i = 0; i < n; i++) {
      const rr = R * Math.sqrt((i + 0.5) / n) * 0.94
      const a = i * GOLDEN
      const y = topY - h * 0.4 + h * (1 - Math.pow(rr / R, 2)) * 0.96 + 0.008
      const seed = new THREE.ConeGeometry(0.012 * (R / 0.4) + 0.004, 0.024 * (R / 0.4) + 0.006, 6)
      seed.translate(Math.cos(a) * rr, y, Math.sin(a) * rr)
      const count = seed.getAttribute('position').count
      const cArr = new Float32Array(count * 3)
      const mix = rr / R
      const c = seedColorA.clone().lerp(seedColorB, smoothstep(0.2, 1, mix))
      for (let k = 0; k < count; k++) {
        cArr[k * 3] = c.r
        cArr[k * 3 + 1] = c.g
        cArr[k * 3 + 2] = c.b
      }
      seed.setAttribute('color', new THREE.BufferAttribute(cArr, 3))
      seeds.push(seed)
    }
    const sg = mergeGeometries(seeds, false)
    seeds.forEach((x) => x.dispose())
    const sm = new THREE.Mesh(sg, mats.seed)
    sm.name = 'DiscFlorets'
    g.add(sm)
    return g
  }

  // 雌蕊: 子房 (旋转体) + 花柱 + 柱头裂片; 荷花时子房放大成莲蓬
  const lotus = flower.headRadius > 0.115 && center.count > 15
  const ovaryR = lotus ? R * 1.05 : R * 0.72
  const ovaryH = lotus ? h2(0.14) : h2(0.1)
  const prof = lotus
    ? [
        new THREE.Vector2(0.02, 0),
        new THREE.Vector2(ovaryR * 0.7, ovaryH * 0.15),
        new THREE.Vector2(ovaryR, ovaryH * 0.55),
        new THREE.Vector2(ovaryR * 0.92, ovaryH * 0.95),
        new THREE.Vector2(ovaryR * 0.55, ovaryH),
        new THREE.Vector2(0.001, ovaryH * 0.96),
      ]
    : [
        new THREE.Vector2(0.02, 0),
        new THREE.Vector2(ovaryR * 0.7, ovaryH * 0.25),
        new THREE.Vector2(ovaryR, ovaryH * 0.62),
        new THREE.Vector2(ovaryR * 0.55, ovaryH),
        new THREE.Vector2(0.001, ovaryH),
      ]
  function h2(v) { return v * ((flower.headHeight ?? 0.2) / 0.2) }

  const ovary = new THREE.Mesh(new THREE.LatheGeometry(prof, 40), mats.pistil)
  ovary.name = 'Ovary'
  ovary.position.y = topY - ovaryH * 0.3
  ovary.castShadow = true
  g.add(ovary)

  if (lotus) {
    // 莲蓬顶面: 螺旋排布的莲子
    const n = Math.max(6, Math.round(center.count))
    const seeds = []
    const seedC = new THREE.Color(color)
    for (let i = 0; i < n; i++) {
      const rr = ovaryR * 0.78 * Math.sqrt((i + 0.5) / n)
      const a = i * GOLDEN
      const y = topY - ovaryH * 0.3 + ovaryH * 0.95
      const s = new THREE.SphereGeometry(0.012 * (R / 0.12), 8, 6)
      s.translate(Math.cos(a) * rr, y, Math.sin(a) * rr)
      const cnt = s.getAttribute('position').count
      const arr = new Float32Array(cnt * 3)
      const c = seedC.clone().multiplyScalar(0.65 + 0.25 * (rr / ovaryR))
      for (let k = 0; k < cnt; k++) {
        arr[k * 3] = c.r
        arr[k * 3 + 1] = c.g
        arr[k * 3 + 2] = c.b
      }
      s.setAttribute('color', new THREE.BufferAttribute(arr, 3))
      seeds.push(s)
    }
    const sg = mergeGeometries(seeds, false)
    seeds.forEach((x) => x.dispose())
    const sm = new THREE.Mesh(sg, mats.seed)
    sm.name = 'LotusSeeds'
    g.add(sm)
  } else {
    const styleLen = Math.max(0.04, center.length ?? 0.15)
    const style = buildTaperedTube(
      [new THREE.Vector3(0, topY, 0), new THREE.Vector3(0.01, topY + styleLen * 0.55, 0.01), new THREE.Vector3(0, topY + styleLen, 0)],
      () => 0.008 * (R / 0.1),
      6, 6,
    )
    const sm = new THREE.Mesh(style, mats.pistil)
    sm.name = 'Style'
    g.add(sm)
    const lobes = Math.max(2, Math.round(center.count))
    const stigmas = []
    for (let i = 0; i < lobes; i++) {
      const a = (i / lobes) * TAU
      const s = new THREE.SphereGeometry(0.016 * (R / 0.1), 8, 6)
      s.scale(1, 1.6, 1)
      s.translate(Math.cos(a) * 0.02 * (R / 0.1), topY + styleLen, Math.sin(a) * 0.02 * (R / 0.1))
      stigmas.push(s)
    }
    const stg = mergeGeometries(stigmas, false)
    stigmas.forEach((x) => x.dispose())
    const stm = new THREE.Mesh(stg, mats.anther)
    stm.name = 'Stigma'
    g.add(stm)
  }
  return g
}

/** 主花茎: S 形 + 变径 + 表面形态 (刺 / 硬毛) */
function buildStem(stem, pal, mats, rng) {
  const L = Math.max(0.4, stem.length)
  const bend = stem.bend * L
  const pts = [
    new THREE.Vector3(0, -0.02, 0),
    new THREE.Vector3(bend * 0.35, L * 0.3, bend * 0.18),
    new THREE.Vector3(-bend * 0.28, L * 0.66, bend * 0.1),
    new THREE.Vector3(0, L, 0),
  ]
  const geo = buildTaperedTube(pts, (t) => stem.radius * (1.55 - 0.75 * t), 28, 10)
  paintGeometry(geo, pal.stemColor)
  const mesh = new THREE.Mesh(geo, mats.stem)
  mesh.name = 'Stem'
  mesh.castShadow = true
  const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.5)

  // 茎的表面形态: 玫瑰有刺, 向日葵有一层硬毛, 这两样是"整株像不像"的关键细节
  const style = stem.style ?? 'smooth'
  if (style === 'thorny') {
    const thorns = []
    const n = Math.max(4, Math.round(8 * (L / 1.8)))
    for (let i = 0; i < n; i++) {
      const t = 0.12 + (i / n) * 0.7
      const p = curve.getPointAt(clamp(t, 0.05, 0.95))
      const a = i * 2.39996 + 0.6
      const dir = new THREE.Vector3(Math.cos(a), 0.55 + 0.3 * rng.next(), Math.sin(a)).normalize()
      const base = stem.radius * (1.55 - 0.75 * t) * 0.92
      const len = Math.max(0.012, stem.radius * 1.5)
      const g = new THREE.ConeGeometry(stem.radius * 0.42, len, 6)
      g.translate(0, len * 0.5, 0)
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir)
      g.applyMatrix4(new THREE.Matrix4().compose(
        p.clone().addScaledVector(dir, base * 0.6),
        q,
        new THREE.Vector3(1, 1, 1),
      ))
      thorns.push(g)
    }
    const tg = mergeGeometries(thorns, false)
    thorns.forEach((g) => g.dispose())
    paintGeometry(tg, pal.stemColor)
    const tm = new THREE.Mesh(tg, mats.stem)
    tm.name = 'Thorns'
    tm.castShadow = true
    mesh.add(tm)
  } else if (style === 'hairy') {
    // 硬毛: 大量极细的短管, 全部 merge 成一个 mesh
    const hairs = []
    const rings = 26
    const perRing = 16
    for (let ri = 0; ri < rings; ri++) {
      const t = 0.04 + (ri / rings) * 0.9
      const p = curve.getPointAt(clamp(t, 0.02, 0.98))
      const r = stem.radius * (1.55 - 0.75 * t)
      for (let k = 0; k < perRing; k++) {
        const a = (k / perRing) * TAU + ri * 0.7
        const outward = new THREE.Vector3(Math.cos(a), 0.85, Math.sin(a)).normalize()
        const p0 = p.clone().addScaledVector(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), r * 0.95)
        const p1 = p0.clone().addScaledVector(outward, Math.max(0.008, r * 0.5))
        const g = buildTaperedTube([p0, p1], (x) => 0.0012 * (1 - 0.7 * x), 3, 2)
        hairs.push(g)
      }
    }
    const hg = mergeGeometries(hairs, false)
    hairs.forEach((g) => g.dispose())
    paintGeometry(hg, pal.leafTipColor)
    const hm = new THREE.Mesh(hg, mats.stem)
    hm.name = 'Hairs'
    mesh.add(hm)
  }

  return { mesh, curve, length: L }
}

/** 叶片形状配方: 决定长宽比、基部宽、尖端与边缘, 是"不同植物"最直接的区分 */
function leafRecipe(shape, size) {
  switch (shape) {
    case 'lanceolate': // 百合 / 柳叶: 细长、两端收窄
      return { aspect: 0.26, baseWidth: 0.42, widestAt: 0.38, tipWidth: 0.04, tipShape: 'point', arch: 0.1, cup: 0.24, droop: 0.06, notch: 0 }
    case 'cordate': // 向日葵 / 心形: 宽、基部凹、尖端尖
      return { aspect: 0.78, baseWidth: 0.62, widestAt: 0.3, tipWidth: 0.03, tipShape: 'point', arch: 0.16, cup: 0.1, droop: 0.16, notch: 0 }
    case 'linear': // 菊花 / 细裂叶
      return { aspect: 0.2, baseWidth: 0.5, widestAt: 0.45, tipWidth: 0.1, tipShape: 'point', arch: 0.22, cup: 0.3, droop: 0.1, notch: 0 }
    case 'needle': // 松针式极细叶
      return { aspect: 0.09, baseWidth: 0.3, widestAt: 0.35, tipWidth: 0.02, tipShape: 'point', arch: 0.3, cup: 0.1, droop: 0.04, notch: 0 }
    case 'ovate': // 通用卵形叶 (玫瑰/牡丹/山茶)
    default:
      return { aspect: 0.56, baseWidth: 0.2, widestAt: 0.42, tipWidth: 0.18, tipShape: 'round', arch: 0.26, cup: 0.14, droop: 0.12, notch: 0.02 }
  }
}

function buildLeaves(stem, stemCurve, stemLen, pal, mats, rng, seg) {
  const count = Math.max(0, Math.round(stem.leaves))
  if (!count) return null
  const recipe = leafRecipe(stem.leafShape ?? 'ovate', stem.leafSize)
  const arrangement = stem.leafArrangement ?? 'alternate'
  const geos = []
  for (let i = 0; i < count; i++) {
    const t = 0.22 + (i / Math.max(1, count)) * 0.56
    const at = stemCurve.getPointAt(clamp(t, 0.05, 0.9))
    // 叶序: 互生 (黄金角错位) / 对生 (每对相差 180°) / 轮生 (三片一圈)
    let yaw
    if (arrangement === 'opposite') yaw = Math.floor(i / 2) * GOLDEN + (i % 2) * Math.PI
    else if (arrangement === 'whorled') yaw = Math.floor(i / 3) * GOLDEN + (i % 3) * (TAU / 3)
    else yaw = i * GOLDEN + 0.7
    const len = stem.leafSize * (0.85 + 0.3 * rng.next()) * (arrangement === 'whorled' ? 0.82 : 1)
    const geo = buildLeafGeometry(len, {
      seg: { uSeg: Math.max(16, seg.uSeg * 0.7), vSeg: Math.max(22, seg.vSeg * 0.6) },
      aspect: recipe.aspect,
      baseWidth: recipe.baseWidth,
      widestAt: recipe.widestAt,
      tipWidth: recipe.tipWidth,
      tipShape: recipe.tipShape,
      notch: recipe.notch,
      baseColor: pal.leafColor,
      tipColor: pal.leafTipColor,
      arch: recipe.arch,
      cup: recipe.cup,
      droop: recipe.droop,
      reflex: 0.04,
    })
    const pitch = THREE.MathUtils.degToRad(70 + rng.jitter(14))
    const m = new THREE.Matrix4().makeTranslation(at.x, at.y, at.z)
    m.multiply(new THREE.Matrix4().makeRotationY(yaw))
    m.multiply(new THREE.Matrix4().makeRotationX(pitch - Math.PI / 2))
    m.multiply(new THREE.Matrix4().makeRotationZ(rng.jitter(0.16)))
    geo.applyMatrix4(m)
    geos.push(geo)
  }
  const merged = mergeGeometries(geos, false)
  geos.forEach((g) => g.dispose())
  const mesh = new THREE.Mesh(merged, mats.leaf)
  mesh.name = 'Leaves'
  mesh.castShadow = true
  return mesh
}

/** 侧生花苞: 小花头 + 短枝 */
function buildBuds(params, pal, seg, mats, rng, stemCurve, stemLen) {
  const n = Math.max(0, Math.round(params.stem.buds))
  if (!n) return null
  const group = new THREE.Group()
  group.name = 'Buds'
  const budPetal = {
    ...params.petal,
    length: params.petal.length * 0.34,
    width: params.petal.width * 0.34,
    cup: Math.max(0.55, params.petal.cup),
    arch: params.petal.arch * 0.6,
  }
  const budFlower = {
    ...params.flower,
    open: 0.05,
    size: 1,
    layers: 3,
    petalsPerLayer: 4,
    layerGrowth: 0,
    headRadius: params.flower.headRadius * 0.5,
    headHeight: params.flower.headHeight * 0.45,
    pitchInner: 3,
    pitchOuter: 10,
    scaleInner: 0.9,
    scaleOuter: 1,
    sizeVar: 0.05,
    pitchJitter: 2,
    rollJitter: 0.05,
    yawJitter: 0.02,
    symmetry: 0,
  }
  const budCenter = { ...params.center, type: 'none' }
  const budScale = 0.42 * (params.flower.size ?? 1)

  for (let i = 0; i < n; i++) {
    const t = 0.45 + (i / Math.max(1, n)) * 0.28
    const root = stemCurve.getPointAt(clamp(t, 0.2, 0.85))
    const yaw = i * 2.1 + 1.2
    const out = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw))
    const branchLen = stemLen * 0.16
    const tip = root.clone().addScaledVector(out, branchLen).add(new THREE.Vector3(0, branchLen * 0.55, 0))
    const branch = buildTaperedTube(
      [root, root.clone().addScaledVector(out, branchLen * 0.55).add(new THREE.Vector3(0, 0.02, 0)), tip],
      (u) => params.stem.radius * 0.55 * (1.1 - 0.5 * u),
      10, 6,
    )
    paintGeometry(branch, pal.stemColor)
    const bm = new THREE.Mesh(branch, mats.stem)
    bm.castShadow = true
    group.add(bm)

    const head = buildHead(budFlower, budPetal, budCenter, pal, { uSeg: Math.min(seg.uSeg, 22), vSeg: Math.min(seg.vSeg, 32) }, rng, mats, {
      withCenter: false,
      sepals: 3,
      sepalSize: 0.4,
      scale: budScale,
    })
    head.position.copy(tip)
    group.add(head)
  }
  return group
}

/**
 * 主入口: 生成整枝花
 * @param {object} params 完整参数
 * @param {object} mats   {petal, sepal, leaf, stem, filament, anther, disc, seed, pistil}
 * @param {object} seg    {uSeg, vSeg}
 */
export function buildFlower(params, mats, seg) {
  const t0 = performance.now()
  const pal = paletteFromMaterial(params.material)
  const rng = new Rng(params.seed, 'flower')
  const rngPetal = rng.fork('petals')
  const rngStem = rng.fork('stem')
  const rngBud = rng.fork('buds')

  const group = new THREE.Group()
  group.name = 'FastFlower'

  const head = buildHead(params.flower, params.petal, params.center, pal, seg, rngPetal, mats, {
    sepals: params.stem.sepals,
    sepalSize: params.stem.sepalsSize,
    ao: {
      // ?rt=0 关掉光追遮蔽 (对比用)
      enabled:
        params.quality?.rayTracing !== false &&
        !(typeof location !== 'undefined' && new URLSearchParams(location.search).get('rt') === '0'),
      rays: params.quality?.rtRays ?? 6,
    },
  })
  head.position.y = params.stem.length
  // 花头整体前倾: 向日葵、郁金香这类是"脸朝侧前方"的, 笔直朝上会像塑料假花
  if (params.flower.tilt) head.rotation.x = THREE.MathUtils.degToRad(params.flower.tilt)
  group.add(head)

  const stemData = buildStem(params.stem, pal, mats, rngStem)
  group.add(stemData.mesh)

  const leaves = buildLeaves(params.stem, stemData.curve, stemData.length, pal, mats, rngStem, seg)
  if (leaves) group.add(leaves)

  const buds = buildBuds(params, pal, seg, mats, rngBud, stemData.curve, stemData.length)
  if (buds) group.add(buds)

  // 统计: 包围盒 + 顶点/三角面 (含花苞)
  let verts = 0
  let tris = 0
  let meshCount = 0
  group.traverse((o) => {
    if (o.isMesh && o.geometry) {
      const s = geometryStats(o.geometry)
      verts += s.verts
      tris += s.tris
      meshCount++
    }
  })
  const box = new THREE.Box3().setFromObject(group)
  const size = box.getSize(new THREE.Vector3())
  const center = box.getCenter(new THREE.Vector3())
  const buildMs = performance.now() - t0

  return {
    group,
    stats: {
      petals: head.userData.petalCount,
      verts,
      tris,
      meshes: meshCount,
      buildMs,
      height: size.y,
      width: Math.max(size.x, size.z),
      center,
      box,
    },
  }
}
