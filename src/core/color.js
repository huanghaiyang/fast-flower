/**
 * 颜色工具: HSL -> hex
 * ------------------------------------------------------------
 * "随机花"需要按色相/饱和度/亮度生成协调的配色 (基色深、瓣尖浅、花喉暗),
 * 直接随 RGB 乱跳会得到脏色, 所以在 HSL 空间里取色再转 hex。
 */

export function hslToHex(h, s, l) {
  h = ((h % 1) + 1) % 1
  s = Math.min(1, Math.max(0, s))
  l = Math.min(1, Math.max(0, l))
  const a = s * Math.min(l, 1 - l)
  const f = (n) => {
    const k = (n + h * 12) % 12
    return l - a * Math.max(-1, Math.min(Math.min(k - 3, 9 - k), 1))
  }
  const to255 = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255)
  return `#${[to255(f(0)), to255(f(8)), to255(f(4))].map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '')
  if (!m) return { r: 255, g: 255, b: 255 }
  const n = parseInt(m[1], 16)
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
}

export function mixHex(a, b, t) {
  const A = hexToRgb(a)
  const B = hexToRgb(b)
  const c = (x, y) => Math.round(x + (y - x) * t).toString(16).padStart(2, '0')
  return `#${c(A.r, B.r)}${c(A.g, B.g)}${c(A.b, B.b)}`
}