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

// 3 阶 fbm: 用来做低频"色素斑", 单一频率的噪声看起来像蒙了一层脏
float fbm2(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + 17.7;
    a *= 0.5;
  }
  return s / 0.875;
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// Worley: x = 最近特征点距离, y = 细胞边界厚度 (边界处趋近 0)。
// 表皮细胞是花瓣表面最细的一层结构, 也是把镜面高光打碎成"一片片"的关键。
vec2 worley(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 r = g + hash22(i + g) - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
    }
  }
  return vec2(sqrt(d1), sqrt(d2) - sqrt(d1));
}
`

/* ------------------------------------------------------------------
 * 环境风 / 软体 / 果冻 / 布料 (顶点着色器)
 * ------------------------------------------------------------------
 * 位移量不再由 sin(时间) 直接算 —— 那样风一停它还在按自己的周期摆。
 * 现在全部来自 windSolver 解出来的状态:
 *   uBend        茎干被解出的弯曲位移 (已含惯性/过冲/衰减)
 *   uJellyAmt    由弯曲加速度驱动出的花头挤压量
 *   uClothPhase  按风速积分出的布料相位 (风向停则相位停)
 *   uWindSpeed   平滑后的风速, 只用来调涡流与布料振幅
 * 着色器只负责"把解出来的量铺到几何上", 不负责产生运动。
 *
 * 花瓣/花盘/籽粒/花茎/叶必须吃同一场位移, 否则部件之间会脱开 ——
 * 所有变形都由"世界坐标 + 高度"驱动, 不额外传逐顶点权重。
 */
const WIND_DECL = /* glsl */ `
uniform float uTime;
uniform vec2 uBend;
uniform vec2 uWindDir;
uniform float uWindSpeed;
uniform float uJellyAmt;
uniform float uCloth;
uniform float uClothPhase;
uniform float uOpenAmt;   // 开合: 弧度, 正 = 收拢成花苞, 0 = 自然姿态
uniform float uOpenHinge; // 铰链半径系数 (0..1), 决定花瓣从"多靠内"的地方开始翻转
uniform float uBaseY;
uniform float uTopY;
`

const WIND_FN = /* glsl */ `
// flex: 0 = 根部定死, 1 = 花头最自由
float wFlex(float y) {
  return clamp((y - uBaseY) / max(0.001, uTopY - uBaseY), 0.0, 1.0);
}

