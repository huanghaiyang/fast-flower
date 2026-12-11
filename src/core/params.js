/**
 * 参数模型
 * ------------------------------------------------------------
 * 全部可调参数集中在这里, 面板只读写 state.params, 几何层只读这份结构。
 * 结构分五块:
 *   flower  朵型: 开放度 / 层数 / 每层花瓣数 / 层间张角与缩放
 *   petal   单片花瓣的曲面: 轮廓 (长宽/基部/最宽处/尖端) + 形变 (杯状/弓弯/反卷/褶皱/扭转/厚度)
 *   center  花心: 雄蕊群 / 花盘 / 雌蕊 / 无
 *   stem    花茎、叶片、萼片、花苞
 *   material 颜色与光照 (花瓣着色器 uniform)
 *   quality  细分与场景
 *
 * 预设只覆盖"形态 + 配色", seed 与 quality 由用户自己保留 —— 换花型不会重置种子/画质。
 */
import { PRESETS, getPreset } from './presets.js'

export { PRESETS, getPreset }

export const QUALITY_LEVELS = {
  draft: { label: '草图 (快)', uSeg: 22, vSeg: 32 },
  standard: { label: '标准', uSeg: 34, vSeg: 50 },
  high: { label: '高 (推荐)', uSeg: 50, vSeg: 74 },
  ultra: { label: '极致 (慢)', uSeg: 74, vSeg: 108 },
}

const deepClone = (v) => JSON.parse(JSON.stringify(v))

