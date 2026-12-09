/**
 * 确定性随机流 (seeded PRNG)
 * ------------------------------------------------------------
 * 目的: 同 seed + 同参数 => 完全一致的花; 调花瓣参数不会改变花心的随机分布。
 * 算法: xmur3 播种 + mulberry32 生成, 6 行核心代码, 适合顶点级抖动。
 * 约定: 每个生成阶段用独立子流 fork(label), 不要在主流程里直接 Math.random()。
 * 注意: 不用于密码学。
 */

export function hashString(str) {
  let h = 1779033703 ^ str.length
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  return function () {
    h = Math.imul(h ^ (h >>> 16), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    h ^= h >>> 16
    return h >>> 0
  }
}

export function mulberry32(a) {
  return function () {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function mixSeed(seed, label = '') {
  const s = hashString(`${seed}::${label}`)
  return (s() ^ Math.imul(s(), 2654435761) ^ Math.imul(s(), 40503)) >>> 0
}

const TAU = Math.PI * 2

export class Rng {
  constructor(seed = 1, label = '') {
    this.next = mulberry32(mixSeed(seed, label))
  }

  /** 独立子流: 互不影响, 是"参数隔离"的实现基础 */
  fork(label) {
    const i = Math.floor(this.next() * 4294967296)
    return new Rng(i, label)
  }

  float(min = 0, max = 1) {
    return min + (max - min) * this.next()
  }

  int(min, max) {
    return Math.floor(this.float(min, max + 1))
  }

  pick(arr) {
    return arr[Math.min(arr.length - 1, Math.max(0, Math.floor(this.next() * arr.length)))]
  }

  chance(p) {
    return this.next() < p
  }

  /** 均值 0、标准差 1 的近似正态 (Box-Muller) */
  gauss() {
    const u = Math.max(1e-7, this.next())
    const v = this.next()
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v)
  }

  /** 对称抖动 [-amp, amp] */
  jitter(amp) {
    return (this.next() * 2 - 1) * amp
  }
}