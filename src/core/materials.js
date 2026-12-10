/**
 * 材质: 花瓣/叶片自定义着色 (透光 + 绒感 + 程序化脉纹) + 花心/花茎标准材质
 * ------------------------------------------------------------
 * 为什么花瓣不用 MeshStandardMaterial:
 *   1. 花瓣是薄片, 逆光时的"透光"是它最关键的辨识特征, 标准材质给不了;
 *   2. 脉纹需要沿长轴从基部发散, 用几何做会多出几十万顶点, 用 UV 程序化最划算;
 *   3. 花瓣正反两面都要亮, 背面的法线必须翻转后重新参与光照。
 *
 * 光照全部用 uniform 手动传入 (主光/补光/天光/地面反光), 与场景里的实际灯光同向,
 * 这样花瓣与花茎/花心的受光不会打架。
 */
import * as THREE from 'three'

const NOISE_GLSL = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
`

const VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vColorW;
varying vec3 vNormalW;
varying vec3 vViewDir;
varying vec3 vPetal;
varying vec4 vShadowCoord;
varying float vAO;

uniform mat4 uShadowMatrix;

attribute vec3 aPetal;
attribute float aAO;

void main() {
  vUv = uv;
  vColorW = color;
  vPetal = aPetal;
  vAO = aAO;

  vec4 world = modelMatrix * vec4(position, 1.0);
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - world.xyz);
  vShadowCoord = uShadowMatrix * world;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

const FRAG = /* glsl */ `
precision highp float;
#include <packing>

uniform vec3 uKeyDir;
uniform vec3 uKeyColor;
uniform vec3 uFillDir;
uniform vec3 uFillColor;
uniform vec3 uSkyColor;
uniform vec3 uGroundColor;
uniform vec3 uRimColor;
uniform vec3 uTransColor;
uniform float uVeinCount;
uniform float uVeinStrength;
uniform float uTranslucency;
uniform float uSheen;
uniform float uRoughness;
uniform float uEmissive;
uniform float uPetalVar;
uniform float uTerm;
uniform float uThickAmt;

uniform sampler2D uShadowMap;
uniform float uShadowOn;
uniform float uShadowBias;
uniform float uShadowSoft;
uniform vec2 uShadowTexel;

varying vec2 vUv;
varying vec3 vColorW;
varying vec3 vNormalW;
varying vec3 vViewDir;
varying vec3 vPetal;
varying vec4 vShadowCoord;
varying float vAO;

${NOISE_GLSL}

// 光追遮蔽: 构建时对每片花瓣发射光线求交烘出来的可见度 (0..1)。
// 0 = 被包得严严实实 (花心最深处), 1 = 完全露天。
// 它和阴影贴图不是一回事: 贴图给的是"主光被谁挡住", 这个给的是"天光还剩多少"。
float rtAO() {
  return clamp(vAO, 0.0, 1.0);
}

// 自阴影: 主光方向渲染一张深度图, 花瓣之间互相遮挡 —— 这是"层叠感"的唯一可靠来源。
// 没有它, 每片花瓣都是均匀受光的塑料片, 无论几何多细都会显得假。
float sampleShadow(vec3 N) {
  if (uShadowOn < 0.5) return 1.0;
  vec3 sc = vShadowCoord.xyz / vShadowCoord.w;
  // 法线偏移: 沿光照方向推一点, 消除双层壳体的自遮挡条纹
  sc.z -= uShadowBias * (1.0 - clamp(dot(N, normalize(uKeyDir)), 0.0, 1.0) * 0.6);
  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return 1.0;
  float lit = 0.0;
  // 5x5 PCF + 软比较: 硬比较会在窄凹槽里留下一条条黑发丝 (acne), 软过渡把半影做出来
  float soft = uShadowSoft;
  for (int y = -2; y <= 2; y++) {
    for (int x = -2; x <= 2; x++) {
      vec2 offset = vec2(float(x), float(y)) * uShadowTexel * 1.9;
      float d = unpackRGBAToDepth(texture2D(uShadowMap, sc.xy + offset));
      lit += smoothstep(d - soft, d + soft, sc.z);
    }
  }
  return lit / 25.0;
}