export const DEFAULT_PARAMS = {
  seed: 20261209,
  preset: 'rose',
  flower: {
    open: 0.78,            // 0 = 花苞, 1 = 完全盛开
    size: 1.0,             // 整朵花缩放
    layers: 6,             // 花瓣层数
    petalsPerLayer: 6,     // 最内层花瓣数
    layerGrowth: 0.12,     // 每向外一层花瓣数增量比例
    headRadius: 0.11,      // 花托半径
    headHeight: 0.22,      // 花瓣层沿花托的分布高度
    pitchInner: 16,        // 内层花瓣与竖直方向夹角 (度)
    pitchOuter: 88,        // 外层花瓣张角 (度)
    scaleInner: 0.55,      // 内层花瓣缩放
    scaleOuter: 1.0,       // 外层花瓣缩放
    sizeVar: 0.06,         // 逐瓣尺寸随机
    pitchJitter: 4,        // 逐瓣张角抖动 (度)
    rollJitter: 0.12,      // 逐瓣绕自身轴滚转抖动 (弧度)
    yawJitter: 0.06,       // 逐瓣方位角抖动 (弧度)
    goldenAngle: true,     // 层间按黄金角错位
    symmetry: 0,           // >0 时把每层花瓣数强制为该值 (0 = 不限制)
    rimStart: 0.42,        // 最内层花瓣所在的相对半径; 向日葵要让开中央花盘 → 接近 1
    tilt: 0,               // 花头整体前倾 (度); 向日葵要脸朝侧前方
  },
  petal: {
    length: 0.78,          // 花瓣长度 (世界单位, 1 ≈ 10cm)
    width: 0.72,           // 最大宽度
    baseWidth: 0.12,       // 基部半宽 / 最大半宽
    widestAt: 0.42,        // 最宽处位置 (0..1)
    claw: 0.35,            // 瓣爪收窄: 0 = 一离瓣根就张开, 1 = 前段保持窄柄再展成瓣身
    tipShape: 'round',     // round | point | notch | spatula
    tipWidth: 0.22,        // 尖端半宽比
    notch: 0.0,            // 尖端凹缺深度 (相对长度)
    cup: 0.38,             // 横向杯状内凹
    arch: 0.16,            // 纵向弓弯 (中段上拱)
    droop: 0.08,           // 尖端下垂
    reflex: 0.35,          // 边缘反卷 (负值前卷)
    twist: 0.22,           // 沿长度的扭转 (弧度)
    ruffle: 0.06,          // 边缘褶皱幅度
    ruffleFreq: 2.4,       // 褶皱频率 (沿长度的波数)
    ruffleVar: 0.7,        // 逐瓣褶皱相位/幅度随机
    asym: 0.07,            // 左右不对称
    plump: 0.12,           // 中段鼓胀 (表面体积感)
    keel: 0.18,            // 中肋脊
    edgeWaveZ: 0.35,       // 褶皱沿长度方向的占比
    veinCount: 11,         // 脉纹条数 (着色器)
    thickness: 0.0085,     // 花瓣真实厚度 (双层壳体, 1 ≈ 10cm → 0.85mm)
    micro: 0.6,            // 微观起伏强度 (打碎"数学曲面"的完美高光)
    lip: 0.32,             // 边缘卷唇 (最外侧上翘, 让轮廓是弧线而不是硬边)
  },
  center: {
    type: 'stamens',       // stamens | disc | pistil | none
    count: 40,
    radius: 0.1,
    length: 0.18,
    anther: 0.032,
    spread: 0.7,
  },
  stem: {
    length: 1.75,
    bend: 0.12,
    radius: 0.03,
    style: 'smooth',       // smooth | thorny | hairy  — 玫瑰花茎有刺, 向日葵茎有硬毛
    leaves: 3,
    leafSize: 0.55,
    leafShape: 'ovate',    // ovate | lanceolate | cordate | linear | needle
    leafArrangement: 'alternate', // alternate | opposite | whorled
    sepals: 5,
    sepalsSize: 0.5,
    buds: 0,
  },
  material: {
    baseColor: '#d94a72',
    midColor: '#ffd7e2',   // 三段渐变的中段色: 基部 → 中段 → 瓣尖
    tipColor: '#ffd7e2',
    gradMode: 'length',    // length (三段渐变) | solid (纯基色)
    gradPos: 0.55,         // 中段色出现的位置
    throatColor: '#8e1f43',
    veinStrength: 0.38,
    translucency: 0.8,
    sheen: 0.6,
    roughness: 0.52,
    detail: 1.0,           // 表面微观细节强度 (表皮细胞 + 纵向纤维 + 色素斑), 0 = 完全光滑的数学曲面
    // 0.92: 瓣身接近不透明保体积, 薄边缘再降到 ~0.77 —— 整片都用 0.9 会把花头混成
    // 一团没有层次的雾 (前后瓣叠加后花心暗部被提亮, 深杯变扁花)
    opacity: 0.92,          // 花瓣不透明度: 1 = 完全不透明 (关闭 alpha 混合), <1 = 半透明
    emissive: 0.0,
    // 自发光: 独立于光照的一路光源, 不吃阴影/遮蔽。分布 all | tip | base
    emissiveColor: '#ff6fa5',
    emissiveMode: 'all',
    centerGlow: 0.0,        // 花心自发光 (花药/花盘/柱头), 泛光后会变成一圈光
    centerColor: '#f2c14e',
    stemColor: '#3f7a3a',
    leafColor: '#356b35',
    leafTipColor: '#7bbf58',
  },
  quality: {
    level: 'high',
    adaptive: true,
    shadow: true,
    // 光追遮蔽: 构建时对花瓣发射光线求交, 把"天光被挡掉多少"烘进顶点
    rayTracing: true,
    rtRays: 6,
    bloom: true,
    bloomStrength: 1.0,    // 泛光强度: 只有超过阈值的高亮 (自发光/高光) 才会溢出
    // 阈值比较的是"tone mapping 之后的显示亮度" (1.0 = 纯白, 米白背景约 0.94):
    // 0.99 只会切到真正被自发光推满的像素
    bloomThreshold: 0.99,
    autoRotate: false,
    background: 'studio',
    // 布尔量必须是真布尔: 之前这里写成字符串 'off', 而 'off' 在 JS 里为真 —
    // 顶栏「线框」按钮的 active 判定和 ToggleRow 的类型校验全错, 第一次点击等于没反应。
    wireframe: false,
    ground: true,
  },
  // 环境风与四种物性: 全部在顶点着色器里算, 不占 CPU、不影响生成速度
  wind: {
    strength: 0.6,   // 风力总强度 (0 = 静止)
    dirDeg: 35,      // 风向 (度, 绕 Y 轴)
    gust: 0.85,      // 阵风起伏: 0 = 恒定风, 1.5 = 忽大忽小
    soft: 1.0,       // 软体弯曲 (整株被压弯的程度)
    jelly: 0.7,      // 果冻回弹 (花头保体积挤压)
    cloth: 1.0,      // 布料飘动 (花瓣自由端)
    // 求解器参数: 三个量决定"被吹弯之后怎么回来", 而不是"最终在哪"
    stiffness: 1.0,  // 刚度: 越大回得越快越硬 (固有频率 ∝ √刚度)
    damping: 0.35,   // 阻尼比: 0.1 = 大幅过冲余震, 1.0 = 几乎不过冲
    inertia: 1.0,    // 惯性耦合: 茎干加速度传给花头果冻的比例
  },

  // 动画: 花瓣开合 (呼吸式) 与落瓣
  anim: {
    openPlay: false,      // 自动开合循环
    openAmount: 26,       // 收拢幅度 (度)
    openPeriod: 6.5,      // 一个来回的秒数
    openManual: 0,        // 手动开合 0..100 (%), 不开自动循环时用它
    fall: false,          // 落瓣
    fallRate: 4,          // 每秒掉落片数
    fallWind: 1.0,        // 落瓣受风影响 (0 = 垂直落下)
    fallLife: 7,          // 单片存活秒数
  },
}

