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
import { buildPetalContacts } from './petalContact.js'
import { resolveClipping } from './clipSolver.js'
import { buildTaperedTube, paintGeometry, geometryStats } from './geometryUtils.js'

const TAU = Math.PI * 2
const GOLDEN = 2.399963229728653
const UP_Y = new THREE.Vector3(0, 1, 0)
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
/**
 * 瓣身法向叠压 (imbrication)
 * ------------------------------------------------------------
 * 同层花瓣的张角与半径几乎相同, 它们的中面其实是同一个回转面 —— 两片在投影重叠的
 * 地方是"同一个面", 不是"贴着", 所以无论怎么推都会互相穿过。真实花瓣是瓦片式叠压:
 * 相邻两片沿法线错开一个厚度。这里把瓣身整体沿局部 +Y (法线) 平移 amount,
 * 位移从瓣爪之后开始渐入 (v<0.02 为 0, 0.34 处满值), 瓣基仍然严格贴住花托。
 * 中面代理网格 (contactGrid) 同步平移, 否则接触解算量的还是旧位置。
 */
/* 调试开关: ?noimb=1 关掉瓣身叠压, 用来给穿模探针做改前基线 */
const NO_IMBRICATE = typeof location !== 'undefined' && /[?&]noimb=1/.test(location.search)
/* ?clip=1 打开构建期真几何清障 (默认关: 它会明显拖慢构建, 调完参数再打开) */
const CLIP_ON = typeof location !== 'undefined' && /[?&]clip=1/.test(location.search)

function imbricateBlade(geo, amount, roll) {
  if (!amount && !roll) return
  const pos = geo.getAttribute('position')
  const uv = geo.getAttribute('uv')
  if (!pos || !uv) return
  const apply = (x, y, v) => {
    const w = smoothstep(0.01, 0.34, v)
    if (w <= 0) return y
    const du = x * 2 - 1
    return y + (amount + (roll || 0) * du) * w
  }
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, apply(uv.getX(i), pos.getY(i), uv.getY(i)))
  }
  pos.needsUpdate = true
  const cg = geo.userData.contactGrid
  if (cg) {
    for (let b = 0; b < cg.nv; b++) {
      const v = cg.nv > 1 ? b / (cg.nv - 1) : 1
      for (let a = 0; a < cg.nu; a++) {
        const x = cg.nu > 1 ? a / (cg.nu - 1) : 0.5
        const o = (b * cg.nu + a) * 3 + 1
        cg.pos[o] = apply(x, cg.pos[o], v)
      }
    }
  }
  geo.computeBoundingSphere()
}

function relaxPetalCollisions(jobs, { iterations = 3, thickness = 0.0024, maxStep = 0.0075 } = {}) {  const n = jobs.length
  if (n < 2) return 0
  // 盒子厚度取真实厚度的 2.1 倍: 贴着表面擦过去的瓣不算穿插, 留一点容差
  const ht = Math.max(thickness * 2.1, 0.0018)
  // 采样必须铺开"面"而不是只走"中脊": 宽瓣(牡丹宽 0.95)互相穿插时, 中脊往往
  // 还在外面, 是瓣缘先扎进邻瓣 —— 只测中脊就漏判, 屏幕上就是瓣与瓣之间
  // 冒出的一根根薄片。这里按 3×4 的网格采样整个瓣面。
  const zSamples = [0.18, 0.42, 0.66, 0.88]
  const xSamples = [-0.38, 0, 0.38]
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
        for (let zi = 0; zi < zSamples.length; zi++) {
          const zt = zSamples[zi]
          for (let xi = 0; xi < xSamples.length; xi++) {
            // 瓣在半长附近最宽, 采样点宽度按两端收窄
            const wScale = Math.sin(Math.PI * Math.min(0.95, Math.max(0.05, zt))) * 0.9
            p.set(xSamples[xi] * A.wid * wScale, 0, A.len * zt)
              .applyMatrix4(A.matrix).applyMatrix4(B.inv)
            if (Math.abs(p.x) > B.halfW || p.z < 0 || p.z > B.len) continue
            if (Math.abs(p.y) >= ht) continue
            const d = ht - Math.abs(p.y)
            if (d > depth) {
              depth = d
              sign = p.y >= 0 ? -1 : 1 // 往远离侵入点的一侧让开
            }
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

/**
 * 给"非花瓣"的表面补上花瓣材质需要的属性 (color / aPetal / aAO / aOpenW)。
 * 属性集不一致时 mergeGeometries 会返回 null, 单独成 mesh 时缺属性会被当成 0 ——
 * aAO 缺失就是一片死黑, 这正是"花托是个黑洞"的成因。
 */
function dressSurface(geo, colorFn, ao = 0.82, openW = 0) {
  const n = geo.attributes.position.count
  if (!geo.attributes.normal) geo.computeVertexNormals()
  if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2))
  const pos = geo.attributes.position.array
  const col = new Float32Array(n * 3)
  const pet = new Float32Array(n * 3)
  const aoArr = new Float32Array(n).fill(ao)
  const openArr = new Float32Array(n).fill(openW)
  const c = new THREE.Color()
  for (let i = 0; i < n; i++) {
    colorFn(c, pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], i)
    col[i * 3] = c.r
    col[i * 3 + 1] = c.g
    col[i * 3 + 2] = c.b
    pet[i * 3] = 0.5
    pet[i * 3 + 1] = 0.5
    pet[i * 3 + 2] = 0.5
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
  geo.setAttribute('aPetal', new THREE.BufferAttribute(pet, 3))
  geo.setAttribute('aAO', new THREE.BufferAttribute(aoArr, 1))
  geo.setAttribute('aOpenW', new THREE.BufferAttribute(openArr, 1))
  return geo
}

/**
 * 旋转体的法线方向取决于剖面的点序 —— 点序反了整件几何就是"里朝外", 受光面全黑。
 * 这里按"法线 · 径向"的符号自动纠正一次, 免得每加一个旋转体都要试点序。
 */
function orientOutward(geo) {
  const pos = geo.attributes.position.array
  const nrm = geo.attributes.normal.array
  const n = geo.attributes.position.count
  let sum = 0
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3]
    const z = pos[i * 3 + 2]
    const r = Math.hypot(x, z)
    if (r < 1e-5) continue
    sum += (nrm[i * 3] * x + nrm[i * 3 + 2] * z) / r
  }
  if (sum < 0 && geo.index) {
    const idx = geo.index.array
    for (let i = 0; i < idx.length; i += 3) {
      const t = idx[i + 1]
      idx[i + 1] = idx[i + 2]
      idx[i + 2] = t
    }
    geo.index.needsUpdate = true
    geo.computeVertexNormals()
  }
  return geo
}