// 脉纹: 从基部发散的主脉 + 沿 v 的细密侧脉 + 一条中肋
float veinMask(vec2 uv) {
  float x = uv.x - 0.5;
  float spread = mix(0.28, 1.0, smoothstep(0.0, 0.75, uv.y));
  float wobble = (vnoise(vec2(uv.y * 7.0, uv.x * 5.0)) - 0.5) * 0.35;
  float f = sin((x / spread) * 6.2831853 * uVeinCount * 0.5 + wobble * 3.0);
  float lines = pow(abs(f), 8.0) * 0.4;

  // 更细的侧脉, 只在中后段出现
  float side = sin(uv.y * 38.0 + vnoise(vec2(uv.x * 16.0, 1.0)) * 4.0);
  side = pow(abs(side), 20.0) * smoothstep(0.15, 0.55, uv.y) * 0.08;

  float mid = exp(-pow(abs(x) / 0.01, 2.0)) * smoothstep(0.02, 0.2, uv.y) * 0.5;
  float gate = smoothstep(0.0, 0.14, uv.y) * (1.0 - smoothstep(0.9, 1.0, uv.y));
  return clamp((lines + side + mid) * gate, 0.0, 1.0);
}

void main() {
  vec3 N = normalize(vNormalW);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(vViewDir);
  vec3 L = normalize(uKeyDir);
  vec3 H = normalize(L + V);

  // 逐瓣微差: 同一朵花的花瓣不要"一个色号"
  vec3 albedo = vColorW * (1.0 + (vPetal.x - 0.5) * 0.14 * uPetalVar);
  // 色素分布不均匀: 真实花瓣的花青素是斑驳的, 均匀色 = 塑料
  albedo *= 1.0 + (vnoise(vUv * vec2(7.0, 9.0)) - 0.5) * 0.10;
  albedo *= 1.0 + (vnoise(vUv * vec2(33.0, 26.0)) - 0.5) * 0.055;

  float ndl = dot(N, L);
  float wrap = clamp(ndl * 0.5 + 0.5, 0.0, 1.0);
  float fill = clamp(dot(N, normalize(uFillDir)) * 0.5 + 0.5, 0.0, 1.0);

  // 花瓣间的互相遮挡 (自阴影贴图)
  float sh = sampleShadow(N);
  // 光追遮蔽: 天光被花瓣自己挡掉多少 (逐顶点烘的, 与光源方向无关)
  float ao = pow(rtAO(), 1.15);

  // 半球环境 + 主光 (wrap diffuse 让花瓣背光面不死黑)
  // 半球环境压下来、主光提上去: 环境光一旦过强, 弯曲的花瓣就会被照成一块平板,
  // 曲面细不细全废 —— 明暗梯度才是"曲面"能被看见的唯一原因。
  vec3 col = albedo * (uSkyColor * 0.19 + uGroundColor * 0.05) * mix(0.85, 1.0, sh) * mix(0.22, 1.0, ao);
  col += albedo * uKeyColor * wrap * 0.95 * mix(0.48, 1.0, sh) * mix(0.68, 1.0, ao);
  col += albedo * uFillColor * fill * 0.13 * mix(0.65, 1.0, sh) * mix(0.38, 1.0, ao);

  // 瓣缘: 边缘是最薄的地方, 光会透出来 —— 所以瓣缘不是"加深", 而是"更亮、更透",
  // 这一圈薄边正是花瓣与"剪出来的纸片"最直接的区别 (纸片的边缘是一条硬直线), 且会让轮廓边缘发亮
  float edgeTint = smoothstep(0.86, 1.0, abs(vUv.x - 0.5) * 2.0);

  // 透光: 逆光时瓣尖最亮 —— 这是薄花瓣的灵魂; 被遮挡的部分也靠它保住颜色, 不至于发黑
  float back = pow(clamp(dot(-N, L) * 0.5 + 0.5, 0.0, 1.0), 2.6);
  vec3 trans = mix(albedo, uTransColor, 0.38);
  col += trans * uKeyColor * back * uTranslucency * 0.55;
  col += trans * uKeyColor * edgeTint * 0.22;
  col *= mix(1.0, 0.9, edgeTint * 0.75);
  // 薄片侧面透光: 掠射角上花瓣会"透亮", 是花瓣与纸片最直观的区别
  float thin = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  col += trans * uKeyColor * thin * uTranslucency * 0.22;

  // 边缘绒光 (sheen) + 菲涅尔轮廓
  float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.5);
  float sheen = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0) * uSheen;
  col += mix(uRimColor, albedo, 0.45) * fres * 0.08 + albedo * sheen * 0.12;

  // 高光: 用 GGX 的近似幂次, 粗糙度越低越尖
  float specPow = mix(6.0, 38.0, 1.0 - uRoughness);
  float spec = pow(max(dot(N, H), 0.0), specPow);
  col += uKeyColor * spec * (0.007 + uSheen * 0.045) * mix(0.1, 1.0, sh);

  // 壳体边缘: 圆角处在掠射角上更亮一点, 让"厚度"看得见
  float rimRoll = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.0);
  col += albedo * rimRoll * uThickAmt * 0.10;

  // 调试: 单独输出某一项, 用来定位逐像素条纹
  if (uTerm > 0.5) {
    float t = 0.0;
    if (uTerm < 1.5) t = wrap;
    else if (uTerm < 2.5) t = fill;
    else if (uTerm < 3.5) t = back;
    else if (uTerm < 4.5) t = fres;
    else if (uTerm < 5.5) t = sheen;
    else if (uTerm < 6.5) t = spec;
    else if (uTerm < 7.5) t = 1.0;
    else if (uTerm < 8.5) t = sampleShadow(N);
    else if (uTerm < 9.5) t = uShadowOn;
    else if (uTerm < 10.5) t = rtAO();
    else {
      vec3 sc = vShadowCoord.xyz / max(1e-6, vShadowCoord.w);
      col = vec3(fract(sc.x), fract(sc.y), fract(sc.z));
      t = 1.0;
    }
    col = (uTerm > 6.5 && uTerm < 7.5) ? albedo : ((uTerm > 9.5 && uTerm < 10.5) ? col : vec3(t));
  }

  // 花喉压暗 (基部收进花托, 自然有遮蔽)
  col *= mix(0.78, 1.0, smoothstep(0.0, 0.26, vUv.y));

  // 脉纹 (临时关闭, 定位条纹)
  float vein = veinMask(vUv);
  col = mix(col, col * vec3(0.94, 0.86, 0.9), vein * uVeinStrength * 0.45);

  col += albedo * uEmissive * 0.7;

  // 高亮补偿: 浅色花瓣(白/粉)被主光推到接近白色会失去饱和, 按反照率亮度压一点曝光
  float albedoLum = dot(albedo, vec3(0.299, 0.587, 0.114));
  col *= mix(1.0, 0.7, clamp(albedoLum, 0.0, 1.0));

  if (uTerm < 0.5) col *= 1.0;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

