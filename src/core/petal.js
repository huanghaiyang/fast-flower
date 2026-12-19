/**
 * 花瓣参数曲面生成器 (本项目"精细曲面"的核心)
 * ------------------------------------------------------------
 * 一片花瓣 = 一张 (uSeg+1) × (vSeg+1) 的参数网格, 每个顶点依次叠加:
 *
 *   1. 轮廓   widthProfile(v)  —— 基部半宽 → 最宽处 → 尖端 (圆/尖/凹缺/匙形)
 *   2. 横向   cup / keel / plump —— 杯状内凹、中肋脊、中段鼓胀 (截面曲率)
 *   3. 纵向   arch / droop      —— 中段上拱、尖端下垂
 *   4. 反卷   reflex            —— 只作用在边缘与外侧, 模拟玫瑰/百合的外翻瓣
 *   5. 褶皱   ruffle            —— 沿长度的高频波, 同时扰动 y 与 z (边缘真的"多出料")
 *   6. 扭转   twist             —— 绕长轴旋转截面, 让瓣面不是平面
 *   7. 不对称 asym / 缺口 notch —— 左右差异与樱花式尖端凹口
 *
 * 法线由 computeVertexNormals() 在最终曲面上重算 —— 这一点决定了"精细"能不能被看见:
 * 平面花瓣即使顶点再多, 光照也是平的; 只有真实弯曲的曲面才有连续的高光带。
 *
 * 顶点属性:
 *   position / normal / uv / color (基部→花喉→尖端渐变, 逐瓣抖动)
 *   aPetal = (rand, layerT, petalT) 交给着色器做逐瓣色相/明度微差
 */
import * as THREE from 'three'

const TAU = Math.PI * 2
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
const lerp = (a, b, t) => a + (b - a) * t

/**
 * C2 幂核。
 * 直接对 |u| 取非整数次幂是建模里的老陷阱: 指数 < 2 时 |u|^e 在 u=0 处二阶导
 * 发散 (f'' ∝ |u|^(e-2) → ∞), 曲率无穷大 —— 中肋与反卷的起点就会压成一条
 * 无限尖的棱, 高光在那里收成一根亮丝, 而且无论怎么平滑法线都抹不掉。
 * 先过一道 smoothstep(0,1,t)(近 0 处 ≈ 3t²)再取幂, 近 0 处等价于 t^(2e),
 * 二阶导连续、曲率为 0, 中肋是一道柔和的缓脊; 中远段形状与原曲线基本一致。
 */
function c2pow(t, e) {
  const x = clamp(t, 0, 1)
  const s = x * x * (3 - 2 * x)
  return Math.pow(s, e)
}

/**
 * 半宽轮廓: 返回 [0.012, 1.6] 的相对半宽。
 * peak 之前用 sin 上升, 之后按 tipShape 决定收窄速率:
 *   point   —— 收得快, 形成尖瓣 (百合/荷花)
 *   notch   —— 收得慢, 留出两个圆钝的裂片 (樱花)
 *   spatula —— 先窄后宽, 末端像小勺 (菊花舌瓣)
 *   round   —— 平滑收口 (玫瑰/牡丹)
 */