/** 生成一份可编辑的默认参数 */
export function createParams(presetId = 'rose') {
  const base = deepClone(DEFAULT_PARAMS)
  applyPresetToParams(base, presetId, { keepSeed: true })
  return base
}

/** 把预设深合并进一份参数, 未列出的字段保持原值 */
export function applyPresetToParams(params, presetId, { keepSeed = true } = {}) {
  const preset = getPreset(presetId)
  const seed = params.seed
  for (const group of ['flower', 'petal', 'center', 'stem', 'material']) {
    if (!preset[group]) continue
    for (const [k, v] of Object.entries(preset[group])) {
      params[group][k] = typeof v === 'object' ? deepClone(v) : v
    }
  }
  params.preset = preset.id
  if (keepSeed) params.seed = seed
  return params
}

export function cloneParams(params) {
  return deepClone(params)
}

/**
 * 当前画质档位的细分段数。
 * 自适应: 按"层数 × 每层花瓣数"估算顶点量, 超过 30 万就把 u/v 同比缩小,
 * 保证拖动滑杆时不会因为某个花型花瓣特别多而卡死。
 */
export function resolveSegments(params) {
  const level = QUALITY_LEVELS[params.quality.level] || QUALITY_LEVELS.high
  let uSeg = level.uSeg
  let vSeg = level.vSeg
  if (params.quality.adaptive) {
    const layers = Math.max(1, Math.round(params.flower.layers))
    const per = Math.max(1, Math.round(params.flower.petalsPerLayer))
    const estimated = layers * per * 2.4
    const budgetVerts = 1200000 // 双层壳体后预算翻倍: 目标是"面数够高", 但不是无限
    const shell = (params.petal?.thickness ?? 0) > 0.0001 ? 2 : 1
    const perPetal = (uSeg + 1) * (vSeg + 1) * shell
    if (estimated * perPetal > budgetVerts) {
      const k = Math.sqrt(budgetVerts / (estimated * perPetal))
      uSeg = Math.max(12, Math.floor(uSeg * k))
      vSeg = Math.max(16, Math.floor(vSeg * k))
    }
  }
  return { uSeg, vSeg, label: level.label }
}