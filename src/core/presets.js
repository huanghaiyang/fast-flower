/**
 * 花型预设库
 * ------------------------------------------------------------
 * 每个预设只描述"形态 + 配色", 不包含 seed 与画质 —— 换花型不会重置随机种子。
 * 字段与 params.js 的 DEFAULT_PARAMS 同构, 未列出的字段沿用默认值。
 */
export const PRESETS = [
  {
    id: 'rose',
    name: '玫瑰',
    emoji: '🌹',
    desc: '层叠螺旋, 边缘外翻',
    flower: { open: 0.85, size: 1.0, layers: 7, petalsPerLayer: 6, layerGrowth: 0.45, goldenAngle: true, headRadius: 0.098, headHeight: 0.34, pitchInner: 2, pitchOuter: 48, scaleInner: 0.55, scaleOuter: 0.78, coreBud: 3, sizeVar: 0.075, pitchJitter: 7.5, rollJitter: 0.22, yawJitter: 0.09 },
    petal: { length: 0.96, width: 0.74, baseWidth: 0.18, widestAt: 0.52, claw: 0.8, tipShape: 'round', tipWidth: 0.44, notch: 0, cup: 0.86, arch: 0.06, droop: 0.12, reflex: 0.26, twist: 0.08, ruffle: 0.05, ruffleFreq: 2.2, ruffleVar: 0.55, asym: 0.05, plump: 0.28, keel: 0.14, edgeWaveZ: 0.3 },
    center: { type: 'stamens', count: 34, radius: 0.09, length: 0.16, anther: 0.026, spread: 0.5 },
    stem: { length: 1.7, bend: 0.1, radius: 0.028, leaves: 3, leafSize: 0.52, sepals: 5, sepalsSize: 0.55, buds: 0 },
    material: { baseColor: '#8e0c33', tipColor: '#d4557a', throatColor: '#3d0413', veinStrength: 0.26, translucency: 0.42, sheen: 0.38, roughness: 0.52, emissive: 0.0, centerColor: '#e8c25a', stemColor: '#3d6f36', leafColor: '#2f5f30', leafTipColor: '#6ea84e' },
  },
  {
    id: 'peony',
    name: '牡丹',
    emoji: '🌺',
    desc: '宽大褶皱, 富丽层叠',
    flower: { open: 0.84, size: 1.05, layers: 7, petalsPerLayer: 7, layerGrowth: 0.1, headRadius: 0.13, headHeight: 0.28, pitchInner: 10, pitchOuter: 84, scaleInner: 0.5, scaleOuter: 1.05, sizeVar: 0.08, pitchJitter: 8, rollJitter: 0.2, yawJitter: 0.1 },
    petal: { length: 0.9, width: 0.95, baseWidth: 0.17, widestAt: 0.45, claw: 0.6, tipShape: 'round', tipWidth: 0.3, notch: 0, cup: 0.52, arch: 0.16, droop: 0.05, reflex: 0.18, twist: 0.12, ruffle: 0.1, ruffleFreq: 3.2, ruffleVar: 0.55, asym: 0.09, plump: 0.2, keel: 0.1, edgeWaveZ: 0.45 },
    center: { type: 'stamens', count: 58, radius: 0.12, length: 0.16, anther: 0.03, spread: 0.6 },
    stem: { length: 1.55, bend: 0.08, radius: 0.034, leaves: 3, leafSize: 0.62, sepals: 5, sepalsSize: 0.6, buds: 0 },
    material: { baseColor: '#d8497a', tipColor: '#f79ab8', throatColor: '#a82a56', veinStrength: 0.32, translucency: 0.6, sheen: 0.45, roughness: 0.55, emissive: 0.0, centerColor: '#f0c852', stemColor: '#3f7337', leafColor: '#356b33', leafTipColor: '#7cbc5a' },
  },
  {
    id: 'cherry',
    name: '樱花',
    emoji: '🌸',
    desc: '五瓣缺口, 细长花蕊',
    flower: { open: 0.88, size: 0.9, layers: 1, petalsPerLayer: 5, layerGrowth: 0, headRadius: 0.045, headHeight: 0.04, pitchInner: 72, pitchOuter: 72, scaleInner: 1, scaleOuter: 1, sizeVar: 0.035, pitchJitter: 5, rollJitter: 0.08, yawJitter: 0.02 },
    petal: { length: 0.64, width: 0.58, baseWidth: 0.1, widestAt: 0.5, tipShape: 'notch', tipWidth: 0.44, notch: 0.22, cup: 0.22, arch: 0.1, droop: 0.05, reflex: 0.06, twist: 0.05, ruffle: 0.03, ruffleFreq: 2, ruffleVar: 0.4, asym: 0.03, plump: 0.08, keel: 0.08, edgeWaveZ: 0.2, veinCount: 9 },
    center: { type: 'stamens', count: 40, radius: 0.055, length: 0.2, anther: 0.017, spread: 0.8 },
    stem: { length: 1.75, bend: 0.14, radius: 0.022, leaves: 2, leafSize: 0.5, sepals: 5, sepalsSize: 0.42, buds: 0 },
    material: { baseColor: '#f08aae', tipColor: '#ffc9dc', throatColor: '#c65c86', veinStrength: 0.3, translucency: 0.65, sheen: 0.4, roughness: 0.58, emissive: 0.02, centerColor: '#f5d36b', stemColor: '#4c7b40', leafColor: '#3d7338', leafTipColor: '#86c060' },
  },
  {
    id: 'lily',
    name: '百合',
    emoji: '🌼',
    desc: '六瓣强反卷, 长雄蕊',
    flower: { open: 0.82, size: 1.0, layers: 2, petalsPerLayer: 3, layerGrowth: 0, headRadius: 0.062, headHeight: 0.1, pitchInner: 40, pitchOuter: 68, scaleInner: 0.86, scaleOuter: 1.0, sizeVar: 0.04, pitchJitter: 3, rollJitter: 0.08, yawJitter: 0.03 },
    petal: { length: 1.24, width: 0.62, baseWidth: 0.12, widestAt: 0.4, tipShape: 'point', tipWidth: 0.04, notch: 0, cup: 0.62, arch: 0.06, droop: 0.08, reflex: 0.2, twist: 0.05, ruffle: 0.04, ruffleFreq: 2.2, ruffleVar: 0.5, asym: 0.04, plump: 0.1, keel: 0.24, edgeWaveZ: 0.2, veinCount: 7 },
    center: { type: 'stamens', count: 6, radius: 0.055, length: 0.58, anther: 0.062, spread: 0.9 },
    stem: { length: 2.0, bend: 0.1, radius: 0.03, leaves: 4, leafSize: 0.7, sepals: 0, sepalsSize: 0, buds: 0 },
    material: { baseColor: '#fdf3f0', tipColor: '#e88ba4', throatColor: '#d8d06a', veinStrength: 0.34, translucency: 0.7, sheen: 0.45, roughness: 0.5, emissive: 0.015, centerColor: '#e8b84a', stemColor: '#3d7137', leafColor: '#336b33', leafTipColor: '#74b552' },
  },
  {
    id: 'tulip',
    name: '郁金香',
    emoji: '🌷',
    desc: '深杯闭合, 圆润厚重',
    flower: { open: 0.45, size: 1.0, layers: 2, petalsPerLayer: 3, layerGrowth: 0, headRadius: 0.07, headHeight: 0.15, pitchInner: 4, pitchOuter: 26, scaleInner: 0.96, scaleOuter: 1.02, sizeVar: 0.03, pitchJitter: 2, rollJitter: 0.05, yawJitter: 0.02 },
    petal: { length: 1.06, width: 0.66, baseWidth: 0.32, widestAt: 0.4, tipShape: 'round', tipWidth: 0.14, notch: 0, cup: 0.82, arch: -0.05, droop: 0.0, reflex: -0.06, twist: 0.03, ruffle: 0.015, ruffleFreq: 2, ruffleVar: 0.2, asym: 0.02, plump: 0.24, keel: 0.04, edgeWaveZ: 0.1, veinCount: 7 },
    center: { type: 'pistil', count: 3, radius: 0.05, length: 0.18, anther: 0.02, spread: 0.4 },
    stem: { length: 1.85, bend: 0.06, radius: 0.032, leaves: 3, leafSize: 0.75, sepals: 0, sepalsSize: 0, buds: 0 },
    material: { baseColor: '#cf2440', tipColor: '#ea5b74', throatColor: '#5c0e28', veinStrength: 0.26, translucency: 0.7, sheen: 0.5, roughness: 0.45, emissive: 0.0, centerColor: '#e8c05a', stemColor: '#3f7a3f', leafColor: '#35703a', leafTipColor: '#74b45c' },
  },
  {
    id: 'sunflower',
    name: '向日葵',
    emoji: '🌻',
    desc: '放射花瓣, 致密花盘',
    flower: { open: 0.9, size: 1.1, layers: 2, petalsPerLayer: 18, layerGrowth: 0.45, headRadius: 0.4, headHeight: 0.05, pitchInner: 84, pitchOuter: 90, scaleInner: 0.92, scaleOuter: 1.0, sizeVar: 0.07, pitchJitter: 5, rollJitter: 0.15, yawJitter: 0.03 },
    petal: { length: 0.95, width: 0.3, baseWidth: 0.5, widestAt: 0.45, tipShape: 'round', tipWidth: 0.5, notch: 0.04, cup: 0.08, arch: 0.05, droop: 0.03, reflex: 0.05, twist: 0.08, ruffle: 0.04, ruffleFreq: 3.2, ruffleVar: 0.6, asym: 0.02, plump: 0.03, keel: 0.05, edgeWaveZ: 0.25, veinCount: 3 },
    center: { type: 'disc', count: 320, radius: 0.44, length: 0.09, anther: 0.012, spread: 0.5 },
    stem: { length: 2.25, bend: 0.08, radius: 0.042, leaves: 3, leafSize: 0.9, sepals: 6, sepalsSize: 0.7, buds: 0 },
    material: { baseColor: '#e8960f', tipColor: '#ffcf4e', throatColor: '#b4660d', veinStrength: 0.28, translucency: 0.75, sheen: 0.45, roughness: 0.6, emissive: 0.0, centerColor: '#4a2a14', stemColor: '#4a7a34', leafColor: '#356b30', leafTipColor: '#7ab452' },
  },
  {
    id: 'chrysanthemum',
    name: '菊花',
    emoji: '💮',
    desc: '细长舌瓣, 多层放射',
    flower: { open: 0.86, size: 1.0, layers: 7, petalsPerLayer: 14, layerGrowth: 0.1, headRadius: 0.1, headHeight: 0.2, pitchInner: 6, pitchOuter: 84, scaleInner: 0.55, scaleOuter: 1.0 },
    petal: { length: 0.92, width: 0.16, baseWidth: 0.3, widestAt: 0.5, tipShape: 'round', tipWidth: 0.05, notch: 0, cup: 0.4, arch: 0.2, droop: 0.12, reflex: 0.14, twist: 0.1, ruffle: 0.04, ruffleFreq: 4, ruffleVar: 0.6, asym: 0.04, plump: 0.05, keel: 0.12, edgeWaveZ: 0.3, veinCount: 3 },
    center: { type: 'disc', count: 60, radius: 0.09, length: 0.04, anther: 0.01, spread: 0.4 },
    stem: { length: 1.6, bend: 0.1, radius: 0.028, leaves: 3, leafSize: 0.55, sepals: 5, sepalsSize: 0.4, buds: 0 },
    material: { baseColor: '#eaa91a', tipColor: '#ffd76a', throatColor: '#a87a08', veinStrength: 0.3, translucency: 0.75, sheen: 0.42, roughness: 0.55, emissive: 0.0, centerColor: '#c99a1a', stemColor: '#3f7337', leafColor: '#356b33', leafTipColor: '#7cbc5a' },
  },
  {
    id: 'lotus',
    name: '荷花',
    emoji: '🪷',
    desc: '尖瓣大展, 莲蓬花心',
    flower: { open: 0.8, size: 1.2, layers: 4, petalsPerLayer: 7, layerGrowth: 0.06, headRadius: 0.13, headHeight: 0.24, pitchInner: 26, pitchOuter: 62, scaleInner: 0.62, scaleOuter: 1.04 },
    petal: { length: 1.0, width: 0.98, baseWidth: 0.24, widestAt: 0.46, tipShape: 'point', tipWidth: 0.12, notch: 0, cup: 0.78, arch: 0.16, droop: 0.02, reflex: 0.12, twist: 0.06, ruffle: 0.025, ruffleFreq: 2.4, ruffleVar: 0.5, asym: 0.05, plump: 0.22, keel: 0.26, edgeWaveZ: 0.25, veinCount: 13 },
    center: { type: 'pistil', count: 26, radius: 0.16, length: 0.2, anther: 0.022, spread: 0.4 },
    stem: { length: 2.0, bend: 0.05, radius: 0.038, leaves: 2, leafSize: 0.95, sepals: 4, sepalsSize: 0.55, buds: 0 },
    material: { baseColor: '#dd5f8c', tipColor: '#f7a8c4', throatColor: '#f0c04a', veinStrength: 0.32, translucency: 0.7, sheen: 0.45, roughness: 0.5, emissive: 0.01, centerColor: '#e8c65a', stemColor: '#3f7a3a', leafColor: '#356f33', leafTipColor: '#79b957' },
  },
  {
    id: 'camellia',
    name: '山茶',
    emoji: '🏵️',
    desc: '厚实圆瓣, 规整排列',
    flower: { open: 0.8, size: 1.0, layers: 5, petalsPerLayer: 7, layerGrowth: 0.08, headRadius: 0.1, headHeight: 0.2, pitchInner: 14, pitchOuter: 82, scaleInner: 0.62, scaleOuter: 1.0 },
    petal: { length: 0.84, width: 0.84, baseWidth: 0.14, widestAt: 0.46, tipShape: 'round', tipWidth: 0.26, notch: 0.02, cup: 0.48, arch: 0.14, droop: 0.04, reflex: 0.12, twist: 0.09, ruffle: 0.05, ruffleFreq: 2.6, ruffleVar: 0.5, asym: 0.05, plump: 0.24, keel: 0.1, edgeWaveZ: 0.3 },
    center: { type: 'stamens', count: 52, radius: 0.1, length: 0.14, anther: 0.024, spread: 0.55 },
    stem: { length: 1.65, bend: 0.08, radius: 0.032, leaves: 3, leafSize: 0.62, sepals: 5, sepalsSize: 0.5, buds: 0 },
    material: { baseColor: '#cf2b4e', tipColor: '#f57a96', throatColor: '#7d1230', veinStrength: 0.28, translucency: 0.62, sheen: 0.45, roughness: 0.48, emissive: 0.0, centerColor: '#f0c24a', stemColor: '#3e7238', leafColor: '#2f632f', leafTipColor: '#6eab4e' },
  },
  {
    id: 'dahlia',
    name: '大丽花',
    emoji: '🌺',
    desc: '尖瓣螺旋, 饱满放射',
    flower: { open: 0.88, size: 1.0, layers: 7, petalsPerLayer: 10, layerGrowth: 0.12, headRadius: 0.1, headHeight: 0.2, pitchInner: 12, pitchOuter: 88, scaleInner: 0.5, scaleOuter: 1.05 },
    petal: { length: 0.92, width: 0.34, baseWidth: 0.28, widestAt: 0.42, tipShape: 'point', tipWidth: 0.12, notch: 0, cup: 0.42, arch: 0.18, droop: 0.02, reflex: 0.2, twist: 0.16, ruffle: 0.04, ruffleFreq: 2.8, ruffleVar: 0.5, asym: 0.05, plump: 0.1, keel: 0.18, edgeWaveZ: 0.25, veinCount: 5 },
    center: { type: 'disc', count: 40, radius: 0.08, length: 0.04, anther: 0.01, spread: 0.4 },
    stem: { length: 1.75, bend: 0.1, radius: 0.03, leaves: 3, leafSize: 0.6, sepals: 5, sepalsSize: 0.45, buds: 0 },
    material: { baseColor: '#9c3ec4', tipColor: '#d99cf5', throatColor: '#5c1d78', veinStrength: 0.34, translucency: 0.65, sheen: 0.45, roughness: 0.52, emissive: 0.0, centerColor: '#e8b84a', stemColor: '#3f7337', leafColor: '#33682f', leafTipColor: '#74b452' },
  },
]

export function getPreset(id) {
  return PRESETS.find((p) => p.id === id) || PRESETS[0]
}















