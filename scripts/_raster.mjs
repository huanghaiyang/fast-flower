// 用 CPU 光栅化验证: 如果"白色条纹"来自几何法线, 这里也会出现; 否则说明是 GPU 端材质/深度问题
import * as THREE from 'three'
import { createParams, applyPresetToParams, PRESETS, resolveSegments } from '../src/core/params.js'
import { buildFlower } from '../src/core/flowerBuilder.js'
import fs from 'node:fs'

const mats = {
  petal: new THREE.MeshBasicMaterial(), leaf: new THREE.MeshBasicMaterial(), sepal: new THREE.MeshBasicMaterial(),
  stem: new THREE.MeshBasicMaterial(), filament: new THREE.MeshBasicMaterial(), anther: new THREE.MeshBasicMaterial(),
  disc: new THREE.MeshBasicMaterial(), seed: new THREE.MeshBasicMaterial(), pistil: new THREE.MeshBasicMaterial()
}
const params = createParams()
applyPresetToParams(params, PRESETS.rose)
const built = buildFlower(params, mats, resolveSegments(params))
let petals = null
built.group.traverse(o => { if (o.isMesh && o.name.startsWith('Petals')) petals = o })
const geo = petals.geometry
geo.computeBoundingBox()
const box = geo.boundingBox
const center = box.getCenter(new THREE.Vector3())
const size = box.getSize(new THREE.Vector3())
console.log('petal box', box.min.toArray(), box.max.toArray())

const W = 900, H = 700
const eye = new THREE.Vector3(center.x, center.y + size.y * 0.55, center.z + size.x * 2.1)
const target = center.clone()
const up = new THREE.Vector3(0, 1, 0)
const fwd = target.clone().sub(eye).normalize()
const right = new THREE.Vector3().crossVectors(fwd, up).normalize()
const trueUp = new THREE.Vector3().crossVectors(right, fwd).normalize()
const fov = 32 * Math.PI / 180
const aspect = W / H
const fy = 1 / Math.tan(fov / 2)
const near = 0.05, far = 20

function project(p) {
  const d = p.clone().sub(eye)
  const z = d.dot(fwd)
  if (z <= near) return null
  const x = (d.dot(right) * fy / aspect) / z
  const y = (d.dot(trueUp) * fy) / z
  return { x: (x * 0.5 + 0.5) * W, y: (1 - (y * 0.5 + 0.5)) * H, z }
}

const pos = geo.attributes.position
const nor = geo.attributes.normal
const idx = geo.index
const color = geo.attributes.color
const buf = new Float32Array(W * H * 3)
const zbuf = new Float32Array(W * H).fill(Infinity)
for (let i = 0; i < W * H; i++) { buf[i * 3] = 0.06; buf[i * 3 + 1] = 0.07; buf[i * 3 + 2] = 0.09 }

const L = new THREE.Vector3(0.6, 0.8, 0.5).normalize()
const V = new THREE.Vector3(0, 0, 1)
const Hv = L.clone().add(V).normalize()
const pA = new THREE.Vector3(), pB = new THREE.Vector3(), pC = new THREE.Vector3()
const nA = new THREE.Vector3(), nB = new THREE.Vector3(), nC = new THREE.Vector3()