vec3 windDeform(vec3 p) {
  float flex = wFlex(p.y);
  float f2 = flex * flex;

  // 软体: 解出来的弯曲位移按高度二次铺开 (芦苇被压弯就是这个形状)
  p.xz += uBend * f2;
  // 弧长守恒: 弯过去的高度必须补回来, 少这一项整株像被橡皮筋拉伸
  p.y -= length(uBend) * f2 * 0.35;

  // 涡流: 高频小幅, 只作用在自由端
  p.xz += vec2(sin(uTime * 3.7 + p.y * 3.1), cos(uTime * 3.1 + p.x * 3.4)) * uWindSpeed * 0.012 * f2 * f2;

  // 果冻: 花头保体积挤压 (只在花头附近, 花茎段不动)
  float wJ = smoothstep(0.5, 1.0, flex);
  if (wJ > 0.001) {
    float j = uJellyAmt * wJ;
    vec3 q = p - vec3(0.0, uTopY, 0.0);
    p = vec3(q.x * (1.0 + j * 0.030), q.y * (1.0 - j * 0.055), q.z * (1.0 + j * 0.030))
      + vec3(0.0, uTopY, 0.0);
  }
  return p;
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
varying vec3 vWorldPos;

uniform mat4 uShadowMatrix;
uniform vec3 uKeyDir;
uniform float uShadowOffset;

attribute vec3 aPetal;
attribute float aAO;
attribute float aOpenW;
// 逐瓣丢弃: 值 = 该瓣在"外层先谢"顺序里的号, 小于 uShedCut 的整片丢掉。
// 用一个 float 属性 + 一个 uniform 就够, 不需要把网格拆回一片片。
attribute float aPetalId;
uniform float uShedCut;
varying float vShedRank;

// 接触位移场: CPU 每帧解出来的"这瓣该往哪让、让多少", 组织成 (nu × nv) 的一张小网格,
// 按 (瓣号, uv) 采样。它解决的是"花瓣动起来互相穿模"——在顶点上做, 5 万顶点也不多花 CPU。
uniform sampler2D uPetalDisp;
uniform vec2 uDispGrid;   // (nu, nv) 网格分辨率
uniform float uDispRows;  // 纹理总行数 / nv = 花瓣行数
uniform float uDispOn;

${WIND_DECL}
${WIND_FN}

void main() {
  vUv = uv;
  vColorW = color;
  vPetal = aPetal;
  vAO = aAO;
  vShedRank = aPetalId;

  // 开合: 绕"每片花瓣自己的切向铰链"在 (径向, 竖直) 平面里旋转。
  // 铰链取在当前顶点半径的 uOpenHinge 倍处 —— 不用全局锚点, 十种花型的
  // 花托位置各不相同也能一键复用; 收拢时瓣尖向内上抬, 张开时向外下垂。
  vec3 pos = position;
  if (abs(uOpenAmt) > 0.0005) {
    vec2 xz = pos.xz;
    float r = length(xz);
    vec2 rd = r > 1e-4 ? xz / r : vec2(1.0, 0.0);
    float hinge = r * uOpenHinge;
    float dr = r - hinge;
    float ang = uOpenAmt * max(aOpenW, 0.0);
    float ca = cos(ang);
    float sa = sin(ang);
    float nr = hinge + dr * ca;
    pos = vec3(rd.x * nr, pos.y + dr * sa, rd.y * nr);
  }

  // 接触位移: 解算器在"花头空间"里解出每片花瓣中面的位移场, 这里按 (瓣号, uv) 双线性取样加回去。
  // 放在铰链之后 —— 解算是在铰链变换后的姿态上做的, 顺序反过来就不是同一张曲面了。
  if (uDispOn > 0.5) {
    float row = max(vShedRank, 0.0);
    float gv = clamp(vUv.y, 0.0, 1.0) * (uDispGrid.y - 1.0);
    float v0 = floor(gv);
    float tv = gv - v0;
    float x = (clamp(vUv.x, 0.0, 1.0) * (uDispGrid.x - 1.0) + 0.5) / uDispGrid.x;
    float h = uDispRows * uDispGrid.y;
    float y0 = (row * uDispGrid.y + v0 + 0.5) / h;
    float y1 = (row * uDispGrid.y + min(v0 + 1.0, uDispGrid.y - 1.0) + 0.5) / h;
    vec3 d0 = texture2D(uPetalDisp, vec2(x, y0)).xyz;
    vec3 d1 = texture2D(uPetalDisp, vec2(x, y1)).xyz;
    pos += mix(d0, d1, tv);
  }

  vec4 world = modelMatrix * vec4(pos, 1.0);  // 阴影贴图是构建时用"未变形"姿态烘的静态图。所以采样必须回到未变形的位置,
  // 否则风一吹花瓣自己移动, 而深度图还留在原地 —— 阴影会像贴纸一样在表面滑动。
  vec3 worldRest = world.xyz;
  // 环境风: 与花茎/花盘/籽粒共用同一场位移, 部件之间不会脱开
  world.xyz = windDeform(world.xyz);
  // 布料: 花瓣自由端二次飘动。相位按 aPetal.x 逐瓣错开, 否则几十片瓣会齐步走;
  // 振幅随 vUv.y (越靠瓣尖越自由) 与瓣缘 (横向越靠边越自由) 同时增长。
  {
    vec3 wd = vec3(normalize(uWindDir + vec2(1e-4, 1e-4)).x, 0.0, normalize(uWindDir + vec2(1e-4, 1e-4)).y);
    float freeTip = pow(clamp(vUv.y, 0.0, 1.0), 1.6);
    float freeEdge = pow(abs(vUv.x - 0.5) * 2.0, 1.5);
    // 相位来自求解器按风速积分出的 uClothPhase: 风停 → 相位停 → 布料停。
    // 逐瓣只加固定相位差 (aPetal), 不改频率 —— 同一阵风里所有瓣的节奏必须一致。
    float ph = aPetal.x * 6.2831853 + aPetal.y * 1.7;
    float fl = sin(uClothPhase + ph + vUv.y * 6.2 - vUv.x * 3.4);
    float amp = uCloth * uWindSpeed * (0.020 + 0.055 * freeTip) * (0.45 + 0.55 * freeEdge);
    vec3 nn = normalize(mat3(modelMatrix) * normal);
    world.xyz += wd * fl * amp + nn * fl * amp * 0.55;
  }
  vWorldPos = world.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - world.xyz);
  // 自阴影采样点沿"指向光源"方向整体推移: 花瓣是 0.0085 厚的双层薄壳,
  // 单靠在深度上加 bias 修不好 —— 前后两层壳体互相遮挡, 整朵花会被均匀压灰。
  // 沿光线方向投影到壳体外面再比较深度, 是薄片/毛发类几何的标准做法。
  vShadowCoord = uShadowMatrix * vec4(worldRest + normalize(uKeyDir) * uShadowOffset, 1.0);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

const FRAG = /* glsl */ `
precision highp float;
#include <packing>

uniform vec3 uKeyDir;
uniform vec3 uKeyColor;
uniform float uAlpha;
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
uniform vec3 uEmissiveColor;
uniform float uEmissiveMode;
uniform float uPetalVar;
uniform float uTerm;
uniform float uThickAmt;
uniform float uDetail;
// 次表面散射
uniform float uScatter;
uniform float uScatterPow;
uniform float uScatterDepth;
uniform vec3 uScatterTint;

uniform sampler2D uShadowMap;
uniform float uShadowOn;
uniform float uShadowBias;
uniform float uShadowSoft;
uniform float uShadowRadius;
uniform vec2 uShadowTexel;

varying vec2 vUv;
varying vec3 vColorW;
varying vec3 vNormalW;
varying vec3 vViewDir;
varying vec3 vPetal;
varying vec4 vShadowCoord;
varying float vAO;
varying vec3 vWorldPos;
varying float vShedRank;
uniform float uShedCut;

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
  sc.z += uShadowBias * (1.0 - clamp(dot(N, normalize(uKeyDir)), 0.0, 1.0) * 0.6);
  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return 1.0;
  float lit = 0.0;
  // 5x5 PCF + 软比较: 硬比较会在窄凹槽里留下一条条黑发丝 (acne), 软过渡把半影做出来
  float soft = uShadowSoft;
  for (int y = -2; y <= 2; y++) {
    for (int x = -2; x <= 2; x++) {
      vec2 offset = vec2(float(x), float(y)) * uShadowTexel * uShadowRadius;
      float d = unpackRGBAToDepth(texture2D(uShadowMap, sc.xy + offset));
      // 深度图里 z 越大 = 离光源越远。片元比遮挡物更远 (sc.z > d) 才是「被挡住」,
      // 所以受光量是 1 - smoothstep(...)。写反的话整朵花会被均匀压灰 —— 就是"塑料感"。
      lit += 1.0 - smoothstep(d - soft, d + soft, sc.z);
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

// 表面微观高度: 纵向纤维 (沿长轴拉长, 横向极窄) + 表皮细胞 (等向)。
// 两层频率差一个数量级, 混起来才像"肉"; 只有一层会像砂纸。
float surfHeight(vec2 uv) {
  float fib = vnoise(vec2(uv.x * 46.0, uv.y * 3.4)) * 0.58
            + vnoise(vec2(uv.x * 19.0, uv.y * 9.5)) * 0.42;
  vec2 w = worley(uv * vec2(34.0, 52.0));
  float cell = smoothstep(0.0, 0.15, w.y) * (1.0 - smoothstep(0.02, 0.62, w.x));
  return fib * 0.62 + cell * 0.38;
}

// 由屏幕导数还原 uv → 世界切向: 几何是烘死合并的, 没有切线属性, dFdx 是唯一可靠来源。
// 在切平面里微扰法线, 掠射角上才会出现真实花瓣那种"碎光"。
vec3 perturbNormal(vec3 N, vec2 uv, out float cellMask) {
  cellMask = 0.0;
  if (uDetail < 0.01) return N;
  float h0 = surfHeight(uv);
  float eps = 0.0015;
  float hx = surfHeight(uv + vec2(eps, 0.0));
  float hy = surfHeight(uv + vec2(0.0, eps));
  cellMask = smoothstep(0.52, 0.95, h0);
  vec3 dpdx = dFdx(vWorldPos);
  vec3 dpdy = dFdy(vWorldPos);
  vec2 duvdx = dFdx(uv);
  vec2 duvdy = dFdy(uv);
  float det = duvdx.x * duvdy.y - duvdy.x * duvdx.y;
  vec3 T = vec3(1.0, 0.0, 0.0);
  if (abs(det) > 1e-12) T = (dpdx * duvdy.y - dpdy * duvdx.y) / det;
  T = normalize(T - N * dot(N, T) + N * 1e-5);
  vec3 B = cross(N, T);
  vec2 slope = vec2(hx - h0, hy - h0) / eps * 0.00032;
  return normalize(N + (T * slope.x + B * slope.y) * uDetail * 2.0);
}

void main() {
  // 掉瓣: 按"外层先谢"的序号整片丢弃。用 discard 而不是改透明, 是因为
  // 花瓣是半透明的 —— 淡出会让还没掉的花瓣透出后面已掉的残影。
  // rank 从 1 编号, 0 = 不属于花瓣 (花托/筒身), 永远保留。
  if (vShedRank >= 1.0 && vShedRank < uShedCut + 1.0) discard;
  vec3 N = normalize(vNormalW);
  if (!gl_FrontFacing) N = -N;
  // 微观法线: 表皮细胞 + 纵向纤维。没有它, 高光就是一条数学完美的光带 —— 这是"程序感"的头号来源
  float cellMask = 0.0;
  N = perturbNormal(N, vUv, cellMask);
  vec3 V = normalize(vViewDir);
  vec3 L = normalize(uKeyDir);
  vec3 H = normalize(L + V);

  // 逐瓣微差: 同一朵花的花瓣不要"一个色号"
  vec3 albedo = vColorW * (1.0 + (vPetal.x - 0.5) * 0.14 * uPetalVar);
  // 色素分布: 低频花青素斑(fbm) + 局部去饱和 + 细胞级明暗。
  // 原来的两次单频噪声只能做出"整体脏一点", 做不出"这块更艳、那块发白"的真实分布。
  float blotch = fbm2(vUv * vec2(8.5, 12.0));
  // 浅色花瓣对色斑极其敏感: 同样的噪声落在白瓣上会被读成"脏", 落在深红上才是"层次"
  float albLum0 = dot(albedo, vec3(0.299, 0.587, 0.114));
  float blotchAmt = uDetail * mix(1.0, 0.3, smoothstep(0.55, 0.95, albLum0));
  albedo *= 1.0 + (blotch - 0.5) * 0.10 * blotchAmt;
  float alum = dot(albedo, vec3(0.299, 0.587, 0.114));
  albedo = mix(vec3(alum), albedo, 1.0 + (blotch - 0.5) * 0.16 * blotchAmt);
  albedo *= mix(0.975, 1.028, cellMask);

  float ndl = dot(N, L);
  float wrap = clamp(ndl * 0.5 + 0.5, 0.0, 1.0);
  float fill = clamp(dot(N, normalize(uFillDir)) * 0.5 + 0.5, 0.0, 1.0);

  // 花瓣间的互相遮挡 (自阴影贴图)
  // 半透明时遮挡要按透过率打折: 阴影贴图里花瓣始终是"全黑实体" (深度 pass 不看 alpha),
  // 但一片 50% 透光的花瓣只能挡掉一半的光。严格说该按遮挡者的 alpha 算, 这里用
  // 接收者的 uAlpha 近似 —— 同一朵花的瓣透光率本来就接近。
  float sh = mix(1.0, sampleShadow(N), uAlpha);
  // 光追遮蔽: 天光被花瓣自己挡掉多少 (逐顶点烘的, 与光源方向无关)
  // 同理, 半透明的瓣挡不住那么多天光 —— 否则一开半透明, 花心还是会像被盖了盖子一样死黑
  float ao = mix(1.0, pow(rtAO(), 1.15), mix(0.6, 1.0, uAlpha));

  // 半球环境 + 主光 (wrap diffuse 让花瓣背光面不死黑)
  // 半球环境压下来、主光提上去: 环境光一旦过强, 弯曲的花瓣就会被照成一块平板,
  // 曲面细不细全废 —— 明暗梯度才是"曲面"能被看见的唯一原因。
  vec3 col = albedo * (uSkyColor * 0.19 + uGroundColor * 0.05) * mix(0.85, 1.0, sh) * mix(0.32, 1.0, ao);
  col += albedo * uKeyColor * wrap * 0.95 * mix(0.48, 1.0, sh) * mix(0.78, 1.0, ao);
  col += albedo * uFillColor * fill * 0.13 * mix(0.65, 1.0, sh) * mix(0.48, 1.0, ao);

  // 瓣缘: 边缘是最薄的地方, 光会透出来 —— 所以瓣缘不是"加深", 而是"更亮、更透",
  // 这一圈薄边正是花瓣与"剪出来的纸片"最直接的区别 (纸片的边缘是一条硬直线), 且会让轮廓边缘发亮
  float edgeTint = smoothstep(0.86, 1.0, abs(vUv.x - 0.5) * 2.0);

  // 透光: 逆光时瓣尖最亮 —— 这是薄花瓣的灵魂; 被遮挡的部分也靠它保住颜色, 不至于发黑
  float back = pow(clamp(dot(-N, L) * 0.5 + 0.5, 0.0, 1.0), 2.6);
  vec3 trans = mix(albedo, uTransColor, 0.22);
  col += trans * uKeyColor * back * uTranslucency * 0.55;
  col += trans * uKeyColor * edgeTint * 0.22;
  col *= mix(1.0, 0.9, edgeTint * 0.75);
  // 薄片侧面透光: 掠射角上花瓣会"透亮", 是花瓣与纸片最直观的区别
  float thin = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  col += trans * uKeyColor * thin * uTranslucency * 0.22;

  // ---- 次表面散射 (SSS) ----
  // 真实花瓣是几层薄壁细胞, 光进去以后在组织里散射几十微米再出来: 所以逆光时整片
  // 会"含着光"发亮, 而不是像塑料片那样只在一个方向上出一块高光。
  // 这里用"前向散射 + 厚度"的近似:
  //   fwd   —— 视线越接近"光源的背面"越强, 也就是最经典的逆光透红
  //   thick —— 瓣基/瓣肉最厚, 瓣缘与瓣尖最薄, 薄的地方透得多
  // 不用 pow(0, x) 之类会在 SwiftShader 上炸的形式, 全部是普通 float 表达式。
  float sssFwd = pow(clamp(dot(V, -L) * 0.5 + 0.5, 0.0, 1.0), uScatterPow);
  float sssThick = (1.0 - edgeTint * 0.75) * mix(0.35, 1.0, vUv.y);
  sssThick = clamp(sssThick * (0.35 + uScatterDepth), 0.0, 1.6);
  // 组织内部多次散射后的颜色: 一部分取瓣色, 一部分取散射色 (通常更红/更饱和)
  vec3 sssAlb = mix(albedo, uScatterTint, 0.55);
  // 主光的穿透项: 强、集中, 决定"逆光看花瓣是亮的"
  col += sssAlb * uKeyColor * sssFwd * sssThick * uScatter * 0.85;
  // 环境光的穿透项: 弱、无方向, 用来抬背光面的暗部 (没有它, 花心会是一团死黑)
  col += sssAlb * (uSkyColor * 0.22 + uGroundColor * 0.10) * sssThick * uScatter * 0.55;
  // 散射也会把边缘"泡"亮一点, 这是薄瓣轮廓发光的原因
  col += sssAlb * uKeyColor * edgeTint * sssThick * uScatter * 0.12;

  // 边缘绒光 (sheen) + 菲涅尔轮廓
  // 半透明时逐瓣的加性高光是会"叠"的: 7 层瓣各加一点绒光/菲涅尔, 叠起来就是一层白雾
  // —— 这也是"一开半透明就变塑料"的直接原因。加性项按透光率整体打折。
  float addScale = mix(0.6, 1.0, uAlpha);
  float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.5);
  float sheen = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0) * uSheen;
  col += (mix(uRimColor, albedo, 0.45) * fres * 0.08 + albedo * sheen * 0.12) * addScale;

  // 角质层反射: 花瓣表面有一层蜡质, 掠射角会映出一条随曲面流动的天光 ——
  // 缺了它, 无论几何多细, 看起来都是"上色的黏土"。用半球环境做廉价 IBL 近似。
  vec3 R = reflect(-V, N);
  // 指数 2.4 → 3.2: 原来那条"掠射亮带"太宽, 整片瓣都蒙着一层柔光, 读起来像充气塑料;
  // 收窄以后只在真正的轮廓弧面上留一条随曲面流动的亮线。
  float envF = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.2);
  vec3 envSpec = mix(uGroundColor * 0.75, uSkyColor * 1.5, smoothstep(-0.4, 0.7, R.y));
  // 反射光也要带一点自身颜色, 否则白瓣会被天光染成灰蓝 —— 这是"白百合看起来像塑料纸"的元凶
  envSpec = mix(envSpec, envSpec * (0.4 + albedo * 1.25), 0.55);
  col += envSpec * envF * (0.07 + uSheen * 0.24) * addScale;

  // 高光: 用 GGX 的近似幂次, 粗糙度越低越尖
  float specPow = mix(8.0, 64.0, 1.0 - uRoughness);
  float spec = pow(max(dot(N, H), 0.0), specPow);
  col += uKeyColor * spec * (0.012 + uSheen * 0.062) * mix(0.1, 1.0, sh) * addScale;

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

  // 自发光在 tonemap 之后相加 (见 main 末尾), 这样它能超过 1.0 —— 泛光需要这段 HDR 余量,
// 否则被 tonemap 压到 0.99 的"自发光"永远跨不过泛光阈值。
  float eMask = 1.0;
  if (uEmissiveMode > 1.5) eMask = 1.0 - smoothstep(0.0, 0.55, vUv.y);
  else if (uEmissiveMode > 0.5) eMask = smoothstep(0.3, 1.0, vUv.y);

  // 高亮补偿: 浅色花瓣被主光推到接近白色会失去饱和。
  // 原来直接乘 0.7 是"整体压曝光", 白花/浅粉会被压成灰扑扑的一团 —— 改成轻微压暗 + 补回饱和。
  float albedoLum = dot(albedo, vec3(0.299, 0.587, 0.114));
  col *= mix(1.0, 0.88, clamp(albedoLum, 0.0, 1.0));
  float colLum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, mix(vec3(colLum), col, 1.12), smoothstep(0.45, 1.0, albedoLum) * 0.55);

  if (uTerm < 0.5) col *= 1.0;
  // 半透明: 瓣缘是整片花瓣最薄的地方, 比瓣身更透 —— 所以 alpha 不是常数, 而是随边缘下降。
  // 但降得太狠会把整朵花"洗平": 前排瓣和后瓣混色, 花心那团本来该有的暗部被背景光提亮,
  // 层次全丢 (实测 0.72 的边缘透过率让玫瑰从"深杯"变成"扁花")。瓣身保持接近不透明,
  // 只在真正薄的边缘/瓣尖让一点光过来, 才既有透光感又留住体积。
  float thinEdge = mix(1.0, 0.88, edgeTint) * mix(1.0, 0.95, smoothstep(0.72, 1.0, vUv.y));
  float aOut = uAlpha * thinEdge;
  gl_FragColor = vec4(col, aOut);
  #include <tonemapping_fragment>
  // 自发光: tonemap 之后再相加, 允许超过 1.0。它不吃阴影/遮蔽, 所以暗场里也亮;
  // 超过 1 的部分交给泛光 pass 溢出成光晕, 不接泛光时由颜色空间编码钳到白色。
  // 自发光: 场景在 RT 里渲染, three 不会替材质做 tone mapping, 所以这里加的是"线性 HDR"。
  // 乘 4.0 的增益让面板上的 0~2 真正能顶出高光 (1.0 左右才到纯白), 否则自发光会被
  // 合成阶段的 tone mapping 压成灰粉色, 泛光阈值永远切不到它。
  gl_FragColor.rgb += uEmissiveColor * uEmissive * eMask * (0.72 + 0.28 * albedo) * 4.0;
  #include <colorspace_fragment>
}
`

/**
 * 给标准材质注入程序化凹凸: 花茎/花盘/籽粒原来是一张"光滑的塑料管和塑料球",
 * 因为它们走的是 MeshStandardMaterial, 没有花瓣那套微观法线。
 * 这里用 onBeforeCompile 往标准着色器里塞一段同样原理的切平面法线扰动,
 * 频率沿 uv 控制 —— 花茎是纵向纤维, 籽粒是细胞颗粒。
 */
const BUMP_FN = /* glsl */ `
float bHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float bNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(bHash(i), bHash(i + vec2(1.0, 0.0)), f.x),
             mix(bHash(i + vec2(0.0, 1.0)), bHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float bHeight(vec2 uv) {
  return bNoise(uv * vec2(BUMP_X, BUMP_Y)) * 0.68
       + bNoise(uv * vec2(BUMP_X * 2.6, BUMP_Y * 0.55)) * 0.32;
}
`

function withProceduralBump(mat, x, y, strength, windU) {
  mat.userData.bumpScale = 1
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uBump = { value: mat.userData.bumpScale ?? 1 }
    Object.assign(shader.uniforms, windU)
    // 每个网格的世界矩阵逆: 每帧由 sceneManager 按实际矩阵写入
    shader.uniforms.uModelInv = { value: new THREE.Matrix4() }
    mat.userData.shader = shader
    mat.userData.windShader = shader
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec2 vBUv;
uniform mat4 uModelInv;
${WIND_DECL}
${WIND_FN}`)
      // 标准材质的 transformed 在物体空间; 花盘/籽粒是花头的子节点 (带平移+前倾),
      // 必须在世界空间里变形再变回去, 否则和花瓣吃的不是同一场位移, 花头一动就散架。
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vBUv = uv;
{
  vec4 wp = modelMatrix * vec4(transformed, 1.0);
  wp.xyz = windDeform(wp.xyz);
  transformed = (uModelInv * wp).xyz;
}`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec2 vBUv;
uniform float uBump;
#define BUMP_X ${x.toFixed(2)}
#define BUMP_Y ${y.toFixed(2)}
${BUMP_FN}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  float h0 = bHeight(vBUv);
  float e = 0.002;
  float hx = bHeight(vBUv + vec2(e, 0.0));
  float hy = bHeight(vBUv + vec2(0.0, e));
  vec3 dpx = dFdx(-vViewPosition);
  vec3 dpy = dFdy(-vViewPosition);
  vec2 dux = dFdx(vBUv);
  vec2 duy = dFdy(vBUv);
  float det = dux.x * duy.y - duy.x * dux.y;
  vec3 T = vec3(1.0, 0.0, 0.0);
  if (abs(det) > 1e-12) T = (dpx * duy.y - dpy * dux.y) / det;
  T = normalize(T - normal * dot(normal, T) + normal * 1e-5);
  vec3 B = cross(normal, T);
  vec2 g = vec2(hx - h0, hy - h0) / e * ${strength.toFixed(5)} * uBump;
  normal = normalize(normal + T * g.x + B * g.y);
}`)
  }
  mat.customProgramCacheKey = () => `bump:${x}:${y}:${strength}`
  return mat
}

/** 只吃风场、不做微观凹凸的标准材质 (雄蕊丝/花药): 它们长在花心里, 不跟着晃就会和花盘脱开 */
function withWindOnly(mat, windU) {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, windU)
    shader.uniforms.uModelInv = { value: new THREE.Matrix4() }
    mat.userData.windShader = shader
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform mat4 uModelInv;
${WIND_DECL}
${WIND_FN}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  vec4 wp = modelMatrix * vec4(transformed, 1.0);
  wp.xyz = windDeform(wp.xyz);
  transformed = (uModelInv * wp).xyz;
}`)
  }
  mat.customProgramCacheKey = () => 'wind'
  return mat
}