function widthProfile(v, p) {
  const peak = clamp(p.widestAt, 0.08, 0.92)
  const base = clamp(p.baseWidth, 0.01, 1.5)
  const tip = clamp(p.tipWidth, 0.0, 1.5)
  let w
  if (v <= peak) {
    const t = v / peak
    // 基部窄爪 → 最宽处。两条曲线之间插值:
    //   s1 = sin^1.2  —— 一离开瓣根就迅速张开, 底面像块直接怼进花托的圆片
    //   s2 = smoothstep^1.6 —— 前 20% 一直保持窄柄, 之后才张成瓣身, 这才是瓣爪
    const s1 = Math.pow(Math.sin(t * Math.PI * 0.5), 1.2)
    const s2 = Math.pow(t * t * (3 - 2 * t), 1.6)
    const clawT = clamp(p.claw ?? 0, 0, 1)
    w = base + (1 - base) * (s1 + (s2 - s1) * clawT)
  } else {
    const t = (v - peak) / (1 - peak)
    if (p.tipShape === 'point') {
      // 尖瓣: 干净地收到一个点 (百合/郁金香)
      w = Math.pow(1 - t, 1.05 + 0.9 * tip)
    } else if (p.tipShape === 'notch') {
      // 裂瓣: 收得慢, 末端保留宽度, 再由 notch 参数在中间压出缺口
      w = tip + (1 - tip) * Math.pow(Math.cos(t * Math.PI * 0.5), 0.55)
    } else if (p.tipShape === 'spatula') {
      w = tip + (1 - tip) * Math.pow(Math.cos(t * Math.PI * 0.5), 0.3)
      w += 0.3 * Math.exp(-Math.pow((t - 0.66) / 0.18, 2))
    } else {
      // 圆瓣: 超椭圆 (1 - t^n)^(1/m)
      //   tip 小 → 接近椭圆, 圆头收口;  tip 大 → 一直保持宽度, 末端才快速倒角
      //   这样末端是"带圆角的宽端", 而不是被一刀切平的直边
      const n = 2 + 4 * tip
      const m = 2 + 2 * tip
      w = Math.pow(Math.max(0, 1 - Math.pow(t, n)), 1 / m)
    }
  }
  return Math.max(0.008, w)
}

function toColor(hex) {
  return new THREE.Color().setStyle(hex || '#ffffff')
}

/**
 * 生成单片花瓣几何 (局部坐标: X 横跨, Z 沿长度, Y 为瓣面法线方向)。
 *
 * @param {object} p      petal 参数 (params.petal)
 * @param {object} seg    {uSeg, vSeg}
 * @param {object} [vary] 逐瓣变化: lengthScale / widthScale / rufflePhase / ruffleScale /
 *                        asymScale / tint / tipShift
 * @param {object} pal    {baseColor, tipColor, throatColor} 十六进制
 * @param {object} [tag]  {rand, layerT, petalT} 写入 aPetal
 * @returns {THREE.BufferGeometry}
 */