function makeShaderMaterial(shadowDefault) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uKeyDir: { value: new THREE.Vector3(0.6, 0.8, 0.5).normalize() },
      uKeyColor: { value: new THREE.Color(1.0, 0.97, 0.92) },
      uFillDir: { value: new THREE.Vector3(-0.7, 0.35, -0.4).normalize() },
      uFillColor: { value: new THREE.Color(0.35, 0.45, 0.65) },
      uSkyColor: { value: new THREE.Color(0.38, 0.46, 0.58) },
      uGroundColor: { value: new THREE.Color(0.27, 0.22, 0.18) },
      uRimColor: { value: new THREE.Color(1.0, 0.93, 0.9) },
      uTransColor: { value: new THREE.Color(1.0, 0.62, 0.68) },
      uVeinCount: { value: 11 },
      uVeinStrength: { value: 0.2 },
      uTranslucency: { value: 0.55 },
      uSheen: { value: 0.45 },
      uRoughness: { value: 0.52 },
      uEmissive: { value: 0.0 },
      uPetalVar: { value: 1.0 },
      uThickAmt: { value: 1.0 },
      uShadowMap: { value: shadowDefault },
      uShadowMatrix: { value: new THREE.Matrix4() },
      uShadowOn: { value: 0.0 },
      uShadowBias: { value: 0.0022 },
      uShadowSoft: { value: 0.0008 },
      uShadowTexel: { value: new THREE.Vector2(1 / 2048, 1 / 2048) },
      uTerm: { value: typeof location !== 'undefined' ? Number(new URLSearchParams(location.search).get('term') || 0) : 0 },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: THREE.DoubleSide,
    vertexColors: true,
    toneMapped: true,
  })
}