/**
 * 量出"花瓣墙"在每一层的半径包络。
 * 花冠筒不能靠 tan(倾角) 估半径 —— 花瓣有杯状、反卷、逐瓣抖动, 估出来必然穿出瓣片。
 * 直接扫最外层的顶点, 按高度分箱取最小半径, 筒面就永远躲在这层瓣的内侧。
 */
function samplePetalWall(jobs, layer, y0, y1, bins = 20) {
  const ring = jobs.filter((j) => (j.layer ?? 0) === layer)
  if (!ring.length) return []
  const pts = []
  for (const j of ring) {
    const p = j.geo.attributes.position.array
    for (let i = 0; i < p.length; i += 3) pts.push([p[i + 1], Math.hypot(p[i], p[i + 2])])
  }
  const out = []
  const step = (y1 - y0) / bins
  const band = step * 0.62
  for (let b = 0; b <= bins; b++) {
    const yc = y0 + b * step
    let best = Infinity
    for (let k = 0; k < pts.length; k++) {
      const y = pts[k][0]
      if (y > yc - band && y < yc + band && pts[k][1] < best) best = pts[k][1]
    }
    if (isFinite(best)) out.push({ y: yc, r: best })
  }
  // 半径必须随高度单调不减: 缺口处的离群小半径会做出一个"凹腰"的筒
  for (let i = 1; i < out.length; i++) if (out[i].r < out[i - 1].r) out[i].r = out[i - 1].r
  return out
}

/**
 * 花托: 一段闭合的旋转体。
 * 剖面从花茎顶端外壁爬升, 逐环穿过每层花瓣的基部, 翻过口沿后向内下方收到花心底部 ——
 * 于是"瓣基—萼片—花心—花茎"四个件被同一张连续曲面缝住, 不再有缝。
 */