export function buildPetalGeometry(p, seg, vary = {}, pal = {}, tag = {}) {
  const uSeg = Math.max(4, Math.round(seg.uSeg))
  const vSeg = Math.max(6, Math.round(seg.vSeg))
  const length = Math.max(0.02, p.length * (vary.lengthScale ?? 1))
  const width = Math.max(0.01, p.width * (vary.widthScale ?? 1))
  const phase = vary.rufflePhase ?? 0
  const ruffleScale = vary.ruffleScale ?? 1
  const ruffle = p.ruffle * ruffleScale
  const asym = p.asym * (vary.asymScale ?? 1)
  const twist = p.twist
  const cup = p.cup
  const arch = p.arch
  const droop = p.droop
  // 反卷量随层数放大: 真实玫瑰的外瓣是往外"翻"出去的, 内瓣几乎竖直。
// 如果全朵用同一个 reflex, 所有花瓣的法线方向都一样, 整朵花会被照成一块平板。
  const reflex = p.reflex * (vary.reflexScale ?? 1)
  const plump = p.plump
  const keel = p.keel
  const tipShift = vary.tipShift ?? 0
  const micro = Math.max(0, p.micro ?? 0.5)
  // 微观起伏振幅: 之前 0.0018×length 在 5cm 的花瓣上只有 1.7mm, 高光上完全看不出来,
// 表面就成了"数学光滑" = 塑料。放到 0.005 之后高光会有细碎的流动, 才是花瓣的质感。
  // 上限压在 0.006, 再大就不再是"微"观起伏, 会变成橘子皮。
  const microAmp = length * 0.005
  const lip = p.lip ?? 0.3

  const baseC = toColor(pal.baseColor)
  const tipC = toColor(pal.tipColor)
  const midC = pal.midColor ? toColor(pal.midColor) : tipC.clone()
  const throatC = toColor(pal.throatColor)
  const gradMode = pal.gradMode ?? 'length'
  const gradPos = Math.min(0.9, Math.max(0.1, pal.gradPos ?? 0.55))
  const tint = vary.tint ?? 1
  const hueShift = vary.hueShift ?? 0
  // 逐层环境遮蔽: 内层花瓣被外层包住, 亮度天然更低, 用来补足没有自阴影的层次感
  const shade = vary.shade ?? 1
  const tintColor = new THREE.Color(tint * shade, tint * shade, tint * shade)

  // 厚度: 0 = 单层薄片 (旧行为), >0 = 双层壳体 + 侧壁 (真正有厚度的板)
  const thickness = Math.max(0, p.thickness ?? 0.008)
  const rimW = Math.max(0.0012, thickness * 0.9)
  // 边缘保留的厚度比例: 0 = 刀片 (两壳在边缘收敛到一点, 侧看是一条线),
  // 0.4~0.6 = 圆角厚边 —— 逆光时轮廓上会有一条亮带, 这是"花瓣有肉"最直接的证据
  const edgeK = clamp(p.edgeThickness ?? 0.42, 0.02, 0.95)
  // 叶缘锯齿: 沿着叶长做三角波, 只在边缘收缩宽度 → 出现真实的齿
  const serr = Math.max(0, p.serration ?? 0)
  const serrFreq = Math.max(2, p.serrationFreq ?? 11)
  // 瓣缘流苏 (康乃馨/剪秋罗): 齿在"瓣尖边缘"上, 沿宽度方向切, 与叶缘锯齿是两件事
  const fringe = Math.max(0, p.fringe ?? 0)
  const fringeFreq = Math.max(3, p.fringeFreq ?? 20)

  const vCount = (uSeg + 1) * (vSeg + 1)
  const midPos = new Float32Array(vCount * 3) // 中面 (未偏移)
  const halfT = new Float32Array(vCount) // 每点半厚度 (边缘收敛到 0)
  const uvs = new Float32Array(vCount * 2)
  const colors = new Float32Array(vCount * 3)
  const petalData = new Float32Array(vCount * 3)
  const indices = new Uint32Array(uSeg * vSeg * 6)

  const c = new THREE.Color()
  let ptr = 0 // position/color 都是 vec3, 与顶点一一对应
  let uptr = 0 // uv 是 vec2, 必须单独计数 —— 之前误用 ptr 导致 UV 全错位
  let iptr = 0
  let vIdx = 0
  // 横向各项只与 u 有关, 先按 i 预算一遍 —— 否则每个顶点都要重算 4 次 pow/exp,
  // 74×108 的细分下光这一块就是几十万次超越函数调用 (构建耗时的大头)。
  const uCol = new Float32Array(uSeg + 1)
  const uuCol = new Float32Array(uSeg + 1)
  const cupCol = new Float32Array(uSeg + 1)
  const lipCol = new Float32Array(uSeg + 1)
  const keelCol = new Float32Array(uSeg + 1)
  const refCol = new Float32Array(uSeg + 1)
  const waveCol = new Float32Array(uSeg + 1)
  for (let i = 0; i <= uSeg; i++) {
    const u = (i / uSeg) * 2 - 1
    const au = Math.abs(u)
    uCol[i] = u
    uuCol[i] = u * (u >= 0 ? 1 + asym * 0.5 : 1 - asym * 0.5)
    cupCol[i] = c2pow(au, 1.35)
    lipCol[i] = Math.pow(au, 4.0)
    keelCol[i] = Math.exp(-Math.pow(au / 0.33, 2))
    refCol[i] = c2pow(au, 2.2)
    waveCol[i] = Math.sin(u * 2.7 + phase * 0.6)
  }

  for (let j = 0; j <= vSeg; j++) {
    const v = j / vSeg
    let halfW = 0.5 * width * widthProfile(v, p)
    // 锯齿: 齿尖 = 原宽度, 齿凹 = 收进去 (三角波, 比正弦更像锯齿)
    if (serr > 0.001) {
      const tooth = Math.abs(((v * serrFreq) % 1) * 2 - 1)
      halfW *= 1 - serr * 0.18 * (1 - tooth)
    }
    const vLen = v * length

    // 杯状/反卷随长度增强, 基部收在花托里, 不做夸张弯曲
    const cupGate = smoothstep(0, 0.16, v)
    const outerGate = smoothstep(0.32, 1.0, v)
    const twistAngle = twist * Math.pow(v, 1.35)
    const ca = Math.cos(twistAngle)
    const sa = Math.sin(twistAngle)

    for (let i = 0; i <= uSeg; i++) {
      const u = uCol[i]
      const uu = uuCol[i]

      let x = uu * halfW
      let y = 0
      let z = vLen

      const au = Math.abs(u)

      // 1) 横向截面: 整片宽度的圆弧 (不是"平板 + 翘边"), 边缘再卷一道唇
      //    用 C2 幂核而不是 au^1.35: 后者在中线处曲率发散, 会留下一条亮棱
      y += cup * cupCol[i] * width * 0.55 * cupGate
      // 边缘卷唇: 最外侧 25% 快速上翘, 轮廓不再是"一刀切"的硬边
      y += lip * lipCol[i] * width * 0.5 * smoothstep(0.12, 0.55, v) * cupGate
      // 横向的非对称起伏: 截面不能是 |u| 的纯函数, 否则像机器折出来的
      y += 0.028 * width * waveCol[i] * smoothstep(0.1, 0.45, v)
      // 中肋: 用高斯脊代替 (1-|u|)^3 的尖角 —— 后者会在瓣面正中压出一条黑缝
      y -= keel * width * 0.3 * keelCol[i] * smoothstep(0.02, 0.2, v)
      y += plump * width * 0.22 * (1 - u * u) * Math.sin(Math.PI * v)

      // 2) 纵向: 中段弓弯 + 尖端下垂
      y += arch * length * 0.55 * Math.sin(Math.PI * v)
      y -= droop * length * v * v

      // 3) 边缘反卷: 只在 |u| 大、v 大处生效, 让外瓣自然外翻/内扣
      y -= reflex * length * refCol[i] * outerGate

      // 4) 褶皱: 两组不同频率的正弦叠加, 同时推动 y 与 z, 边缘才有"多余面料"
      if (ruffle > 0.0001) {
        const wave =
          Math.sin(v * p.ruffleFreq * TAU + phase + u * 0.85) +
          0.35 * Math.sin(v * p.ruffleFreq * TAU * 2.13 + phase * 1.7 + u * 1.6)
        const edge = Math.pow(au, 1.55)
        // 褶皱在基部与瓣尖都要收: 基部收是为了贴住花托, 尖端收是因为那里曲面宽度
        // 趋于 0, 同样的振幅会把边缘折成一个薄片尖刺 (轮廓上一根根"毛刺")。
        const taper = smoothstep(0.08, 0.5, v) * (1 - smoothstep(0.84, 1.0, v))
        y += wave * ruffle * length * 0.34 * edge * taper
        z += wave * ruffle * length * p.edgeWaveZ * 0.32 * edge * taper
        x += Math.sign(u) * wave * ruffle * length * 0.05 * edge * taper
      }

      // 4.5) 瓣缘流苏: 只在靠近瓣尖的一段把边界"剪"成三角齿, 齿长带随机
      if (fringe > 0.001) {
        const tipGate = smoothstep(0.5, 1.0, v)
        const s = (u * 0.5 + 0.5) * fringeFreq
        const tooth = Math.abs((s % 1) * 2 - 1) // 1 = 齿尖, 0 = 齿缝底
        const ti = Math.floor(s)
        const jit = 0.6 + 0.5 * (0.5 + 0.5 * Math.sin(ti * 12.9898))
        const cut = (1 - tooth) * jit
        z -= fringe * length * 0.19 * tipGate * cut
        x *= 1 - fringe * 0.11 * tipGate * cut
      }

      // 5) 扭转: 绕长轴旋转截面 (先绕 z 轴)
      const nx = x * ca - y * sa
      const ny = x * sa + y * ca
      x = nx
      y = ny

      // 6) 左右不对称带来的侧向弯
      x += asym * length * 0.32 * v * v

      // 7) 尖端凹缺 (樱花): 中间被拉回来, 两侧保留圆裂片
      if (p.notch > 0.0001) {
        z -= p.notch * length * smoothstep(0.42, 1.0, v) * Math.exp(-Math.pow((u + tipShift) / 0.34, 2))
      }

      // 8) 微观起伏: 打破"数学曲面"的绝对光滑, 否则高光是一条完美的数学模型带,
      //    人眼立刻判定是 CG。两组高频行程很小的位移, 足以让高光出现细碎变化。
      if (micro > 0.0001) {
        const m1 = Math.sin(u * 9.3 + v * 21.7) * Math.cos(v * 13.1 - u * 5.7)
        const m2 = Math.sin(v * 47.0 + u * 3.1) * 0.4
        y += micro * microAmp * (m1 + m2) * smoothstep(0.04, 0.3, v)
        z += micro * microAmp * 0.35 * m1 * smoothstep(0.2, 0.9, v)
      }

      const o = ptr
      midPos[o] = x
      midPos[o + 1] = y
      midPos[o + 2] = z
      // 半厚度: 离边缘 rimW 以内走"圆弧收圆", 圆弧半径≈半个瓣厚。
      // 关键是这个截面必须是圆角而不是一条竖直的窄台面: 台面与瓣面之间是硬折痕,
      // 折痕就是那条怎么都去不掉的亮边。圆弧在边缘处的切线是水平的, 上下两壳
      // 相切闭合, 边缘只剩一道很细的柔和高光。
      if (thickness > 0.0001) {
        const dEdge = Math.min((1 - au) * halfW, Math.min(v, 1 - v) * length)
        const dn = clamp(dEdge / rimW, 0, 1)
        const arc = Math.sqrt(Math.max(0, 1 - (1 - dn) * (1 - dn)))
        const floorK = edgeK * 0.12
        halfT[vIdx] = 0.5 * thickness * (floorK + (1 - floorK) * arc)
      }
      uvs[uptr] = i / uSeg
      uvs[uptr + 1] = v

      // 颜色: 花喉 (基部) → 瓣身 → 瓣尖, 支持三段渐变。
      //   单段 (base→tip) 出来的花像"泡了渐变色的纸", 真实花瓣的中段往往还有一层过渡色
      //   (玫瑰: 深玫红 → 玫红 → 浅粉; 向日葵: 橙 → 金 → 亮黄)。
      if (gradMode === 'solid') {
        c.copy(baseC)
      } else {
        c.copy(baseC)
          .lerp(midC, smoothstep(0.0, gradPos, v))
          .lerp(tipC, smoothstep(gradPos, 1.0, v) * 0.95)
      }
      c.lerp(throatC, (1 - smoothstep(0.0, 0.32, v)) * 0.9)
      c.multiply(tintColor)
      // 逐瓣色相漂移: 真实花瓣每片的色相都有细微差别 (有的偏玫红, 有的偏朱红),
      // 全朵共用一个色相+只改明度, 出来就是"同一卷红纸剪的"。
      // 幅度控制在 ±0.012 圈 (≈±4°), 再大就成杂色了。
      if (hueShift) c.offsetHSL(hueShift * 0.012, hueShift * 0.03, 0)
      colors[o] = c.r
      colors[o + 1] = c.g
      colors[o + 2] = c.b

      petalData[o] = tag.rand ?? 0.5
      petalData[o + 1] = tag.layerT ?? 0.5
      petalData[o + 2] = tag.petalT ?? 0.5

      ptr += 3
      uptr += 2
      vIdx++
    }
  }

  for (let j = 0; j < vSeg; j++) {
    for (let i = 0; i < uSeg; i++) {
      const a = j * (uSeg + 1) + i
      const b = a + 1
      const cIdx = a + (uSeg + 1)
      const d = cIdx + 1
      // 交替对角线, 避免整片网格朝同一方向"斜"
      if ((i + j) & 1) {
        indices[iptr++] = a; indices[iptr++] = cIdx; indices[iptr++] = b
        indices[iptr++] = b; indices[iptr++] = cIdx; indices[iptr++] = d
      } else {
        indices[iptr++] = a; indices[iptr++] = cIdx; indices[iptr++] = d
        indices[iptr++] = a; indices[iptr++] = d; indices[iptr++] = b
      }
    }
  }

  /* ---------- 壳体组装: 中面 → 上下两层 (+ 圆角边缘由 halfT 收敛实现) ---------- */
  // 先在中面上算一次顶点法线, 沿法线一上一下偏移就是真实的"有厚度的花瓣"。
  // 之前是单层零厚度曲面, 侧看是一条刀片, 近看必然"假"。
  //
  // ★ 偏移量必须受"局部网格尺度"约束: 瓣尖、卷唇这些地方曲率半径会小于半个瓣厚,
  //   两层壳体在那一小片里互相穿过, 屏幕上就是一块块碎裂的亮斑 / 头发丝一样的亮纹
  //   —— 这正是"建模出现波纹状"的根。按相邻顶点间距给 halfT 上一道闸门即可。
  if (thickness > 0.0001) {
    const stride = uSeg + 1
    for (let j = 0; j <= vSeg; j++) {
      for (let i = 0; i <= uSeg; i++) {
        const k = j * stride + i
        const ax = midPos[k * 3]
        const ay = midPos[k * 3 + 1]
        const az = midPos[k * 3 + 2]
        let minD2 = Infinity
        const probe = (ii, jj) => {
          if (ii < 0 || ii > uSeg || jj < 0 || jj > vSeg) return
          const q = jj * stride + ii
          const dx = midPos[q * 3] - ax
          const dy = midPos[q * 3 + 1] - ay
          const dz = midPos[q * 3 + 2] - az
          const d2 = dx * dx + dy * dy + dz * dz
          if (d2 > 1e-12 && d2 < minD2) minD2 = d2
        }
        probe(i - 1, j); probe(i + 1, j); probe(i, j - 1); probe(i, j + 1)
        if (isFinite(minD2)) {
          const cap = Math.sqrt(minD2) * 0.42
          if (halfT[k] > cap) halfT[k] = cap
        }
      }
    }
  }

  const midGeo = new THREE.BufferGeometry()
  midGeo.setAttribute('position', new THREE.BufferAttribute(midPos, 3))
  midGeo.setIndex(new THREE.BufferAttribute(indices, 1))
  midGeo.computeVertexNormals()
  const nMid = midGeo.getAttribute('normal').array
  midGeo.dispose()

  // ★ 偏移用的法线必须先抹平一道。
  //   花瓣中肋(riffle/keel)与瓣缘反卷都是 C1 断开的"折痕": 折痕两侧的法线突变,
  //   上下两层壳沿各自法线偏移后会在折痕处张开一条缝 —— 屏幕上就是许多根细长的
  //   亮片/亮丝, 看着像模型"开裂"。把法线在 4 邻域上做两轮平滑, 折痕变成圆角,
  //   偏移场连续, 缝就没了。
  if (thickness > 0.0001) {
    const stride = uSeg + 1
    const tmp = new Float32Array(nMid.length)
    for (let pass = 0; pass < 2; pass++) {
      for (let j = 0; j <= vSeg; j++) {
        for (let i = 0; i <= uSeg; i++) {
          const k = j * stride + i
          let sx = nMid[k * 3] * 2
          let sy = nMid[k * 3 + 1] * 2
          let sz = nMid[k * 3 + 2] * 2
          let wsum = 2
          const add = (ii, jj) => {
            if (ii < 0 || ii > uSeg || jj < 0 || jj > vSeg) return
            const q = jj * stride + ii
            sx += nMid[q * 3]; sy += nMid[q * 3 + 1]; sz += nMid[q * 3 + 2]
            wsum += 1
          }
          add(i - 1, j); add(i + 1, j); add(i, j - 1); add(i, j + 1)
          const inv = 1 / Math.max(1e-6, Math.hypot(sx, sy, sz))
          tmp[k * 3] = sx * inv
          tmp[k * 3 + 1] = sy * inv
          tmp[k * 3 + 2] = sz * inv
          void wsum
        }
      }
      nMid.set(tmp)
    }
  }

  const layers = thickness > 0.0001 ? 2 : 1
  const total = layers * vCount
  const positions = new Float32Array(total * 3)
  const uvsOut = new Float32Array(total * 2)
  const colorsOut = new Float32Array(total * 3)
  const petalOut = new Float32Array(total * 3)

  for (let k = 0; k < vCount; k++) {
    const o3 = k * 3
    const o2 = k * 2
    const x = midPos[o3]
    const y = midPos[o3 + 1]
    const z = midPos[o3 + 2]
    const h = halfT[k]
    const nx = nMid[o3] * h
    const ny = nMid[o3 + 1] * h
    const nz = nMid[o3 + 2] * h
    positions[o3] = x + nx
    positions[o3 + 1] = y + ny
    positions[o3 + 2] = z + nz
    if (layers === 2) {
      const b3 = (vCount + k) * 3
      positions[b3] = x - nx
      positions[b3 + 1] = y - ny
      positions[b3 + 2] = z - nz
    }
    // 两层共用同一套 uv/color, 只是各复制一份
    uvsOut[o2] = uvs[o2]
    uvsOut[o2 + 1] = uvs[o2 + 1]
    colorsOut[o3] = colors[o3]
    colorsOut[o3 + 1] = colors[o3 + 1]
    colorsOut[o3 + 2] = colors[o3 + 2]
    petalOut[o3] = petalData[o3]
    petalOut[o3 + 1] = petalData[o3 + 1]
    petalOut[o3 + 2] = petalData[o3 + 2]
    if (layers === 2) {
      const b3 = (vCount + k) * 3
      const b2 = (vCount + k) * 2
      uvsOut[b2] = uvs[o2]
      uvsOut[b2 + 1] = uvs[o2 + 1]
      colorsOut[b3] = colors[o3]
      colorsOut[b3 + 1] = colors[o3 + 1]
      colorsOut[b3 + 2] = colors[o3 + 2]
      petalOut[b3] = petalData[o3]
      petalOut[b3 + 1] = petalData[o3 + 1]
      petalOut[b3 + 2] = petalData[o3 + 2]
    }
  }

  const idxList = []
  for (let i = 0; i < indices.length; i++) idxList.push(indices[i])
  if (layers === 2) {
    // 下层的绕序必须反转, 否则闭合壳体的朝向是错的
    for (let i = 0; i < indices.length; i += 3) {
      idxList.push(indices[i] + vCount, indices[i + 2] + vCount, indices[i + 1] + vCount)
    }
    // 侧壁: 把上下两壳的边界环缝起来。没有它, 双层壳体其实是一个"开口信封" ——
    // 掠射角上能透过缝看到背面, 轮廓就成了一条硬线, 厚度白加了。
    const rowStride = uSeg + 1
    const quad = (ta, tb) => {
      const A = ta
      const B = tb
      const C = tb + vCount
      const D = ta + vCount
      idxList.push(A, B, C, A, C, D)
    }
    for (let j = 0; j < vSeg; j++) {
      const a = j * rowStride
      const b = (j + 1) * rowStride
      quad(a, b) // 左边缘 i = 0
      quad(a + uSeg, b + uSeg) // 右边缘
    }
    const last = vSeg * rowStride
    for (let i = 0; i < uSeg; i++) {
      quad(i, i + 1) // 基部 j = 0
      quad(last + i, last + i + 1) // 瓣尖 j = vSeg
    }
  }
  const outIdx = new Uint32Array(idxList)

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(uvsOut, 2))
  geo.setAttribute('color', new THREE.BufferAttribute(colorsOut, 3))
  geo.setAttribute('aPetal', new THREE.BufferAttribute(petalOut, 3))
  // 光追遮蔽: 默认全亮 (=1), 由 flowerBuilder 在构建后烘进真实值
  geo.setAttribute('aAO', new THREE.BufferAttribute(new Float32Array(positions.length / 3).fill(1), 1))
  // 逐瓣编号: 顶花落瓣时片选要"整片整片地掉", 只能在顶点上带一个瓣号,
  // 合并成一个 mesh 之后仍然能按片丢弃 (改成花瓣号 → 丢弃顺序号的映射后重写)
  geo.setAttribute('aPetalId', new THREE.BufferAttribute(new Float32Array(positions.length / 3).fill(vary.id ?? -1), 1))
  geo.setIndex(new THREE.BufferAttribute(outIdx, 1))
  geo.computeVertexNormals()
  geo.computeBoundingSphere()

  /* 接触解算代理 (接触网格)
   * ------------------------------------------------------------
   * 运行时"禁止花瓣互穿"不可能在 50 万个顶点上解: 每帧扫一遍就是几百万次相交测试。
   * 但花瓣是一张光滑曲面, 只需要在一张 5×7 的小网格上解出位移场, 再让顶点着色器
   * 用 uv 双线性插值把位移铺回整片 —— 解算量降到千级, 而画面上的形变是连续的。
   * 这里存的是 **中面** (midPos, 未做厚度偏移) 与每点的半厚度, 接触判断必须在
   * 中面上做: 拿偏移后的外壳去比, 每片都会"自己扎自己"。
   */
  {
    const NU = Math.min(uSeg + 1, 5)
    const NV = Math.min(vSeg + 1, 7)
    const gp = new Float32Array(NU * NV * 3)
    const gh = new Float32Array(NU * NV)
    for (let b = 0; b < NV; b++) {
      const j = Math.round((b / (NV - 1)) * vSeg)
      for (let a = 0; a < NU; a++) {
        const i = Math.round((a / (NU - 1)) * uSeg)
        const src = (j * (uSeg + 1) + i) * 3
        const dst = (b * NU + a) * 3
        gp[dst] = midPos[src]
        gp[dst + 1] = midPos[src + 1]
        gp[dst + 2] = midPos[src + 2]
        gh[b * NU + a] = halfT[j * (uSeg + 1) + i]
      }
    }
    geo.userData.contactGrid = { nu: NU, nv: NV, pos: gp, halfT: gh }
  }

  return geo
}

