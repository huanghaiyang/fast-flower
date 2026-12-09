/**
 * 几何工具: 变径管 (花茎/花丝) + 几何合并 + 统计
 * ------------------------------------------------------------
 * 花茎不是一根直圆柱: 它要有 S 形弯曲、从基部到顶端逐渐变细。
 * three 自带的 TubeGeometry 半径恒定, 所以这里用"平行传输标架"自己扫一圈:
 * 每一环按上一次的法线投影到当前切平面, 避免管子沿途自己拧麻花。
 */
import * as THREE from 'three'

const TAU = Math.PI * 2

/**
 * 沿 Catmull-Rom 曲线生成变径管。
 * @param {THREE.Vector3[]} points 控制点 (>=2)
 * @param {(t:number)=>number} radiusFn 半径随 t (0..1) 变化
 * @param {number} tubularSeg 沿曲线分段
 * @param {number} radialSeg 圆周分段
 * @returns {THREE.BufferGeometry}
 */
export function buildTaperedTube(points, radiusFn, tubularSeg = 24, radialSeg = 8) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.5)
  const ringCount = tubularSeg + 1
  const vCount = ringCount * radialSeg
  const positions = new Float32Array(vCount * 3)
  const uvs = new Float32Array(vCount * 2)
  const indices = []

  const normal = new THREE.Vector3(1, 0, 0)
  const tangent = new THREE.Vector3()
  const binormal = new THREE.Vector3()
  const center = new THREE.Vector3()

  for (let j = 0; j < ringCount; j++) {
    const t = j / tubularSeg
    curve.getPointAt(t, center)
    curve.getTangentAt(t, tangent).normalize()

    // 平行传输: 把上一环的法线投到当前切平面
    normal.addScaledVector(tangent, -normal.dot(tangent))
    if (normal.lengthSq() < 1e-8) {
      normal.set(0, 0, 1).addScaledVector(tangent, -tangent.z)
      if (normal.lengthSq() < 1e-8) normal.set(1, 0, 0)
    }
    normal.normalize()
    binormal.crossVectors(tangent, normal).normalize()

    const r = Math.max(0.0005, radiusFn(t))
    for (let i = 0; i < radialSeg; i++) {
      const a = (i / radialSeg) * TAU
      const cos = Math.cos(a)
      const sin = Math.sin(a)
      const o = (j * radialSeg + i) * 3
      positions[o] = center.x + (normal.x * cos + binormal.x * sin) * r
      positions[o + 1] = center.y + (normal.y * cos + binormal.y * sin) * r
      positions[o + 2] = center.z + (normal.z * cos + binormal.z * sin) * r
      uvs[(j * radialSeg + i) * 2] = i / radialSeg
      uvs[(j * radialSeg + i) * 2 + 1] = t
    }
  }

  for (let j = 0; j < tubularSeg; j++) {
    for (let i = 0; i < radialSeg; i++) {
      const a = j * radialSeg + i
      const a2 = j * radialSeg + ((i + 1) % radialSeg)
      const b = (j + 1) * radialSeg + i
      const b2 = (j + 1) * radialSeg + ((i + 1) % radialSeg)
      indices.push(a, a2, b, a2, b2, b)
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

/** 给几何整体染色 (变径管等不带 color 属性的部件导出/合并前用) */
export function paintGeometry(geo, hex) {
  const c = new THREE.Color().setStyle(hex)
  const count = geo.getAttribute('position').count
  const arr = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    arr[i * 3] = c.r
    arr[i * 3 + 1] = c.g
    arr[i * 3 + 2] = c.b
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3))
  return geo
}

/** 几何统计 (顶点/三角面) */
export function geometryStats(geo) {
  const verts = geo.getAttribute('position')?.count || 0
  const tris = geo.index ? geo.index.count / 3 : verts / 3
  return { verts, tris }
}