function makeShaderMaterial(shadowDefault, windU) {
  return new THREE.ShaderMaterial({
    uniforms: {
      // 风场 uniform 是所有材质共享的同一批对象 —— 每帧只写一次, 全场景同步
      ...windU,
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
      // 自发光颜色 + 分布模式: 0 = 整瓣均匀, 1 = 瓣尖为主, 2 = 瓣基为主
      uEmissiveColor: { value: new THREE.Color(1.0, 0.45, 0.65) },
      uEmissiveMode: { value: 0.0 },
      uPetalVar: { value: 1.0 },
      uAlpha: { value: 1.0 },
      uThickAmt: { value: 1.0 },
      uDetail: { value: 1.0 },
      // 次表面散射
      uScatter: { value: 0.7 },
      uScatterPow: { value: 2.4 },
      uScatterDepth: { value: 0.6 },
      uScatterTint: { value: new THREE.Color(1.0, 0.25, 0.4) },
      uShadowMap: { value: shadowDefault },
      uShadowMatrix: { value: new THREE.Matrix4() },
      uShadowOn: { value: 0.0 },
      uShadowBias: { value: 0.0016 },
      uShadowOffset: { value: 0.0022 },
      uShadowSoft: { value: 0.0008 },
      uShadowRadius: { value: 1.4 },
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
  // 1x1 全零: 接触位移场的空纹理 (未解算时采样结果是 (0,0,0), 加在顶点上等于没加)
  const dispBlank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1)
  dispBlank.needsUpdate = true

  // 风场 uniform: 整个材质集共用同一批对象。花瓣着色器直接引用, 标准材质在
  // onBeforeCompile 里 Object.assign 进来 —— 所以每帧只写一次, 全株同步。
  // 注意: 这里只有"求解器的输出", 力的计算在 windSolver.js 里。
  const windU = {
    uTime: { value: 0 },
    uBend: { value: new THREE.Vector2(0, 0) },
    uWindDir: { value: new THREE.Vector2(0.82, 0.57) },
    uWindSpeed: { value: 0 },
    uJellyAmt: { value: 0 },
    uCloth: { value: 1.0 },
    uClothPhase: { value: 0 },
    uBaseY: { value: 0 },
    uTopY: { value: 2.6 },
    // 开合动画: 弧度 (正 = 收拢), 铰链系数
    uOpenAmt: { value: 0 },
    uOpenHinge: { value: 0.34 },
    // 掉瓣: 已脱落的片数 (按外层先谢的序号), 0 表示一片都没掉
    uShedCut: { value: 0 },
    // 接触位移场 (花瓣互穿的解算结果): 默认一张全零的 1x1 纹理 + 关闭开关
    uPetalDisp: { value: dispBlank },
    uDispGrid: { value: new THREE.Vector2(5, 7) },
    uDispRows: { value: 1 },
    uDispOn: { value: 0 },
  }

  const petal = makeShaderMaterial(blank, windU)
  const leaf = makeShaderMaterial(blank, windU)
  leaf.uniforms.uPetalVar.value = 0.35
  leaf.uniforms.uThickAmt.value = 0.6

  const stem = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.0 })
  // 花茎: 纵向纤维 (u 绕圈、v 沿茎) → x 高频 / y 低频
  withProceduralBump(stem, 46, 5, 0.0075, windU)
  const filament = new THREE.MeshStandardMaterial({ color: '#f4ecd8', roughness: 0.62, metalness: 0.0 })
  withWindOnly(filament, windU)
  const anther = new THREE.MeshStandardMaterial({ color: params.material.centerColor, roughness: 0.45, metalness: 0.0 })
  withWindOnly(anther, windU)
  const disc = new THREE.MeshStandardMaterial({ color: '#3a2413', roughness: 0.85, metalness: 0.0 })
  withProceduralBump(disc, 34, 34, 0.0055, windU)
  const seed = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.0 })
  // 籽粒: 细胞级颗粒, 让花盘不是一堆光滑的小球
  withProceduralBump(seed, 90, 90, 0.006, windU)
  const pistil = new THREE.MeshStandardMaterial({ color: params.material.centerColor, roughness: 0.55, metalness: 0.0 })
  withProceduralBump(pistil, 40, 40, 0.004, windU)

  const stamenWhite = new THREE.Color('#f4ecd8')

  function update(p) {
    const m = p.material
    petal.uniforms.uVeinCount.value = Math.max(3, p.petal.veinCount || 9)
    petal.uniforms.uVeinStrength.value = m.veinStrength
    petal.uniforms.uTranslucency.value = m.translucency
    petal.uniforms.uSheen.value = m.sheen
    petal.uniforms.uRoughness.value = m.roughness
    petal.uniforms.uEmissive.value = m.emissive ?? 0
    petal.uniforms.uEmissiveColor.value.setStyle(m.emissiveColor || '#ff6fa5')
    petal.uniforms.uEmissiveMode.value = m.emissiveMode === 'tip' ? 1 : m.emissiveMode === 'base' ? 2 : 0
    petal.uniforms.uDetail.value = m.detail ?? 1.0
    petal.uniforms.uTransColor.value.setStyle(m.tipColor).lerp(new THREE.Color(1, 1, 1), 0.25)
    // 散射: 花瓣按面板取值; 叶片是厚组织, 只给一点点 (叶背透光)
    petal.uniforms.uScatter.value = m.scatter ?? 0.7
    petal.uniforms.uScatterPow.value = Math.max(0.6, m.scatterPower ?? 2.4)
    petal.uniforms.uScatterDepth.value = m.scatterDepth ?? 0.6
    petal.uniforms.uScatterTint.value.setStyle(m.scatterColor || '#ff3f68')

    // 半透明: 只有花瓣走 alpha 混合 (叶片/萼片是厚组织, 让它透明只会露馅)。
    // 关键在 depthWrite —— 透明时必须关掉, 否则最前面那片花瓣写下深度后,
    // 后面的层全被深度测试挡掉, 看起来就是"只有前排花瓣, 后面全黑"。
    const op = m.opacity ?? 1
    petal.uniforms.uAlpha.value = op
    // 接近不透明时直接走不透明管线: 0.92 这种"轻微半透明"用 alpha 混合换来的
    // 只是背景从花瓣里漏出来的发白斑块 (先画的花瓣背后还没画东西), 得不偿失。
    // 真想要玻璃质感时把不透明度拖到 0.85 以下, 才切到混合模式。
    const wantTransparent = op < 0.86
    if (petal.transparent !== wantTransparent) {
      petal.transparent = wantTransparent
      petal.needsUpdate = true
    }
    // 深度写入必须一直开着。早期为了 alpha 混合把 depthWrite 关掉, 结果只有在
    // 正面机位才对: 一转视角, 内层花瓣没有被外层挡住, 前后互相"透"出来 ——
    // 用户看到的就是"模型穿透"。花瓣不透明度 0.9 以上时混合误差极小,
    // 用 depthWrite + 分层 renderOrder 换来的是任何角度都闭合的遮挡关系。
    petal.depthWrite = true
    petal.depthTest = true

    leaf.uniforms.uVeinCount.value = 5
    leaf.uniforms.uVeinStrength.value = Math.min(0.55, m.veinStrength + 0.12)
    leaf.uniforms.uTranslucency.value = Math.min(0.7, m.translucency * 0.75)
    leaf.uniforms.uSheen.value = 0.35
    leaf.uniforms.uRoughness.value = 0.62
    leaf.uniforms.uEmissive.value = 0
    leaf.uniforms.uDetail.value = (m.detail ?? 1.0) * 0.65
    leaf.uniforms.uTransColor.value.setStyle(m.leafTipColor)
    leaf.uniforms.uScatter.value = (m.scatter ?? 0.7) * 0.55
    leaf.uniforms.uScatterPow.value = Math.max(0.6, (m.scatterPower ?? 2.4) * 0.8)
    leaf.uniforms.uScatterDepth.value = (m.scatterDepth ?? 0.6) * 0.7
    leaf.uniforms.uScatterTint.value.setStyle(m.leafTipColor)

    filament.color.copy(stamenWhite)
    anther.color.setStyle(m.centerColor)
    disc.color.setStyle(m.centerColor).multiplyScalar(0.35)
    pistil.color.setStyle(m.centerColor).lerp(new THREE.Color(m.stemColor), 0.4)
    // 花心自发光: 花药/花盘/花柱头是"自己会亮"的部分 (真实花蕊反光极强, 夜里也亮)。
    // 走标准材质的 emissive 通道, 泛光后就是花心那一团光。
    const glow = m.centerGlow ?? 0
    const glowCol = new THREE.Color(m.emissiveColor || '#ff6fa5')
    for (const [mat, k] of [[anther, 1.0], [pistil, 0.85], [disc, 0.45], [filament, 0.25], [seed, 0.3]]) {
      mat.emissive.copy(glowCol).lerp(new THREE.Color(m.centerColor), 0.45)
      mat.emissiveIntensity = glow * k
    }
    // 「表面细节」同时管茎/花盘/籽粒, 一个滑条控制整株的微观粗糙程度
    const d = m.detail ?? 1.0
    for (const mat of [stem, disc, seed, pistil]) {
      mat.userData.bumpScale = d
      if (mat.userData.shader) mat.userData.shader.uniforms.uBump.value = d
    }

    // 环境风: 风向按角度给, 转成单位向量; uTopY 决定"最自由"的位置 (花头高度)。
    // 力/惯性的求解在 windSolver 里, 这里只负责把参数翻译成着色器能用的形式。
    const w = p.wind || {}
    const deg = THREE.MathUtils.degToRad(w.dirDeg ?? 35)
    windU.uWindDir.value.set(Math.sin(deg), Math.cos(deg))
    windU.uCloth.value = w.cloth ?? 1.0
    windU.uTopY.value = p.stem?.length ?? 2.6
  }

  update(params)

  return {
    petal, leaf, sepal: leaf, stem, filament, anther, disc, seed, pistil,
    /** 每帧推进风场时间; 全场景共用同一批 uniform 对象, 一次写入全部生效 */
    setTime(t) {
      windU.uTime.value = t
    },
    /** 花瓣开合: amt 是弧度, 正 = 收拢成花苞 */
    setOpen(amt) {
      windU.uOpenAmt.value = amt
    },
    /** 掉瓣进度: cut = 已经脱落的花瓣片数 (按外层先谢的顺序), <0 关闭 */
    setShedCut(cut) {
      windU.uShedCut.value = Math.max(0, cut)
    },
    /** 接触位移场: 纹理 + 网格尺寸 + 行数 (每行 = 一片花瓣的一组 v 层) */
    setPetalDisp(tex, grid, rows, on) {
      if (tex) windU.uPetalDisp.value = tex
      if (grid) windU.uDispGrid.value.set(grid.nu, grid.nv)
      if (rows) windU.uDispRows.value = rows
      windU.uDispOn.value = on === false ? 0 : 1
    },
    /** 把求解器解出的状态写进 uniform: 位移来自积分, 不来自时钟 */
    applyWind(s) {
      windU.uBend.value.set(s.bendX, s.bendZ)
      windU.uJellyAmt.value = s.jelly * 0.9
      windU.uWindSpeed.value = s.speed
      windU.uClothPhase.value = s.cloth
    },
    /** 标准材质的模型矩阵逆, 由 sceneManager 按实际网格写入 (世界空间变形需要它) */
    syncModelMatrix(shader, matrixWorld) {
      const u = shader.uniforms.uModelInv
      if (u) u.value.copy(matrixWorld).invert()
    },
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
    setShadow({ map, matrix, texel, on, bias, soft, radius }) {
      for (const mat of [petal, leaf]) {
        const u = mat.uniforms
        if (map) u.uShadowMap.value = map
        if (matrix) u.uShadowMatrix.value.copy(matrix)
        if (texel) u.uShadowTexel.value.copy(texel)
        if (bias !== undefined) u.uShadowBias.value = bias
        if (soft !== undefined) u.uShadowSoft.value = soft
        if (radius !== undefined) u.uShadowRadius.value = radius
        if (on !== undefined) u.uShadowOn.value = on ? 1 : 0
      }
    },
    /** 手动调光用: 只改 PCF 采样半径, 不碰深度图 (阴影越"软", 半影越宽) */
    setShadowRadius(r) {
      const v = Math.max(0.4, Math.min(4.0, Number(r) || 1.4))
      for (const mat of [petal, leaf]) {
        if (mat.uniforms?.uShadowRadius) mat.uniforms.uShadowRadius.value = v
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

