function buildReceptacle(baseRings, opts, pal, mats) {
  const phiSeg = Math.max(16, Math.round(opts?.phiSeg ?? 48))
  const sub = Math.max(1, Math.round(opts?.profileSeg ?? 3))
  const rings = [...(baseRings || [])].sort((a, b) => a.t - b.t)
  if (!rings.length) return null
  const stemR = Math.max(0.004, opts?.stemTopR ?? 0.02)
  const rOut = Math.max(...rings.map((q) => q.r))
  const yOut = Math.min(...rings.map((q) => q.y))
  const rIn = Math.min(...rings.map((q) => q.r))
  const yIn = Math.max(...rings.map((q) => q.y))
  // 花托要比瓣基"胖"一点点 (2%), 瓣基才是从花托里长出来的, 而不是贴在表面
  const k = 1.02

  const pts = []
  const push = (r, y) => pts.push(new THREE.Vector2(Math.max(0.0004, r), y))
  // 底: 埋进花茎, 底盘比茎略粗
  push(0.0004, -0.13)
  push(stemR * 0.98, -0.13)
  push(stemR * 1.18, -0.055)
  push(stemR * 1.06, -0.012)
  // 外壁 → 最外层瓣基 (向外下方略翻的口沿)
  push(rOut * k * 1.12, yOut - 0.052)
  push(rOut * k * 1.05, yOut - 0.012)
  push(rOut * k, yOut)

  // 合瓣花冠 (桔梗/水仙这类): 沿着花瓣外扩的方向继续向上做一段"筒", 再从口沿翻回内壁,
  // 收到花心底。瓣与瓣之间那些 V 形缺口就会被这张筒面接住 —— 下半段连成一片,
  // 上半段才是 5 个分裂的瓣片, 这才是"钟状花冠"而不是"五片叶子插在棍子上"。
  const bell = opts?.bell
  const wall = bell && bell.enabled ? (bell.wall || []) : null
  if (wall && wall.length > 3) {
    const frac = clamp(bell.heightFrac ?? 0.5, 0.15, 0.9)
    const iTop = Math.max(2, Math.min(wall.length - 1, Math.round((wall.length - 1) * frac)))
    const topY = wall[iTop].y
    // 外壁: 逐点贴着花瓣墙的内缘往上走, 筒面永远躲在瓣片后面, 只从瓣间的缺口露出来。
    // 内缩量必须明显大于瓣厚的一半, 否则筒面和瓣片的侧壁几乎重合 —— 屏幕上会切出
    // 一条条随视角闪动的亮丝, 也就是"波纹状"的来源。
    for (let i = 1; i <= iTop; i++) {
      // 越靠近口沿越往里收: 缺口上段保持成一个深色的 V 形窦, 而不是贴着瓣面顶出一片亮楔子
      const kIn = 0.9 - 0.12 * (i / iTop)
      push(wall[i].r * kIn, wall[i].y)
    }
    push(wall[iTop].r * 0.76, topY + Math.max(0.004, (topY - yOut) * 0.02)) // 口沿 (略内收)
    // 内壁回落到筒底, 再从筒底收到轴心 (子房所在的那一层)
    for (let i = iTop; i >= 1; i--) {
      push(Math.max(rOut * 0.8, wall[i].r * 0.82), wall[i].y - 0.002)
    }
    push(rOut * 0.86, yOut + 0.006)
    push(rOut * 0.5, yOut + 0.012)
    push(0.0004, yOut + 0.016)
    const geoBell = new THREE.LatheGeometry(pts, phiSeg)
    const yLowB = yOut - 0.13
    const spanB = Math.max(0.02, topY - yLowB)
    dressSurface(
      geoBell,
      (c, x, y) => {
        const h = clamp((y - yLowB) / spanB, 0, 1)
        c.copy(new THREE.Color(pal.stemColor)).lerp(new THREE.Color(pal.leafColor), 0.3)
        c.lerp(new THREE.Color(pal.throatColor), smoothstep(0.1, 0.42, h))
        c.lerp(new THREE.Color(pal.baseColor), smoothstep(0.4, 0.8, h) * 0.7)
      },
      0.9,
      0,
    )
    geoBell.computeVertexNormals()
    orientOutward(geoBell)
    const mBell = new THREE.Mesh(geoBell, mats.petal)
    mBell.name = 'Receptacle'
    mBell.castShadow = true
    mBell.receiveShadow = false
    mBell.renderOrder = 320
    return mBell
  }

  // 口沿 → 内层瓣基: 逐段插值, 避免出现折线状的多面体
  for (let i = rings.length - 1; i > 0; i--) {
    const a = rings[i]
    const b = rings[i - 1]
    for (let s = 1; s <= sub; s++) {
      const u = s / (sub + 1)
      const sm = u * u * (3 - 2 * u)
      push(lerp(a.r * k, b.r * k, sm), lerp(a.y, b.y, sm))
    }
  }
  // 顶: 收向轴心, 做成极浅的凹陷 (不能上凸 —— 向日葵的花盘正压在这一层上,
  // 凸起会从盘面中间顶出一个洞)
  push(rIn * k, yIn)
  push(rIn * 0.62, yIn - 0.004)
  push(rIn * 0.2, yIn - 0.008)
  push(0.0004, yIn - 0.011)

  const geo = new THREE.LatheGeometry(pts, phiSeg)
  const yLow = yOut - 0.13
  const span = Math.max(0.02, yIn + 0.02 - yLow)
  dressSurface(
    geo,
    (c, x, y) => {
      const h = clamp((y - yLow) / span, 0, 1)
      // 下部 (花萼/花梗那段) 是绿的, 上部 (花喉) 转成喉色 —— 两者之间平滑过渡
      // pal.* 存的是 CSS 字符串, 必须过一遍 Color, 直接 copy 会写出 NaN → 全黑
      c.copy(new THREE.Color(pal.stemColor)).lerp(new THREE.Color(pal.leafColor), 0.35)
      c.lerp(new THREE.Color(pal.throatColor), smoothstep(0.22, 0.62, h))
      c.lerp(new THREE.Color(pal.baseColor), smoothstep(0.62, 0.95, h) * 0.45)
    },
    0.86,
    0,
  )
  geo.computeVertexNormals()
  orientOutward(geo)
  const mesh = new THREE.Mesh(geo, mats.petal)
  mesh.name = 'Receptacle'
  mesh.castShadow = true
  mesh.receiveShadow = false
  mesh.renderOrder = 320
  return mesh
}