for (let t = 0; t < idx.count; t += 3) {
  const a = idx.getX(t), b = idx.getX(t + 1), c = idx.getX(t + 2)
  pA.fromBufferAttribute(pos, a); pB.fromBufferAttribute(pos, b); pC.fromBufferAttribute(pos, c)
  const A = project(pA), B = project(pB), C = project(pC)
  if (!A || !B || !C) continue
  const minX = Math.max(0, Math.floor(Math.min(A.x, B.x, C.x)))
  const maxX = Math.min(W - 1, Math.ceil(Math.max(A.x, B.x, C.x)))
  const minY = Math.max(0, Math.floor(Math.min(A.y, B.y, C.y)))
  const maxY = Math.min(H - 1, Math.ceil(Math.max(A.y, B.y, C.y)))
  const area = (B.x - A.x) * (C.y - A.y) - (C.x - A.x) * (B.y - A.y)
  if (Math.abs(area) < 1e-9) continue
  nA.fromBufferAttribute(nor, a); nB.fromBufferAttribute(nor, b); nC.fromBufferAttribute(nor, c)
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5, py = y + 0.5
      const w0 = ((B.x - px) * (C.y - py) - (C.x - px) * (B.y - py)) / area
      const w1 = ((C.x - px) * (A.y - py) - (A.x - px) * (C.y - py)) / area
      const w2 = 1 - w0 - w1
      if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue
      const z = w0 * A.z + w1 * B.z + w2 * C.z
      const k = y * W + x
      if (z >= zbuf[k]) continue
      zbuf[k] = z
      const n = new THREE.Vector3(
        w0 * nA.x + w1 * nB.x + w2 * nC.x,
        w0 * nA.y + w1 * nB.y + w2 * nC.y,
        w0 * nA.z + w1 * nB.z + w2 * nC.z
      ).normalize()
      // 双面: 与视线同向则翻
      if (n.dot(V) < 0) n.negate()
      const ndl = Math.max(n.dot(L), 0)
      const wrap = ndl * 0.5 + 0.5
      const spec = Math.pow(Math.max(n.dot(Hv), 0), 24)
      const viewDir = eye.clone().sub(new THREE.Vector3(
        w0 * pA.x + w1 * pB.x + w2 * pC.x,
        w0 * pA.y + w1 * pB.y + w2 * pC.y,
        w0 * pA.z + w1 * pB.z + w2 * pC.z
      )).normalize()
      const fres = Math.pow(1 - Math.max(n.dot(viewDir), 0), 3)
      if (process.env.TERM === 'fres') {
        const g2 = Math.pow(fres, 0.45)
        buf[k * 3] = g2; buf[k * 3 + 1] = g2; buf[k * 3 + 2] = g2
        continue
      }
      let r = 0.55 * (0.4 + 0.7 * wrap) + spec * 0.25
      let g = 0.24 * (0.4 + 0.7 * wrap) + spec * 0.25
      let bl = 0.32 * (0.4 + 0.7 * wrap) + spec * 0.25
      // 顶点色
      r *= (color.getX(a) * w0 + color.getX(b) * w1 + color.getX(c) * w2) * 1.6
      g *= (color.getY(a) * w0 + color.getY(b) * w1 + color.getY(c) * w2) * 1.6
      bl *= (color.getZ(a) * w0 + color.getZ(b) * w1 + color.getZ(c) * w2) * 1.6
      buf[k * 3] = Math.min(1, r); buf[k * 3 + 1] = Math.min(1, g); buf[k * 3 + 2] = Math.min(1, bl)
    }
  }
}

// BMP 24bit
const rowSize = Math.ceil(W * 3 / 4) * 4
const dataSize = rowSize * H
const out = Buffer.alloc(54 + dataSize)
out.write('BM', 0)
out.writeUInt32LE(54 + dataSize, 2)
out.writeUInt32LE(54, 10)
out.writeUInt32LE(40, 14)
out.writeInt32LE(W, 18)
out.writeInt32LE(H, 22)
out.writeUInt16LE(1, 26)
out.writeUInt16LE(24, 28)
out.writeUInt32LE(dataSize, 34)
for (let y = 0; y < H; y++) {
  const row = (H - 1 - y) * rowSize + 54
  for (let x = 0; x < W; x++) {
    const k = y * W + x
    out[row + x * 3] = Math.round(Math.pow(buf[k * 3 + 2], 1 / 2.2) * 255)
    out[row + x * 3 + 1] = Math.round(Math.pow(buf[k * 3 + 1], 1 / 2.2) * 255)
    out[row + x * 3 + 2] = Math.round(Math.pow(buf[k * 3], 1 / 2.2) * 255)
  }
}
fs.writeFileSync('D:/sgames/fast-flower/.shots/cpu.bmp', out)
console.log('wrote cpu.bmp')

