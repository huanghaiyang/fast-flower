// 探针: 打印百合花瓣在 v=0..1 上的半宽与顶点范围, 验证轮廓曲线是否真的收尖
import { buildPetalGeometry } from '../src/core/petal.js'
import { createParams } from '../src/core/params.js'

const params = createParams('lily')
const p = params.petal
const pal = {
  baseColor: params.material.baseColor,
  tipColor: params.material.tipColor,
  throatColor: params.material.throatColor,
  leafColor: params.material.leafColor,
  leafTipColor: params.material.leafTipColor,
}
const geo = buildPetalGeometry(p, { uSeg: 32, vSeg: 46 }, {}, pal, { rand: 0.5, layerT: 0.5, petalT: 0 })
const pos = geo.getAttribute('position')
const vSeg = 46, uSeg = 32

console.log('tipShape=%s width=%s widestAt=%s length=%s', p.tipShape, p.width, p.widestAt, p.length)
for (let j = 0; j <= vSeg; j += 4) {
  let minX = Infinity, maxX = -Infinity, minZ = 0
  for (let i = 0; i <= uSeg; i++) {
    const k = j * (uSeg + 1) + i
    const x = pos.getX(k)
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minZ = pos.getZ(k)
  }
  console.log(`v=${(j / vSeg).toFixed(2)}  span=${(maxX - minX).toFixed(4)}  z=${minZ.toFixed(3)}`)
}