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
import { MORPHOLOGY } from './morphology.js'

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
    // 合瓣花冠 (桔梗/水仙): 花托沿瓣间向上长出一段筒, 把 V 形缺口接住
    bell: { enabled: false, heightFrac: 0.5 },
    // 副冠: 水仙那圈小杯。花被片是平的, 副冠必须是真正的杯体才认得出是水仙
    corona: { enabled: false, height: 0.06, baseRadius: 0.018, topRadius: 0.045, color: '#f2ab12', offsetY: 0 },
  },
  // 花瓣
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
    serration: 0,          // 瓣缘齿裂深度 0~1 (沿瓣长做波浪边缘)
    serrationFreq: 12,     // 齿数
    fringe: 0,             // 瓣尖流苏切齿深度 0~1 (康乃馨/剪秋罗)
    fringeFreq: 20,        // 流苏齿数
    thickness: 0.0045,     // 花瓣真实厚度 (双层壳体, 1 ≈ 10cm → 0.85mm)
    edgeThickness: 0.42,   // 边缘保留的厚度比例: 0 = 刀口, 0.45 = 圆角厚边
    micro: 0.6,            // 微观起伏强度 (打碎"数学曲面"的完美高光)
    lip: 0.32,             // 边缘卷唇 (最外侧上翘, 让轮廓是弧线而不是硬边)
    // 花瓣互穿/形变解算 (petalContact.js): 每帧算"邻瓣把这片顶开多少", 顶点着色器采样
    collision: {
      enabled: true,
      strength: 1.35,      // 位移强度: 1 = 完全让开; <1 允许轻微贴合 (软花)
      maxPush: 0.014,      // 单点最大位移 (世界单位, 1 ≈ 10cm) —— 上限防止解算发散
      smooth: 2,           // 位移场拉普拉斯平滑次数 (0 = 点状顶开, 2~3 = 整片弯)
      rate: 22,            // 收敛速度 (1/s): 越小越"软", 越大越"硬"
    },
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
    // 叶型 (来自植物志): simple 单叶 / pinnate 羽状复叶 / ternate 二回三出复叶
    leafType: 'simple',
    leaflets: 7,           // 复叶的小叶数 (含顶生小叶)
    leafSerration: 0.6,    // 叶缘锯齿深度 0~1
    leafThickness: 0.006,  // 叶片厚度 (带侧壁的厚板)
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
    // 次表面散射 (SSS): 光进入花瓣组织里乱走一段再从另一侧出来 —— 薄瓣的"透红"、
    // 逆光时瓣缘发亮、背光面不死黑, 全靠这一项。scatter=0 就退回纯表面着色。
    scatter: 0.6,           // 散射强度
    scatterPower: 2.4,      // 前向散射的聚集度: 越大越只在"逆光且看向光源"时亮
    scatterDepth: 0.6,      // 有效厚度: 越大透得越远、颜色越"糊" (真实花瓣约 0.2~0.4mm)
    scatterColor: '#ff3f68',// 散射后的颜色偏移 (光在组织里被吸收后的剩余色, 通常比瓣色更红)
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
    // 抗锯齿: 场景先渲到 RT, 画布的 antialias 对 RT 无效 —— 只能靠 RT 自带的 MSAA.
    // msaa=4 是性价比拐点 (2 有明显阶梯, 8 填充率翻倍但肉眼几乎无差)
    msaa: 4,
    // 超采样倍率: RT 按 ssaa 倍尺寸渲染再在合成 pass 里缩回, 连着色器边缘/高光锯齿一起压掉
    ssaa: 1.0,
  },
  // 后处理: 除了泛光以外的成像环节, 全部在合成 pass 里做 (线性 HDR → tonemap → 显示空间)
  post: {
    exposure: 1.0,     // 曝光: 进 tonemap 之前的线性增益
    contrast: 1.06,    // 对比度 (围绕 0.5 灰点)
    saturation: 1.04,  // 饱和度
    vignette: 0.35,    // 暗角: 把视线收到花上
    grain: 0.05,       // 胶片颗粒: 抹掉渐变的色带 (尤其米白背景)
    aberration: 0.0,   // 边缘色散 (RGB 分离), 越大越"镜头感"
  },
  // 光照: 主光/补光/轮廓光/天光。角度用「方位角 + 高度角」而不是 XYZ 坐标,
  // 因为人对"光从左边 30 度打过来"有直觉, 对方向向量没有。
  light: {
    preset: 'studio',
    // 主光: 决定明暗交界、花瓣厚度透光和自阴影方向
    keyAzim: 38,        // 方位角 (度): 0 = 正对镜头, 左负右正
    keyElev: 46,        // 高度角 (度): 90 = 正上方顶光, 0 = 与花同高
    keyIntensity: 2.35,
    keyColor: '#fff5e8',
    // 补光: 从主光反侧打过来, 只负责把暗部抬起来, 不参与阴影
    fillAzim: -118,
    fillElev: 27,
    fillIntensity: 1.0,
    fillColor: '#cfe2ff',
    // 轮廓光: 从背后擦过花缘, 勾出绒毛/半透明的边
    rimAzim: 196,
    rimElev: 34,
    rimIntensity: 1.15,
    rimColor: '#ffd9e8',
    // 天光: 上蓝下暖的半球光, 给整个场景一层无方向的底
    hemiIntensity: 0.55,
    skyColor: '#ffffff',
    groundColor: '#cbb8a4',
    // 自阴影锐度: 越大阴影边缘越硬 (对应当前 5×5 PCF 的采样半径缩放)
    shadowSoft: 1.0,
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
    // 逐片掉瓣 (凋谢): 按"外层先谢"的顺序一片一片摘下来, 掉完只剩花茎
    shed: {
      enabled: false,
      delay: 0.8,         // 开始掉之前等几秒
      gap: 0.18,          // 每片之间的间隔 (秒) —— 调大就是"慢慢谢"
      life: 9,            // 落瓣在空中活多久
      keepHead: false,    // 掉光后是否留下花托/花心 (false = 只剩花茎)
    },
    // 生长过程: 从花苞钻出来 → 茎伸长 → 花头张开。整株缩放 + 顶点开合联合实现,
    // 全程不需要重建几何 (所以拖动进度条时是实时的, 不会卡)
    growth: {
      enabled: true,      // 是否让"生长进度"作用于模型
      play: false,        // 自动循环播放
      progress: 100,      // 手动进度 0..100 (%) 0 = 花苞刚出土, 100 = 完全开放
      duration: 6,        // 自动播放一轮的秒数
      hold: 1.5,          // 长到顶后停留的秒数
    },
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
  // 副冠只属于水仙这类花: 切到别的物种时必须复位, 否则会带着上一朵的杯子
  params.flower.corona = deepClone(preset.flower?.corona ?? DEFAULT_PARAMS.flower.corona)
  for (const group of ['flower', 'petal', 'center', 'stem', 'material']) {
    if (!preset[group]) continue
    for (const [k, v] of Object.entries(preset[group])) {
      params[group][k] = typeof v === 'object' ? deepClone(v) : v
    }
  }
  params.preset = preset.id
  // 叶型/叶序/锯齿/小叶数一律以植物志数据为准 —— 这几个字段是物种的硬特征,
  // 不该由美术预设随手改。物候/配色仍然来自 preset。
  const mo = MORPHOLOGY[preset.id]
  if (mo) {
    params.stem.leafType = mo.leafType
    params.stem.leaflets = mo.leafType === 'simple' ? 1 : mo.leafType === 'ternate' ? 9 : mo.leaflets
    params.stem.leafSerration = mo.serration
    params.stem.leafArrangement = mo.leafArrangement
  }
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