/**
 * 副冠: 水仙那圈黄色小杯。花被片是平面的, 副冠必须是一个真正的杯体才有辨识度。
 */
function buildCorona(cfg, baseRings, pal, mats) {
  if (!cfg || cfg.enabled === false) return null
  const h = Math.max(0.008, cfg.height ?? 0.06)
  const rB = Math.max(0.004, cfg.baseRadius ?? 0.018)
  const rT = Math.max(rB * 1.05, cfg.topRadius ?? 0.045)
  const ringY = baseRings && baseRings.length ? Math.min(...baseRings.map((q) => q.y)) : 0
  const y0 = (cfg.offsetY ?? 0) + ringY - 0.004
  const pts = []
  const push = (r, y) => pts.push(new THREE.Vector2(Math.max(0.0004, r), y))
  push(0.0004, y0)
  push(rB * 0.92, y0 + 0.002)
  push(rB * 1.16, y0 + h * 0.16)
  push(lerp(rB, rT, 0.55), y0 + h * 0.55)
  push(rT, y0 + h * 0.92)
  push(rT * 1.03, y0 + h)
  // 口沿翻回去, 再沿内壁下到杯底 —— 有壁厚才不是一个纸筒
  push(rT * 0.95, y0 + h * 0.99)
  push(lerp(rB, rT, 0.5) * 0.94, y0 + h * 0.6)
  push(rB * 0.78, y0 + h * 0.14)
  push(0.0004, y0 + h * 0.1)

  const geo = new THREE.LatheGeometry(pts, Math.max(24, Math.round(cfg.phiSeg ?? 48)))
  const col = new THREE.Color(cfg.color || pal.midColor || '#f0c040')
  const deep = col.clone().multiplyScalar(0.72)
  dressSurface(
    geo,
    (c, x, y) => {
      const u = clamp((y - y0) / Math.max(0.001, h), 0, 1)
      c.copy(deep).lerp(col, smoothstep(0.0, 0.55, u))
      c.offsetHSL(0, 0, 0.04 * smoothstep(0.6, 1.0, u))
    },
    0.8,
    0,
  )
  geo.computeVertexNormals()
  orientOutward(geo)
  const mesh = new THREE.Mesh(geo, mats.petal)
  mesh.name = 'Corona'
  mesh.castShadow = true
  mesh.renderOrder = 330
  return mesh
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
  // 每层花瓣基部的圆心 (半径, 高度) —— 花托的剖面必须穿过这些点
  const baseRings = []
  // 花心的小瓣只当碰撞的"静态障碍物": 它们被包在最里面, 自己不需要让位
  const coreJobs = []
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
      coreJobs.push({ geo, matrix: m, id: -1 })
      petalGeos.push(geo)
      petalCount++
    }
  }

  // 先把每层的花瓣数量算出来 —— 后面要用它反推"每个花瓣能分到多少圆周"
  const plan = []
  for (let L = 0; L < layers; L++) {
    const t = layers > 1 ? L / (layers - 1) : 0
    let count = Math.max(flower.minPerLayer ?? 3, Math.round(basePer * (1 + (flower.layerGrowth || 0) * t)))
    if (flower.symmetry > 0) count = Math.round(flower.symmetry)
    plan.push({ L, t, count })
  }

  for (const { L, t, count } of plan) {
    const yawBase = L * (flower.goldenAngle ? GOLDEN : (flower.layerYaw ?? Math.PI / Math.max(3, count)))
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
      const capWidth = (arc * (flower.widthCap ?? 5.4)) / Math.max(1e-4, petal.width)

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
        id: petalCount,
      })
      /* 瓣身法向叠压 (imbrication) —— 这是"初始姿势就不相穿"的前提
       * 同层花瓣的张角与半径几乎相同, 中面其实是**同一个回转面**: 两片在投影重叠的
       * 地方是"同一个面"而不是"贴着", 所以必然互穿 (穿模的根因, 不是求解器不够强)。
       * 真实花瓣是螺旋瓦片式叠压: 顺着方位角每一片都比前一片更靠外一个厚度。
       * 这里按同层序号做单调抬升, 相邻两片正好错开一个厚度; 整圈从 -T/2 跨到 +T/2,
       * 圆环闭合处那一处落差由最外片盖住, 而不是每两片都留一处零间距。
       * 位移从瓣爪之后渐入, 瓣基仍然贴在花托上。
       */
      const th = petal.thickness ?? 0.0024
      if (!NO_IMBRICATE) {
        imbricateBlade(
          geo,
          count > 2 ? (i - (count - 1) / 2) * th * 0.9 : 0,
          // 卷叠咬合: 瓣的左缘抬起、右缘压下 (convolute), 相邻两片是"一上一下"互相咬住的
          th * 0.75,
        )
      }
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
        id: petalCount,
      })
      // 记录每一层的"花瓣基部环": 花托必须逐环穿过这些点, 否则瓣基与花托之间会留缝
      baseRings.push({ r, y, t, count })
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
  for (const j of petalJobs) j.geo.applyMatrix4(j.matrix)

  /* 构建期真几何清障 —— 初始姿势就已经互相插进去了, 运行时解算受时间预算/钉瓣基
   * 限制只能动零点几毫米, 救不回来。这里直接在三角网格层面找相交三角对,
   * 让径向更外的那一片沿自身法线让开, 迭代到不再相交。
   * 必须在 applyMatrix4 之后 (全部在同一空间)、合并之前。
   */
  const clearance = CLIP_ON
    ? resolveClipping(petalJobs, { thickness: petal.thickness ?? 0.0024, iterations: 6 })
    : { meshes: 0, pairs: 0, hits: 0, iters: 0 }

  const byLayer = new Map()
  for (const j of petalJobs) {
    if (!byLayer.has(j.layer)) byLayer.set(j.layer, [])
    byLayer.get(j.layer).push(j.geo)
  }
  const petalGroup = new THREE.Group()
  petalGroup.name = 'Petals'

  /* ---- 落瓣顺序 ----
   * 真实的花是"外层先谢": 花瓣越靠外越早脱落, 一圈掉了再掉下一圈, 最后只剩花托和花茎。
   * 所以顺序按"离花轴的半径由大到小"排, 每层内部再按方位角打散一点,
   * 否则同一圈的花瓣会像机械一样同时消失。rank 直接写进顶点属性 aPetalId,
   * 顶点着色器里按 uShedCut 丢弃 —— 合并成一整块网格后仍然能逐片剥离。
   */
  const shedOrder = petalJobs
    .map((j, i) => ({
      i,
      id: j.id ?? i,
      r: Math.hypot(j.matrix.elements[12], j.matrix.elements[14]),
      a: Math.atan2(j.matrix.elements[14], j.matrix.elements[12]),
    }))
    .sort((p, q) => (q.r - p.r) || (p.a - q.a))
  const rankOfId = new Map()
  shedOrder.forEach((e, rank) => rankOfId.set(e.id, rank))
  const applyRank = (g) => {
    const attr = g && g.getAttribute('aPetalId')
    if (!attr) return
    const arr = attr.array
    for (let k = 0; k < arr.length; k++) {
      const id = Math.round(arr[k])
      const r = rankOfId.get(id)
      // rank 从 1 开始编号: 这样"没有这个属性的几何"(花托、副冠、花冠筒)
      // 在 WebGL 里取默认值 0 —— 正好落在保留区, 不会被当成要丢掉的花瓣。
      // 没登记上的顶点 (兜底) 同样留 0, 永远不掉。
      arr[k] = r === undefined ? 0 : r + 1
    }
    attr.needsUpdate = true
  }

  /* ---- 花瓣接触解算器 ----
   * 建一次, 跟着花头走。运行时的开合/生长会让花瓣互相压进去, 靠它每帧把位移场解出来,
   * 顶点着色器按 uv 采样 (见 materials.js 的 uPetalDisp)。
   * 静姿势先热解一次: 打开页面第一帧就是干净的, 不会看到"先扎一会儿再弹开"。
   */
  const contacts = buildPetalContacts(petalJobs, { rankOfId, hinge: 0.34, coreJobs })
  if (contacts) contacts.solve(0.5, { openAmt: 0, warmup: true, strength: 1, maxPush: 0.03 })

  // 花心最里面的几片小瓣 (core bud): 单独一个 mesh, 最后绘制 (最靠内)
  if (petalGeos.length) {
    const coreGeo = mergeGeometries(petalGeos, false)
    petalGeos.forEach((g) => g.dispose())
    applyRank(coreGeo)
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
    applyRank(g)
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

  // ---- 花托 (receptacle): 把花瓣基、萼片、花心、花茎连成一个连续实体 ----
  // 之前没有这件几何, 花瓣基悬在 (r, y) 的圆环上, 萼片又单独摆在另一个更低的环上,
  // 花茎还短一截 —— 换个视角就是"花头飘在花萼上方", 也就是用户说的"分离不贴合"。
  // 它的剖面逐环穿过花瓣基部, 所以任何视角下都看不到缝。
  const receptacle = buildReceptacle(baseRings, {
    stemTopR: opts.stemTopRadius ?? (flower.headRadius ?? 0.1) * 0.3,
    phiSeg: 56,
    profileSeg: 4,
    // 合瓣类: 花托顺着瓣片外扩方向再往上长一段, 把瓣间的 V 形缺口接住。
    // 半径不靠倾角估, 直接量最外层花瓣的顶点包络 —— 否则筒面会穿出瓣片。
    bell: flower.bell && flower.bell.enabled
      ? {
        enabled: true,
        heightFrac: flower.bell.heightFrac ?? 0.5,
        wall: (() => {
          const outer = Math.max(...petalJobs.map((j) => j.layer ?? 0))
          const ring = petalJobs.filter((j) => (j.layer ?? 0) === outer)
          let yLo = Infinity
          let yHi = -Infinity
          for (const j of ring) {
            const p = j.geo.attributes.position.array
            for (let i = 1; i < p.length; i += 3) {
              if (p[i] < yLo) yLo = p[i]
              if (p[i] > yHi) yHi = p[i]
            }
          }
          return samplePetalWall(petalJobs, outer, yLo, yHi, 24)
        })(),
      }
      : null,
  }, pal, mats)
  if (receptacle) head.add(receptacle)

  // 副冠 (水仙的黄色小杯): 花被片之外单独一轮, 直接决定"是不是水仙"
  const corona = buildCorona(opts.corona, baseRings, pal, mats)
  if (corona) head.add(corona)

  // 萼片: 花托下方一圈绿色小瓣, 向外下方翻
  const sepalCount = Math.round(opts.withCenter === false ? 3 : (opts.sepals ?? 0))
  if (sepalCount > 0) {
    const sepals = []
    const len = Math.max(0.06, (opts.sepalSize ?? 0.5) * 0.6)
    // 萼片必须长在花托口沿上, 而不是按 headRadius 另算一个环
    const rimR = baseRings.length ? Math.max(...baseRings.map((q) => q.r)) : (flower.headRadius ?? 0.1) * 0.85
    const rimY = baseRings.length ? Math.min(...baseRings.map((q) => q.y)) : 0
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
        Math.sin(yaw) * rimR * 1.02,
        rimY - 0.006,
        Math.cos(yaw) * rimR * 1.02,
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
  // 掉瓣时间线要用的每片花瓣的世界位姿 (构建时的静态姿态), 按脱落顺序排好
  head.userData.shedTotal = shedOrder.length
  head.userData.shedJobs = shedOrder.map((e, rank) => {
    const j = petalJobs[e.i]
    return {
      rank,
      matrix: j.matrix.clone(),
      len: j.len,
      wid: j.wid,
      layer: j.layer,
    }
  })
  head.userData.collisionPushes = pushes
  // 接触解算器: 纹理 + solve(), 由 sceneManager 每帧驱动
  head.userData.contacts = contacts
  head.userData.clearance = clearance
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

    // 花盘上的小花 (管状花): 黄金角螺旋排列。每朵小花做成"扁圆顶"而不是细锥,
    // 半径按面积铺满率 sqrt(π/n) 定, 相邻互相压住 → 表面是一层起伏的颗粒,
    // 不会露出底盘网格 (之前锥体太细, 底盘从缝里透出来, 整片像"筛子")。
    const n = Math.max(6, Math.round(center.count))
    const seeds = []
    const seedColorA = new THREE.Color('#20260a')
    const seedColorB = new THREE.Color('#7d5a22')
    // 铺满半径: 圆面积 / 小花数, 略放大 1.18 让相邻重叠
    const tileR = R * Math.sqrt(Math.PI / n) * 1.32
    const domeY = (rr) => topY - h * 0.4 + h * (1 - Math.pow(rr / R, 2)) * 0.96
    for (let i = 0; i < n; i++) {
      const a = i * GOLDEN + rng.jitter(0.35)
      const rr = R * Math.sqrt((i + 0.5) / n) * (0.94 + rng.jitter(0.02))
      const grow = 0.82 + 0.36 * rng.next() // 花朵大小不齐, 破掉机械感
      const rad = tileR * grow
      // 扁圆顶: 球压扁, 中心略高; 越靠外越向外倾 (真实头状花序外圈小花是斜的)
      const seed = new THREE.SphereGeometry(1, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.62)
      const lean = 0.55 * Math.pow(rr / R, 1.6)
      const q = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)),
        lean,
      )
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(Math.cos(a) * rr, domeY(rr) + rad * 0.18, Math.sin(a) * rr),
        q,
        new THREE.Vector3(rad, rad * 0.85, rad),
      )
      seed.applyMatrix4(m)
      const vc = seed.getAttribute('position').count
      const cArr = new Float32Array(vc * 3)
      const mix = rr / R
      const c = seedColorA.clone().lerp(seedColorB, smoothstep(0.42, 1.0, mix)); const vj = 0.82 + 0.26 * rng.next(); c.multiplyScalar(vj)
      for (let k = 0; k < vc; k++) {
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
  const leafType = stem.leafType ?? 'simple'
  const serration = Math.max(0, stem.leafSerration ?? 0)
  const leafThickness = Math.max(0.0005, stem.leafThickness ?? stem.leafSize * 0.012)
  const leafSeg = { uSeg: Math.max(14, seg.uSeg * 0.6), vSeg: Math.max(20, seg.vSeg * 0.55) }

  /** 单张小叶 (含锯齿、厚度、中肋) */
  // 合并前的属性对齐: 叶轴是管状几何 (position/normal/uv), 叶片还有 color/aPetal/aAO,
  // 属性集不一致时 mergeGeometries 直接返回 null, 上层 new Mesh 会在 updateMorphTargets 崩掉
  const conform = (g) => {
    const n = g.getAttribute('position').count
    if (!g.getAttribute('normal')) g.computeVertexNormals()
    if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2))
    if (!g.getAttribute('color')) {
      const c = new Float32Array(n * 3)
      const col = pal.leafColor
      for (let i = 0; i < n; i++) {
        c[i * 3] = col.r
        c[i * 3 + 1] = col.g
        c[i * 3 + 2] = col.b
      }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3))
    }
    if (!g.getAttribute('aPetal')) g.setAttribute('aPetal', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
    if (!g.getAttribute('aAO')) g.setAttribute('aAO', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1))
    // 叶片和花瓣共用同一个着色器, 所以属性集也必须一致; 叶子永不掉瓣 → 编号恒 0
    if (!g.getAttribute('aPetalId')) g.setAttribute('aPetalId', new THREE.BufferAttribute(new Float32Array(n), 1))
    return g
  }

  const blade = (len, overrides = {}) => conform(buildLeafGeometry(len, {
    seg: leafSeg,
    aspect: overrides.aspect ?? recipe.aspect,
    baseWidth: overrides.baseWidth ?? recipe.baseWidth,
    widestAt: overrides.widestAt ?? recipe.widestAt,
    tipWidth: overrides.tipWidth ?? recipe.tipWidth,
    tipShape: overrides.tipShape ?? recipe.tipShape,
    notch: overrides.notch ?? recipe.notch,
    baseColor: pal.leafColor,
    tipColor: pal.leafTipColor,
    arch: overrides.arch ?? recipe.arch,
    cup: overrides.cup ?? recipe.cup,
    droop: overrides.droop ?? recipe.droop,
    reflex: 0.04,
    keel: overrides.keel ?? 0.42,
    thickness: leafThickness * (overrides.thickScale ?? 1),
    edgeThickness: 0.5,
    serration: overrides.serration ?? serration,
    serrationFreq: overrides.serrationFreq ?? (leafType === 'simple' ? 13 : 9),
  }))

  /**
   * 复叶: 叶轴 (rachis) + 羽状排列的小叶。
   * 局部坐标系: +Z = 叶的伸展方向, +X = 侧向, +Y = 叶面法线 (与单叶一致, 由外层矩阵统一摆位)。
   * 真实羽状复叶的小叶是"对生或近对生, 顶生一枚", 所以按 pair 生成, 末尾补顶生小叶。
   */
  const compound = (len) => {
    const geos = []
    const rachisLen = len * 0.9
    const rachis = buildTaperedTube(
      [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, len * 0.012, rachisLen * 0.55), new THREE.Vector3(0, -len * 0.02, rachisLen)],
      (u) => len * 0.013 * (1 - 0.45 * u), 7, 3,
    )
    paintGeometry(rachis, pal.leafColor)
    geos.push(conform(rachis))

    if (leafType === 'ternate') {
      // 二回三出: 三根一级叶轴 (中央 + 左右 ±58°), 每根末端 3 枚小叶
      const branches = [0, 1, -1]
      for (const side of branches) {
        const yaw = side * 0.95
        const bl = len * (side === 0 ? 0.62 : 0.54)
        const mBase = new THREE.Matrix4().makeTranslation(0, 0, len * 0.06)
        mBase.multiply(new THREE.Matrix4().makeRotationY(yaw))
        // 每根一级叶轴: 2 枚侧生 + 1 枚顶生
        for (let k = 0; k < 3; k++) {
          const isTerminal = k === 2
          const gl = bl * (isTerminal ? 0.5 : 0.44)
          const g = blade(gl, { serration: serration * 0.85 })
          const m = new THREE.Matrix4()
          if (isTerminal) {
            m.makeTranslation(0, 0, bl * 0.96)
            m.multiply(new THREE.Matrix4().makeRotationX(-0.16))
          } else {
            const sgn = k === 0 ? 1 : -1
            m.makeTranslation(sgn * gl * 0.16, 0, bl * (0.42 + k * 0.3))
            m.multiply(new THREE.Matrix4().makeRotationY(sgn * 0.9))
            m.multiply(new THREE.Matrix4().makeRotationX(-0.1))
          }
          g.applyMatrix4(m)
          g.applyMatrix4(mBase)
          geos.push(g)
        }
      }
      return geos
    }

    // 羽状: (leaflets-1)/2 对侧生小叶 + 1 枚顶生小叶
    const n = Math.max(3, Math.round(stem.leaflets ?? 7))
    const pairs = Math.max(1, Math.floor((n - 1) / 2))
    for (let k = 0; k < pairs; k++) {
      const t = (k + 0.55) / (pairs + 0.55)
      const gl = len * (0.40 - 0.07 * t)
      for (const sgn of [1, -1]) {
        const g = blade(gl)
        const m = new THREE.Matrix4().makeTranslation(sgn * gl * 0.1, 0, rachisLen * t)
        m.multiply(new THREE.Matrix4().makeRotationY(sgn * (0.95 - 0.12 * t)))
        m.multiply(new THREE.Matrix4().makeRotationX(-0.12))
        g.applyMatrix4(m)
        geos.push(g)
      }
    }
    // 顶生小叶: 叶轴的延长线, 略小, 最对称
    const g = blade(len * 0.34)
    const m = new THREE.Matrix4().makeTranslation(0, 0, rachisLen * 0.995)
    m.multiply(new THREE.Matrix4().makeRotationX(-0.2))
    g.applyMatrix4(m)
    geos.push(g)
    return geos
  }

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
    const local = leafType === 'simple' ? [blade(len)] : compound(len)
    const pitch = THREE.MathUtils.degToRad(70 + rng.jitter(14))
    const m = new THREE.Matrix4().makeTranslation(at.x, at.y, at.z)
    m.multiply(new THREE.Matrix4().makeRotationY(yaw))
    m.multiply(new THREE.Matrix4().makeRotationX(pitch - Math.PI / 2))
    m.multiply(new THREE.Matrix4().makeRotationZ(rng.jitter(0.16)))
    for (const g of local) {
      g.applyMatrix4(m)
      geos.push(g)
    }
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
    // 花茎顶端半径 = 剖面的收分 (1.55 - 0.75) × 茎半径, 花托底盘要略粗于它才能盖住管口
    stemTopRadius: (params.stem.radius ?? 0.02) * 0.8,
    corona: params.flower.corona,
    ao: {
      // ?rt=0 关掉光追遮蔽 (对比用)
      enabled:
        params.quality?.rayTracing !== false &&
        !(typeof location !== 'undefined' && new URLSearchParams(location.search).get('rt') === '0'),
      rays: params.quality?.rtRays ?? 6,
    },
  })
  // head.position 先按竖直高度放, 等茎生成完再吸附到茎的真实末端 (见下面 stemData)
  head.position.y = params.stem.length
  group.add(head)

  const stemData = buildStem(params.stem, pal, mats, rngStem)
  group.add(stemData.mesh)
  // 花头必须长在茎的末端: 茎是一条有弧长的曲线, 顶端的三维位置一般低于/偏离 (0, length, 0)。
  // 直接放在 y=length 会看到花头悬在茎尖上方几个厘米 —— 也就是"分离不贴合"。
  // 这里取曲线末端的点与切线: 位置贴上去, 朝向沿茎的切向 (+Y 对齐切线)。
  if (stemData.curve && stemData.curve.getPointAt) {
    head.position.copy(stemData.curve.getPointAt(1))
    const tan = stemData.curve.getTangentAt(1)
    if (tan && tan.lengthSq() > 1e-8) {
      tan.normalize()
      head.quaternion.setFromUnitVectors(UP_Y, tan)
    }
  }
  // 花头整体前倾: 向日葵、郁金香这类是"脸朝侧前方"的, 笔直朝上会像塑料假花
  if (params.flower.tilt) head.rotateX(THREE.MathUtils.degToRad(params.flower.tilt))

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