/**
 * 创建整套材质, 并提供 update(params) 把颜色/光照参数写进 uniform。
 * 花瓣与叶片各自一份 shader 材质 (脉纹密度/透光度不同), 萼片复用叶片材质。
 */
export function createMaterials(params) {
  // 1x1 全白占位纹理: 未启用阴影时也不能给采样器一个 null
  const blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
  blank.needsUpdate = true
  const petal = makeShaderMaterial(blank)
  const leaf = makeShaderMaterial(blank)
  leaf.uniforms.uPetalVar.value = 0.35
  leaf.uniforms.uThickAmt.value = 0.6

  const stem = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.0 })
  const filament = new THREE.MeshStandardMaterial({ color: '#f4ecd8', roughness: 0.62, metalness: 0.0 })
  const anther = new THREE.MeshStandardMaterial({ color: params.material.centerColor, roughness: 0.45, metalness: 0.0 })
  const disc = new THREE.MeshStandardMaterial({ color: '#3a2413', roughness: 0.85, metalness: 0.0 })
  const seed = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.0 })
  const pistil = new THREE.MeshStandardMaterial({ color: params.material.centerColor, roughness: 0.55, metalness: 0.0 })

  const stamenWhite = new THREE.Color('#f4ecd8')

  function update(p) {
    const m = p.material
    petal.uniforms.uVeinCount.value = Math.max(3, p.petal.veinCount || 9)
    petal.uniforms.uVeinStrength.value = m.veinStrength
    petal.uniforms.uTranslucency.value = m.translucency
    petal.uniforms.uSheen.value = m.sheen
    petal.uniforms.uRoughness.value = m.roughness
    petal.uniforms.uEmissive.value = m.emissive
    petal.uniforms.uTransColor.value.setStyle(m.tipColor).lerp(new THREE.Color(1, 1, 1), 0.25)

    leaf.uniforms.uVeinCount.value = 5
    leaf.uniforms.uVeinStrength.value = Math.min(0.55, m.veinStrength + 0.12)
    leaf.uniforms.uTranslucency.value = Math.min(0.7, m.translucency * 0.75)
    leaf.uniforms.uSheen.value = 0.35
    leaf.uniforms.uRoughness.value = 0.62
    leaf.uniforms.uEmissive.value = 0
    leaf.uniforms.uTransColor.value.setStyle(m.leafTipColor)

    filament.color.copy(stamenWhite)
    anther.color.setStyle(m.centerColor)
    disc.color.setStyle(m.centerColor).multiplyScalar(0.35)
    pistil.color.setStyle(m.centerColor).lerp(new THREE.Color(m.stemColor), 0.4)
  }

  update(params)

  return {
    petal, leaf, sepal: leaf, stem, filament, anther, disc, seed, pistil,
    /** 场景灯光方向变化时同步 (direction 是"从物体指向光源"的世界方向) */
    setLights({ keyDir, keyColor, fillDir, fillColor, sky, ground, rim }) {
      for (const mat of [petal, leaf]) {
        const u = mat.uniforms
        if (keyDir) u.uKeyDir.value.copy(keyDir)
        if (keyColor) u.uKeyColor.value.copy(keyColor)
        if (fillDir) u.uFillDir.value.copy(fillDir)
        if (fillColor) u.uFillColor.value.copy(fillColor)
        if (sky) u.uSkyColor.value.copy(sky)
        if (ground) u.uGroundColor.value.copy(ground)
        if (rim) u.uRimColor.value.copy(rim)
      }
    },
    update,
    /** 自阴影: 由 sceneManager 在每次重建后把深度图与投影矩阵灌进来 */
    setShadow({ map, matrix, texel, on, bias, soft }) {
      for (const mat of [petal, leaf]) {
        const u = mat.uniforms
        if (map) u.uShadowMap.value = map
        if (matrix) u.uShadowMatrix.value.copy(matrix)
        if (texel) u.uShadowTexel.value.copy(texel)
        if (bias !== undefined) u.uShadowBias.value = bias
        if (soft !== undefined) u.uShadowSoft.value = soft
        if (on !== undefined) u.uShadowOn.value = on ? 1 : 0
      }
    },
    dispose() {
      petal.dispose()
      leaf.dispose()
      blank.dispose()
      for (const m of [stem, filament, anther, disc, seed, pistil]) m.dispose()
    },
  }
}

