/**
 * 叶片 / 萼片: 同一套曲面算法, 换成"细长 + 尖端 + 强中肋"的配方。
 * 之所以复用而不是另写一套, 是因为叶片的卷曲、褶皱、厚度需求与花瓣完全同构。
 */
export function buildLeafGeometry(size, opts = {}) {
  const seg = opts.seg || { uSeg: 18, vSeg: 26 }
  const leaf = {
    length: size,
    width: size * (opts.aspect ?? 0.62),
    baseWidth: opts.baseWidth ?? 0.2,
    widestAt: opts.widestAt ?? 0.3,
    tipShape: opts.tipShape ?? 'point',
    tipWidth: opts.tipWidth ?? 0.03,
    notch: opts.notch ?? 0,
    cup: opts.cup ?? 0.16,
    arch: opts.arch ?? 0.24,
    droop: opts.droop ?? 0.1,
    reflex: opts.reflex ?? 0.05,
    twist: 0.05,
    ruffle: 0.012,
    ruffleFreq: 2.2,
    ruffleVar: 0.3,
    asym: 0.04,
    plump: 0.06,
    keel: opts.keel ?? 0.42,
    edgeWaveZ: 0.15,
    veinCount: 3,
    // 叶片的厚度由调用方给 (真实叶片 0.2~0.5mm, 但完全按比例做会看不见,
    // 这里取"能看见但不夸张"的量级), 边缘保留较高比例 → 叶缘是一条圆边而不是刀口
    thickness: opts.thickness ?? size * 0.012,
    edgeThickness: opts.edgeThickness ?? 0.5,
    serration: opts.serration ?? 0,
    serrationFreq: opts.serrationFreq ?? 11,
    micro: 0.35,
  }
  return buildPetalGeometry(leaf, seg, {}, {
    baseColor: opts.baseColor,
    tipColor: opts.tipColor,
    throatColor: opts.baseColor,
  }, { rand: 0.3, layerT: 0, petalT: 0 })
}





