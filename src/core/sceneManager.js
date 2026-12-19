/**
 * 场景管理: 渲染器 / 相机 / 灯光 / 地面 / 重建 / 导出
 * ------------------------------------------------------------
 * 与 fast-tree 的结构保持一致: Vue 只负责参数与 DOM, 所有 three 对象都活在这个类里。
 * 重建流程: dispose 旧花 (只销毁几何, 材质与着色器程序复用) → buildFlower → 挂回场景。
 * 材质只创建一次: 花瓣着色器重编译一次要几十毫秒, 每次拖滑杆都重建材质会明显卡顿。
 */
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { buildFlower } from './flowerBuilder.js'
import { createMaterials } from './materials.js'
import { WindSolver } from './windSolver.js'
import { createPetalFall } from './petalFall.js'
import { resolveSegments } from './params.js'

const THEMES = {
  studio: { top: '#fbf7f2', bottom: '#ded2c6', ground: '#e7ddd2', fog: '#efe7df' },
  ink: { top: '#14171c', bottom: '#05070a', ground: '#181c22', fog: '#0b0e12' },
  dawn: { top: '#f8dcc6', bottom: '#c9a3b4', ground: '#d8b7a8', fog: '#e4c4b8' },
  night: { top: '#102033', bottom: '#050a12', ground: '#101c28', fog: '#0a1420' },
}

export class FlowerScene {
  constructor(host, { onStats } = {}) {
    this.host = host
    this.onStats = onStats || (() => {})
    this.params = null
    this.flower = null
    this.buildStats = null
    this.fps = 0
    this.frameCount = 0
    this.fpsTime = performance.now()
    this.camTween = null

    this.scene = new THREE.Scene()
    this.scene.fog = null

    this.camera = new THREE.PerspectiveCamera(36, 1, 0.05, 80)
    this.camera.position.set(2.4, 2.2, 3.0)

    const q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : null
    const aa = q ? q.get('aa') !== '0' : true
    this.renderer = new THREE.WebGLRenderer({ antialias: aa, alpha: false, preserveDrawingBuffer: true })
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.NeutralToneMapping
    this.renderer.toneMappingExposure = 1.0
    this.renderer.shadowMap.enabled = q ? q.get('shadow') !== '0' : true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    // 着色器编译失败时必须把 GLSL 日志吐到控制台, 否则只剩一句 "program not valid"
    this.renderer.debug.onShaderError = (gl, program, vs, fs) => {
      const log = [
        gl.getProgramInfoLog(program),
        gl.getShaderInfoLog(vs),
        gl.getShaderInfoLog(fs),
      ].filter(Boolean).join('\n')
      console.log('[shader-error]', log)
    }
    this.renderer.domElement.style.display = 'block'
    this.renderer.domElement.style.width = '100%'
    this.renderer.domElement.style.height = '100%'
    host.appendChild(this.renderer.domElement)

    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.06
    this.controls.target.set(0, 1.0, 0)
    this.controls.minDistance = 0.3
    this.controls.maxDistance = 16
    this.controls.maxPolarAngle = Math.PI * 0.93
    this.controls.autoRotateSpeed = 0.9

    this._setupEnvironment()
    this._setupLights()
    this._setupGround()
    this._setupShadowPass()
    this._setupBloom()

    // 落瓣: 一片 InstancedMesh 管所有掉下来的花瓣
    this.petalFall = createPetalFall()
    this.scene.add(this.petalFall.mesh)
    // 开合动画状态: amt 是当前实际弧度, 目标值由参数/循环算出来再平滑过去,
    // 直接跳变会像被"啪"一下捏住, 花不会那样动
    this.openAmt = 0
    this.openPhase = 0
    this._shadowOpen = 0
    this._shadowTimer = 0
    // 生长动画状态: 0 = 花苞刚破土, 1 = 完全开放
    this.growT = 1
    this._growPlaying = false
    this._growShadow = 1

    this.materials = createMaterials({
      material: {
        baseColor: '#d94a72', tipColor: '#ffd7e2', throatColor: '#8e1f43',
        veinStrength: 0.38, translucency: 0.8, sheen: 0.6, roughness: 0.52, emissive: 0,
        centerColor: '#f2c14e', stemColor: '#3f7a3a', leafColor: '#356b35', leafTipColor: '#7bbf58',
      },
      petal: { veinCount: 11 },
    })
    this.materials.setLights(this._lightDirs())
    // 真实光照以 params.light 为准 (上面那行只是兜底默认值)
    this.applyLighting()

    if (typeof location !== 'undefined') {
      const dbg = new URLSearchParams(location.search).get('debug')
      if (dbg === 'normal') {
        this.materials.petal = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide })
        this.materials.leaf = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide })
        this.materials.sepal = this.materials.leaf
      } else if (dbg === 'basic') {
        this.materials.petal = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })
        this.materials.leaf = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })
        this.materials.sepal = this.materials.leaf
      } else if (dbg === 'lambert') {
        this.materials.petal = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })
        this.materials.leaf = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })
        this.materials.sepal = this.materials.leaf
      }
    }

    this._resizeObserver = new ResizeObserver(() => this.resize())
    this._resizeObserver.observe(host)
    this.resize()

    this._animate = this._animate.bind(this)
    this.clock = new THREE.Clock()
    this.windTime = 0
    // 风场求解器: 弹簧-阻尼-质量二阶系统, 固定 1/120 子步积分 (见 windSolver.js)
    this.solver = new WindSolver(1.7)
    const qs = new URLSearchParams(location.search)
    this.freezeAfter = Number(qs.get('freeze') || 0)
    this.freezeFrames = 0
    this.raf = requestAnimationFrame(this._animate)
  }

  /* ----------------------------- 环境 ----------------------------- */
  _setupEnvironment() {
    const pmrem = new THREE.PMREMGenerator(this.renderer)
    this.envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    this.scene.environment = this.envTexture
    pmrem.dispose()
    this.bgTexture = null
    this.setBackground('studio')
  }

  setBackground(name) {
    const theme = THEMES[name] || THEMES.studio
    const c = document.createElement('canvas')
    c.width = 4
    c.height = 512
    const ctx = c.getContext('2d')
    const g = ctx.createLinearGradient(0, 0, 0, 512)
    g.addColorStop(0, theme.top)
    g.addColorStop(1, theme.bottom)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 4, 512)
    const tex = new THREE.CanvasTexture(c)
    tex.colorSpace = THREE.SRGBColorSpace
    if (this.bgTexture) this.bgTexture.dispose()
    this.bgTexture = tex
    this.scene.background = tex
    this.theme = name
    if (this.ground) {
      this.ground.material.color.setStyle(theme.ground)
    }
    this.scene.fog = new THREE.Fog(new THREE.Color(theme.fog), 10, 26)
  }

  _setupLights() {
    const key = new THREE.DirectionalLight('#fff5e8', 2.35)
    key.position.set(3.0, 4.6, 4.4)
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    key.shadow.camera.near = 0.2
    key.shadow.camera.far = 24
    key.shadow.camera.left = -4.5
    key.shadow.camera.right = 4.5
    key.shadow.camera.top = 4.5
    key.shadow.camera.bottom = -4.5
    key.shadow.bias = -0.0004
    key.shadow.normalBias = 0.02
    this.scene.add(key)

    const fill = new THREE.DirectionalLight('#cfe2ff', 1.0)
    fill.position.set(-4.2, 2.4, -2.2)
    this.scene.add(fill)

    const rim = new THREE.DirectionalLight('#ffd9e8', 1.15)
    rim.position.set(-1.2, 3.0, -4.5)
    this.scene.add(rim)

    const hemi = new THREE.HemisphereLight('#ffffff', '#cbb8a4', 0.55)
    this.scene.add(hemi)

    this.lights = { key, fill, rim, hemi }
    this._shadowDirty = true
  }

  /**
   * 把 params.light 灌到场景灯光 + 花瓣着色器的 uniform 上。
   * 之所以两个地方都要改: 花瓣/叶片用的是自写 ShaderMaterial, 不吃 three 的灯光,
   * 只认 uKeyDir/uKeyColor 这些 uniform; 而花茎、地面、落瓣走的是标准材质,
   * 认的是真 DirectionalLight。两边不同步就会出现"花瓣亮着、茎是黑的"。
   */
  applyLighting() {
    const L = this.params?.light
    if (!L || !this.lights) return
    const { key, fill, rim, hemi } = this.lights
    const dirOf = (azim, elev) => {
      // 方位角 0 = 镜头正后方偏上一点 (+Z 朝观众), 顺时针为正; 高度角 0 = 水平, 90 = 顶光
      const a = THREE.MathUtils.degToRad(azim)
      const e = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(elev, -5, 89))
      const r = Math.cos(e)
      return new THREE.Vector3(Math.sin(a) * r, Math.sin(e), Math.cos(a) * r).normalize()
    }
    const keyDir = dirOf(L.keyAzim, L.keyElev)
    const fillDir = dirOf(L.fillAzim, L.fillElev)
    const rimDir = dirOf(L.rimAzim, L.rimElev)

    // 位置 = 方向 × 距离 (平行光只看方向, 距离只为在视锥里放得下)
    key.position.copy(keyDir).multiplyScalar(9)
    fill.position.copy(fillDir).multiplyScalar(9)
    rim.position.copy(rimDir).multiplyScalar(9)

    key.color.set(L.keyColor)
    key.intensity = L.keyIntensity
    fill.color.set(L.fillColor)
    fill.intensity = L.fillIntensity
    rim.color.set(L.rimColor)
    rim.intensity = L.rimIntensity
    hemi.color.set(L.skyColor)
    hemi.groundColor.set(L.groundColor)
    hemi.intensity = L.hemiIntensity

    // 着色器这一侧: 强度折进颜色里 (uniform 只收 vec3)
    const kc = new THREE.Color(L.keyColor).multiplyScalar(L.keyIntensity / 2.35)
    const fc = new THREE.Color(L.fillColor).multiplyScalar(L.fillIntensity * 0.78)
    const sc = new THREE.Color(L.skyColor).multiplyScalar(0.6 * Math.min(1.6, L.hemiIntensity / 0.55))
    const gc = new THREE.Color(L.groundColor).multiplyScalar(0.42 * Math.min(1.6, L.hemiIntensity / 0.55))
    const rc = new THREE.Color(L.rimColor).multiplyScalar(L.rimIntensity * 0.87)
    this.materials.setLights({
      keyDir,
      keyColor: kc,
      fillDir,
      fillColor: fc,
      sky: sc,
      ground: gc,
      rim: rc,
    })
    this.materials.setShadowRadius?.(1.4 * (L.shadowSoft ?? 1))

    // 标准材质 (茎/花蕊/地面/落瓣) 不吃我们的 uniform, 吃的是 scene.environment 这张 IBL。
    // 不同步的话夜拍里花瓣是暗的、花茎却在发亮 —— 一眼假。这里按天光强度缩放整张 IBL。
    if (this.scene) {
      // 归一化到"天光 0.55 = IBL 1.0", 这样默认档的画面与之前完全一致
      this.scene.environmentIntensity = Math.min(1.8, Math.max(0.02, (L.hemiIntensity ?? 0.55) / 0.55))
    }
    // 主光动了 → 自阴影的投影矩阵必须跟着重烘, 但滑杆每帧都在动,
    // 所以只打标记, 由渲染循环每帧最多烘一次。
    this._shadowDirty = true
  }

  _lightDirs() {
    return {
      keyDir: new THREE.Vector3(3.0, 4.6, 4.4).normalize(),
      keyColor: new THREE.Color(1.0, 0.97, 0.92),
      fillDir: new THREE.Vector3(-4.2, 2.4, -2.2).normalize(),
      fillColor: new THREE.Color(0.62, 0.66, 0.78),
      sky: new THREE.Color(0.6, 0.66, 0.76),
      ground: new THREE.Color(0.42, 0.34, 0.28),
      rim: new THREE.Color(1.0, 0.88, 0.9),
    }
  }

  _setupGround() {
    const geo = new THREE.CircleGeometry(14, 96)
    geo.rotateX(-Math.PI / 2)
    const mat = new THREE.MeshStandardMaterial({ color: '#ded4c9', roughness: 0.95, metalness: 0.0 })
    const ground = new THREE.Mesh(geo, mat)
    ground.name = 'Ground'
    ground.position.y = -0.005
    ground.receiveShadow = true
    this.ground = ground
    this.scene.add(ground)
  }

  setGroundVisible(v) {
    if (this.ground) this.ground.visible = !!v
  }

  /* --------------------- 花瓣自阴影 (自定义深度图) --------------------- */
  /**
   * three 的内建 shadowMap 只服务于内建材质; 花瓣是自定义 ShaderMaterial,
   * 想让花瓣相互投影出该有的暗部, 必须自己渲一张深度图再在着色器里比对。
   * 花朵是静态几何, 所以这张图只在重建时渲一次, 运行时零成本。
   */
  _setupShadowPass() {
    const size = 2048
    this.shadowRT = new THREE.WebGLRenderTarget(size, size, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
    })
    this.shadowRT.texture.colorSpace = THREE.NoColorSpace
    this.shadowCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.05, 10)
    this.shadowDepthMat = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      // 花瓣/叶片/萼片现在都是"双层壳体 + 侧壁"的闭合板。深度图如果写朝向光的那一层
      // (FrontSide), 受光面自己和自己只差半个瓣厚 (0.0035), 深度精度和 PCF 一摊开就是
      // 满瓣的细条纹 —— 也就是用户说的"波纹状"。改成 BackSide: 深度图记的是壳体背面,
      // 受光面天生就比它近"一个整瓣厚", 完全不产生自遮挡条纹, 而瓣与瓣之间的真实遮挡
      // 仍然成立 (前面那片的背面依旧挡着后一片的正面)。
      side: THREE.BackSide,
    })
    this.shadowMatrix = new THREE.Matrix4()
    this.shadowTexel = new THREE.Vector2(1 / size, 1 / size)
    // 调试开关: ?shadow=0 关掉花瓣自阴影
    this.shadowPassOn = typeof location !== 'undefined'
      ? new URLSearchParams(location.search).get('shadow') !== '0'
      : true
  }

  /** 按主光方向把整枝花渲进深度图, 并把投影矩阵灌进花瓣着色器 */
  updateShadowMap() {
    if (!this.flower || !this.shadowRT) return
    if (!this.shadowPassOn) {
      this.materials.setShadow({ on: false })
      return
    }
    const box = new THREE.Box3().setFromObject(this.flower.getObjectByName('FlowerHead') || this.flower)
    if (box.isEmpty()) return
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    const center = sphere.center
    const r = Math.max(0.14, sphere.radius * 1.08)
    const dir = this.lights.key.position.clone().normalize()

    const cam = this.shadowCam
    cam.position.copy(center).addScaledVector(dir, r * 4)
    cam.lookAt(center)
    cam.near = 0.05
    cam.far = r * 8 + 1.5
    const half = r
    cam.left = -half
    cam.right = half
    cam.top = half
    cam.bottom = -half
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld(true)

    // 正交投影下深度是线性的: 把"世界单位"的偏移量换算成 NDC, 否则偏置会大到抹平所有自阴影
    // 深度图写背面之后, 自遮挡已经天然差了一整片瓣厚, bias 只用来吃掉量化误差,
    // 给大了反而会把两层花瓣之间的真实缝隙照漏 (阴影"漂"在表面上方)。
    this.shadowBiasNdc = 0.0015 / (cam.far - cam.near)
    this.shadowSoftNdc = 0.0035 / (cam.far - cam.near)

    // NDC [-1,1] → 纹理 [0,1] 的偏置矩阵
    this.shadowMatrix
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(cam.projectionMatrix)
      .multiply(cam.matrixWorldInverse)

    const r3 = this.renderer
    const prevTarget = r3.getRenderTarget()
    const prevBg = this.scene.background
    const prevFog = this.scene.fog
    const prevShadow = r3.shadowMap.enabled
    const prevClear = r3.getClearColor(new THREE.Color())
    const prevAlpha = r3.getClearAlpha()
    const groundVis = this.ground ? this.ground.visible : false

    this.scene.background = null
    this.scene.fog = null
    if (this.ground) this.ground.visible = false
    r3.shadowMap.enabled = false
    this.scene.overrideMaterial = this.shadowDepthMat
    r3.setRenderTarget(this.shadowRT)
    r3.setClearColor(0xffffff, 1) // 白色 = 深度 1 = 完全受光
    r3.clear(true, true, false)
    r3.render(this.scene, cam)
    r3.setRenderTarget(prevTarget)
    r3.setClearColor(prevClear, prevAlpha)
    this.scene.overrideMaterial = null
    r3.shadowMap.enabled = prevShadow
    this.scene.background = prevBg
    this.scene.fog = prevFog
    if (this.ground) this.ground.visible = groundVis

    if (typeof location !== 'undefined' && location.search.includes('diag')) {
      const buf = new Uint8Array(2048 * 4)
      let readErr = ''
      let minv = 255
      let maxv = 0
      let nonWhite = 0
      try {
        r3.readRenderTargetPixels(this.shadowRT, 0, 1024, 2048, 1, buf)
        for (let i = 0; i < buf.length; i += 4) {
          const v = buf[i]
          if (v < minv) minv = v
          if (v > maxv) maxv = v
          if (v !== 255) nonWhite++
        }
      } catch (e) {
        readErr = String(e && e.message)
      }
      this._diagPixels = { minv, maxv, nonWhite, readErr, calls: r3.info.render.calls, tris: r3.info.render.triangles }
    }

    this.materials.setShadow({
      map: this.shadowRT.texture,
      matrix: this.shadowMatrix,
      texel: this.shadowTexel,
      bias: this.shadowBiasNdc,
      soft: this.shadowSoftNdc,
      on: this.params ? this.params.quality.shadow !== false : true,
    })

    // 调试: ?shadowmap=1 直接把深度图当背景显示
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('shadowmap') === '1') {
      this.scene.background = this.shadowRT.texture
    }
    if (typeof location !== 'undefined' && location.search.includes('diag')) {
      const u = this.materials.petal.uniforms
      document.title = 'DIAG ' + JSON.stringify({
        passOn: this.shadowPassOn,
        hasRT: !!this.shadowRT,
        on: u.uShadowOn.value,
        sameTex: u.uShadowMap.value === this.shadowRT.texture,
        m: Array.from(u.uShadowMatrix.value.elements).map((v) => +v.toFixed(3)),
        texel: [u.uShadowTexel.value.x, u.uShadowTexel.value.y],
        px: this._diagPixels,
        readErr: this._diagPixels?.readErr,
        calls: this._diagPixels?.calls,
        tris: this._diagPixels?.tris,
      })
    }
  }

  /** 阴影开关: 关掉主光投影可显著提升低端设备帧率 */
  setShadow(v) {
    const on = !!v
    if (this.renderer) this.renderer.shadowMap.enabled = on
    if (this.lights?.key) this.lights.key.castShadow = on
    if (this.materials?.setShadow) this.materials.setShadow({ on })
  }

  /* ----------------------------- 重建 ----------------------------- */
  /* ----------------------------- 泛光 ----------------------------- */
  /**
   * 泛光 (bloom): 只有亮度超过阈值的像素才会溢出光晕 —— 也就是自发光与高光的"尾迹"。
   * 关键坑: 花瓣着色器里已经做完了 tonemapping + colorspace 编码, 输出的是 sRGB 数值。
   * 如果 EffectComposer 用默认的线性 RT, 材质会按线性再输出一遍 (深色/爆色), 所以这里
   * 显式把 RT 的 colorSpace 设为 sRGB, 让整条链路保持"已经是最终像素值", 泛光只做加法。
   */
  _setupBloom() {
    const w = Math.max(1, Math.floor(this.host.clientWidth || 300))
    const h = Math.max(1, Math.floor(this.host.clientHeight || 150))
    const bw = Math.max(1, w >> 2)
    const bh = Math.max(1, h >> 2)
    const q = this.params?.quality || {}
    this.msaaSamples = Math.max(0, Math.min(8, q.msaa ?? 4))
    this.ssaaScale = Math.max(1, Math.min(2, q.ssaa ?? 1))
    const rw = Math.max(1, Math.floor(w * this.ssaaScale))
    const rh = Math.max(1, Math.floor(h * this.ssaaScale))

    // 关键: three 在渲染到 RT 时会关掉内建 tone mapping (只在画布上做), 所以 RT 里
    // 必须是"未映射的线性 HDR" —— 用半浮点存, 才能在合成 pass 里统一做 tone mapping。
    // 之前用 8 位 RT + 在合成里补编码, 高光被截断/地面直接烧成纯白, 整图发雾就是这么来的。
    // 抗锯齿: 画布的 antialias 完全管不到 RT, 必须在 RT 上开 MSAA (WebGL2 多重采样帧缓冲),
    // 否则曲面轮廓、花瓣薄边全是阶梯。ssaa>1 时 RT 按倍率放大, 连着色器内部的锯齿一起压。
    this.rtScene = new THREE.WebGLRenderTarget(rw, rh, {
      type: THREE.HalfFloatType,
      colorSpace: THREE.NoColorSpace,
      samples: this.msaaSamples,
      depthBuffer: true,
    })
    // 亮部/模糊都在 1/4 分辨率上做 —— 泛光本来就是低频的, 省 16 倍填充率。
    // 同样用半浮点, 否则高过 1.0 的亮部在中间缓冲里就被削平了
    const small = { type: THREE.UnsignedByteType, colorSpace: THREE.NoColorSpace, depthBuffer: false, stencilBuffer: false }
    this.rtBright = new THREE.WebGLRenderTarget(bw, bh, small)
    this.rtBlurA = new THREE.WebGLRenderTarget(bw, bh, small)
    this.rtBlurB = new THREE.WebGLRenderTarget(bw, bh, small)

    this.quadScene = new THREE.Scene()
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null)
    this.quad.frustumCulled = false
    this.quadScene.add(this.quad)

    const VS = /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`

    // tone mapping + sRGB 编码: 亮部判定和最终上屏必须用同一套, 否则"看着不亮"的地方也会泛光。
    // three 的 NeutralToneMapping 等价实现 (RT 里 three 不做 tone mapping, 必须自己补)
    const TONEMAP = /* glsl */ `
      vec3 tonemapNeutral(vec3 col) {
        float sc = 0.76;
        float desat = 0.15;
        float mn = min(col.r, min(col.g, col.b));
        float off = mn < 0.08 ? mn - 6.25 * mn * mn : 0.04;
        col = col - vec3(off);
        float peak = max(col.r, max(col.g, col.b));
        float d = 1.0 - sc;
        float np = 1.0 - d * d / (max(peak, sc) + d - sc);
        vec3 comp = col * (np / max(peak, 0.0001));
        float g = 1.0 - 1.0 / (desat * abs(peak - np) + 1.0);
        return (peak < sc) ? col : mix(comp, vec3(np), g);
      }
      vec3 srgbOETF(vec3 c) {
        c = clamp(c, 0.0, 1.0);
        return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
      }`

    // 1) 亮部提取: 先把 HDR 按最终显示效果压缩一遍, 再按"显示出来接近纯白"切亮部
    this.brightMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, uThreshold: { value: 0.99 } },
      vertexShader: VS,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform float uThreshold;
        varying vec2 vUv;
        ${TONEMAP}
        void main() {
          // 输入是未映射的线性 HDR。阈值比较的是"映射之后"的亮度, 所以被光照烧亮的地面
          // 不会被误判成发光体; 自发光把像素顶到 1.0 才会溢光
          vec3 c = texture2D(tDiffuse, vUv).rgb;
          vec3 d = srgbOETF(tonemapNeutral(c));
          float lum = dot(d, vec3(0.2126, 0.7152, 0.0722));
          float w = smoothstep(uThreshold, 1.0, lum);
          gl_FragColor = vec4(c * w * 0.25, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    })
    // 2) 可分离高斯 (5 抽样近似 9 tap)
    this.blurMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, uDir: { value: new THREE.Vector2() } },
      vertexShader: VS,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uDir;
        varying vec2 vUv;
        void main() {
          vec3 s = texture2D(tDiffuse, vUv).rgb * 0.2270;
          s += (texture2D(tDiffuse, vUv + uDir * 1.3846).rgb + texture2D(tDiffuse, vUv - uDir * 1.3846).rgb) * 0.3162;
          s += (texture2D(tDiffuse, vUv + uDir * 3.2308).rgb + texture2D(tDiffuse, vUv - uDir * 3.2308).rgb) * 0.0703;
          gl_FragColor = vec4(s, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    })
    // 3) 合成: 线性场景(带 alpha) + 渐变背景 + 光晕 → 一次 sRGB 编码输出到屏幕
    this.compMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null }, tBloom: { value: null }, tBg: { value: null },
        uStrength: { value: 1.0 }, uMode: { value: 0 },
        // 后处理: 曝光 / 对比度 / 饱和度 / 暗角 / 颗粒 / 色散
        uExposure: { value: 1.0 },
        uContrast: { value: 1.0 },
        uSaturation: { value: 1.0 },
        uVignette: { value: 0.0 },
        uGrain: { value: 0.0 },
        uAberration: { value: 0.0 },
        uTime: { value: 0 },
      },
      vertexShader: VS,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform sampler2D tBloom;
        uniform sampler2D tBg;
        uniform float uStrength;
        uniform float uMode;
        uniform float uExposure;
        uniform float uContrast;
        uniform float uSaturation;
        uniform float uVignette;
        uniform float uGrain;
        uniform float uAberration;
        uniform float uTime;
        varying vec2 vUv;
        ${TONEMAP}
        float hash21(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }
        void main() {
          // RT 里是线性 HDR; 先把渐变背景按 alpha 补上, 再统一 tone mapping + 编码
          vec2 dir = vUv - 0.5;
          // 边缘色散: 越到画面外围 RGB 分离越明显 (真实镜头的横向色差)
          float ab = uAberration * dot(dir, dir) * 2.0;
          vec4 src = texture2D(tDiffuse, vUv);
          if (ab > 0.00001) {
            vec4 cr = texture2D(tDiffuse, vUv + dir * ab);
            vec4 cb = texture2D(tDiffuse, vUv - dir * ab);
            src = vec4(cr.r, src.g, cb.b, src.a);
          }
          vec3 bg = texture2D(tBg, vUv).rgb;
          // 曝光在线性域: 与真实相机的曝光补偿等价, 高光会按 HDR 比例一起抬
          vec3 hdr = (src.rgb + bg * (1.0 - src.a)) * uExposure;
          vec3 glow = texture2D(tBloom, vUv).rgb * 4.0 * uExposure;
          if (uMode > 0.5) {
            if (uMode < 1.5) { gl_FragColor = vec4(hdr, 1.0); return; }
            if (uMode < 2.5) { gl_FragColor = vec4(srgbOETF(tonemapNeutral(hdr)), 1.0); return; }
            if (uMode < 3.5) { gl_FragColor = vec4(glow, 1.0); return; }
            if (uMode < 4.5) { gl_FragColor = vec4(srgbOETF(bg), 1.0); return; }
            gl_FragColor = vec4(vec3(src.a), 1.0); return;
          }
          vec3 col = tonemapNeutral(hdr);
          // 光晕在 tone mapping 之后相加: 视觉上就是"溢出来的光", 不会把花瓣本身糊白
          col = clamp(col + glow * uStrength * 0.5, 0.0, 1.0);
          // 对比度围绕 0.5 灰点, 饱和度按 Rec.709 亮度插值
          col = (col - 0.5) * uContrast + 0.5;
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = max(mix(vec3(luma), col, uSaturation), 0.0);
          // 暗角: 画面四角压暗, 视线自然收到花上
          float vd = length(dir) * 1.4142;
          float vig = smoothstep(0.35, 1.05, vd);
          col *= mix(1.0, 1.0 - uVignette, vig);
          col = srgbOETF(clamp(col, 0.0, 1.0));
          // 颗粒放在编码之后 (显示空间): 顺便打散米白背景上的 8bit 色带
          float n = hash21(vUv * vec2(1920.0, 1080.0) + fract(uTime) * 137.0) - 0.5;
          col += n * uGrain;
          gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        }`,
      depthTest: false, depthWrite: false,
    })

    this.bloomOn = false
    // 只要泛光缓冲建好了就走合成链路 —— 现在 tone mapping 也在合成 pass 里做,
    // 直接渲染反而会和泛光开着的画面亮度不一致
    this.composerOn = !!this.rtScene
    // 调试: ?bloommode=1..5 单独看各层
    const bm = typeof location !== 'undefined'
      ? parseFloat(new URLSearchParams(location.search).get('bloommode') || '0')
      : 0
    if (bm) this.compMat.uniforms.uMode.value = bm
  }

  /**
   * 只改 uniform 的参数 (颜色、散射、透明、泛光、后处理…) 走这里: 不碰几何, 不动顶点,
   * 一帧就能看到结果。拖滑杆时如果每 80ms 重建一次 20 万顶点, 手感是"卡一下跳一格";
   * 走这条路就是连续的。
   */
  applyLive() {
    if (!this.params) return
    this.materials.update(this.params)
    this.applyLighting()
    const q = this.params.quality
    if (q) this.setBloom(q.bloom, q.bloomStrength, q.bloomThreshold)
  }

  setBloom(on, strength, threshold) {
    if (strength != null) this.bloomStrength = strength
    if (threshold != null) {
      this.bloomThreshold = threshold
      if (this.brightMat) this.brightMat.uniforms.uThreshold.value = threshold
    }
    // 光晕开关只影响"加不加那层光"; 画面始终走合成链路
    this.bloomGlow = !!on && (this.bloomStrength ?? 0) > 0.001
  }

  /** 泛光: 场景 → 亮部提取 → 横向模糊 → 纵向模糊 → 合成上屏 */
  _renderBloom() {
    const r = this.renderer
    const bw = this.rtBright.width
    const bh = this.rtBright.height

    r.setRenderTarget(this.rtScene)
    // 透明清屏: 背景不画进 RT, 合成时再用渐变背景按 alpha 补回来
    r.setClearColor(0x000000, 0)
    r.clear()
    // 背景贴图在 RT 里会被渲成纯白 (软件光栅化下 background 全屏 quad 采样失效),
    // 所以 RT 里不画背景, 背景改为在合成 pass 里按屏幕 UV 直接采样渐变纹理补上
    const bgRef = this.scene.background
    this.scene.background = null
    r.render(this.scene, this.camera)
    this.scene.background = bgRef
    r.setClearColor(0x000000, 1)

    this.quad.material = this.brightMat
    this.brightMat.uniforms.tDiffuse.value = this.rtScene.texture
    r.setRenderTarget(this.rtBright)
    r.render(this.quadScene, this.quadCam)

    // 两轮"横 → 纵", 第二轮半径翻倍, 只用一个 1/4 分辨率的缓冲也能拉出大范围的软光晕
    let src = this.rtBright
    for (let i = 0; i < 2; i++) {
      const rad = i === 0 ? 1.0 : 2.2
      this.quad.material = this.blurMat
      this.blurMat.uniforms.tDiffuse.value = src.texture
      this.blurMat.uniforms.uDir.value.set(rad / bw, 0)
      r.setRenderTarget(this.rtBlurA)
      r.render(this.quadScene, this.quadCam)

      this.blurMat.uniforms.tDiffuse.value = this.rtBlurA.texture
      this.blurMat.uniforms.uDir.value.set(0, rad / bh)
      r.setRenderTarget(this.rtBlurB)
      r.render(this.quadScene, this.quadCam)
      src = this.rtBlurB
    }

    this.quad.material = this.compMat
    this.compMat.uniforms.tDiffuse.value = this.rtScene.texture
    this.compMat.uniforms.tBg.value = this.bgTexture || null
    this.compMat.uniforms.tBloom.value = this.rtBlurB.texture
    this.compMat.uniforms.uStrength.value = this.bloomGlow ? this.bloomStrength : 0
    // 后处理参数每帧同步 (都是 uniform, 不触发重建)
    const pp = this.params?.post || {}
    this.compMat.uniforms.uExposure.value = pp.exposure ?? 1
    this.compMat.uniforms.uContrast.value = pp.contrast ?? 1
    this.compMat.uniforms.uSaturation.value = pp.saturation ?? 1
    this.compMat.uniforms.uVignette.value = pp.vignette ?? 0
    this.compMat.uniforms.uGrain.value = pp.grain ?? 0
    this.compMat.uniforms.uAberration.value = pp.aberration ?? 0
    this.compMat.uniforms.uTime.value = this.windTime ?? 0
    r.setRenderTarget(null)
    r.render(this.quadScene, this.quadCam)
  }

  rebuild(params, { frame = false, head = false } = {}) {
    this.params = params
    // 光照可能在别处被改过 (导入 JSON / 预设), 重建立即同步一次
    this.applyLighting()
    // 抗锯齿档位可能来自 URL (?set=quality.msaa:8) 或存档, 初始化时还没参数,
    // 这里补一次 —— 值没变时 setAA 直接返回, 不会白重建 RT
    if (params.quality) this.setAA(params.quality.msaa, params.quality.ssaa)
    if (this.flower) {
      this.scene.remove(this.flower)
      this.flower.traverse((o) => {
        if (o.isMesh && o.geometry) o.geometry.dispose()
      })
      this.flower = null
    }

    this.materials.update(params)
    this.setWireframe(params.quality.wireframe)
    this.setGroundVisible(params.quality.ground)
    this.setShadow(params.quality.shadow)
    if (this.theme !== params.quality.background) this.setBackground(params.quality.background)
    this.controls.autoRotate = !!params.quality.autoRotate
    this.setBloom(params.quality.bloom, params.quality.bloomStrength, params.quality.bloomThreshold)

    const seg = resolveSegments(params)
    const built = buildFlower(params, this.materials, seg)
    this.flower = built.group
    this.buildStats = built.stats
    this.scene.add(this.flower)
    this.updateShadowMap()

    // 落瓣用的花头信息 + 配色: 生成时取一次, 而不是每帧遍历场景
    const headObj = this.flower.getObjectByName('FlowerHead') || this.flower
    this.flower.updateWorldMatrix(true, true)
    const hbox = new THREE.Box3().setFromObject(headObj)
    const hsph = hbox.isEmpty() ? null : hbox.getBoundingSphere(new THREE.Sphere())
    this.headInfo = hsph
      ? { center: hsph.center.clone(), radius: Math.max(0.12, hsph.radius) }
      : { center: new THREE.Vector3(0, 1, 0), radius: 0.3 }
    // 掉瓣时间线: 每片花瓣的位姿 + 脱落顺序, 由 flowerBuilder 烘在 userData 上
    this.headObj = headObj
    const uu = headObj.userData || {}
    this.shedJobs = Array.isArray(uu.shedJobs) ? uu.shedJobs : []
    this.shedTotal = this.shedJobs.length
    this.shedT = 0
    this.shedSpawned = 0
    this.shedCut = 0
    this.materials.setShedCut(0)
    // 接触解算: 花头 userData 上挂着解算器 (纹理 + solve), 材质从这里拿到位移场
    this.contacts = uu.contacts || null
    if (this.contacts) {
      this.contacts.reset()
      this.materials.setPetalDisp(
        this.contacts.texture,
        this.contacts.grid,
        this.contacts.rows,
        params.petal?.collision?.enabled !== false,
      )
    } else {
      this.materials.setPetalDisp(null, null, 0, false)
    }
    this.petalFall.setColors(
      params.material?.baseColor || '#c4245a',
      params.material?.tipColor || '#ffd7e2',
    )

    // 先套用生长比例再取景: 否则花苞状态下相机按"成株"包围盒取景, 画面里只剩一个小小的点
    this._updateGrowth(0, params.anim?.growth || {})
    if (frame) this.frame(head ? 'head' : 'all', false)
    this._emitStats()
    return built.stats
  }

  setWireframe(mode) {
    const on = mode && mode !== 'off'
    for (const mat of [this.materials.petal, this.materials.leaf]) mat.wireframe = on
    for (const mat of [this.materials.stem, this.materials.filament, this.materials.anther, this.materials.disc, this.materials.seed, this.materials.pistil]) {
      mat.wireframe = on
    }
    this.wireframe = mode
  }

  /* ----------------------------- 取景 ----------------------------- */
  frame(mode = 'all', animate = true) {
    if (!this.flower) return
    // 取景依赖 matrixWorld。刚 build 完就取景时矩阵还没被渲染循环更新过,
    // 子节点 (花头/花瓣层) 的 matrixWorld 还是单位阵 —— 包围盒会算到原点,
    // 半径缩到极小, 相机就钻到花茎里, 画面全黑。先强制更新一次。
    this.flower.updateWorldMatrix(true, true)
    const box = new THREE.Box3()
    if (mode === 'head') {
      const head = this.flower.getObjectByName('FlowerHead')
      if (head) box.setFromObject(head)
    }
    if (box.isEmpty()) box.setFromObject(this.flower)

    const sphere = box.getBoundingSphere(new THREE.Sphere())
    const center = sphere.center.clone()
    const radius = Math.max(0.22, sphere.radius)
    const fov = (this.camera.fov * Math.PI) / 180
    const dist = (radius / Math.sin(fov / 2)) * 1.05
    let zoom = 1
    const dir = new THREE.Vector3(0.62, 0.5, 1).normalize()
    // 调试: ?elev=40&azim=25 手动控制俯仰/方位
    if (typeof location !== 'undefined') {
      const q = new URLSearchParams(location.search)
      if (q.has('elev')) {
        const el = (Number(q.get('elev')) * Math.PI) / 180
        const az = (Number(q.get('azim') || 0) * Math.PI) / 180
        dir.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize()
      }
      // 调试: ?zoom=0.45 拉近看建模细节 (1 = 默认全身/花头取景)
      if (q.has('zoom')) zoom = Math.max(0.12, Number(q.get('zoom')) || 1)
    }
    const pos = center.clone().addScaledVector(dir, dist * zoom)

    // 花头特写时把视点略抬高, 让花心正对镜头
    if (mode === 'head') {
      center.y += radius * 0.08
      pos.y += radius * 0.35
    }
    this.camTween = null
    if (animate) {
      this.camTween = {
        fromPos: this.camera.position.clone(),
        toPos: pos,
        fromTarget: this.controls.target.clone(),
        toTarget: center,
        t: 0,
        dur: 0.45,
      }
    } else {
      this.camera.position.copy(pos)
      this.controls.target.copy(center)
      this.controls.update()
    }
  }

  /* ----------------------------- 导出 ----------------------------- */
  exportGLB(filename = 'fastflower.glb') {
    return new Promise((resolve, reject) => {
      if (!this.flower) return reject(new Error('还没有生成花朵'))
      const clone = this.flower.clone(true)
      clone.name = 'FastFlower'
      const shaderMats = new Set([this.materials.petal, this.materials.leaf])
      clone.traverse((o) => {
        if (!o.isMesh) return
        o.castShadow = true
        const hasColor = !!o.geometry.getAttribute('color')
        if (shaderMats.has(o.material) || o.material?.isShaderMaterial) {
          o.material = new THREE.MeshStandardMaterial({
            vertexColors: hasColor,
            color: hasColor ? 0xffffff : '#e8c14e',
            side: THREE.DoubleSide,
            roughness: 0.55,
            metalness: 0.0,
          })
        }
      })
      const exporter = new GLTFExporter()
      exporter.parse(
        clone,
        (result) => {
          const blob = new Blob([result], { type: 'model/gltf-binary' })
          this._download(blob, filename)
          resolve(blob)
        },
        (err) => reject(err),
        { binary: true, onlyVisible: true },
      )
    })
  }

  screenshot(filename = 'fastflower.png') {
    this.renderer.render(this.scene, this.camera)
    return new Promise((resolve) => {
      this.renderer.domElement.toBlob((blob) => {
        if (blob) this._download(blob, filename)
        resolve(blob)
      }, 'image/png')
    })
  }

  _download(blob, filename) {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setTimeout(() => URL.revokeObjectURL(url), 4000)
  }

  /* ----------------------------- 循环 ----------------------------- */
  _emitStats() {
    this.onStats({
      stats: this.buildStats,
      calls: this.renderer.info.render.calls,
      fps: this.fps,
      wireframe: this.wireframe,
    })
  }

  _animate() {
    // 截图模式 (?freeze=N): 渲染 N 帧后停机。
    // headless Chrome 的 --virtual-time-budget 只有在页面不再排帧时才会走完,
    // 一旦我们无限 rAF, 虚拟时间就卡住, --screenshot 会一直不返回。
    if (this.freezeAfter > 0) {
      // 只有"已经有花"的帧才计数 —— 否则构建动画期间就把帧数耗光, 截出来是空画布
      if (this.flower) this.freezeFrames++
      if (this.freezeFrames >= this.freezeAfter) return
    }
    this.raf = requestAnimationFrame(this._animate)
    // 截图模式下用固定步长, 让取景动画在极少的帧内走完 —— 软件光栅化一帧要好几秒,
    // 按真实时间推进的话十几帧才刚起步, 截出来的还是没取好景的构图。
    const dt = this.freezeAfter > 0 ? 0.1 : Math.min(0.05, this.clock.getDelta())

    if (this.camTween) {
      const tw = this.camTween
      tw.t = Math.min(1, tw.t + dt / tw.dur)
      const e = 1 - Math.pow(1 - tw.t, 3)
      this.camera.position.lerpVectors(tw.fromPos, tw.toPos, e)
      this.controls.target.lerpVectors(tw.fromTarget, tw.toTarget, e)
      if (tw.t >= 1) this.camTween = null
    }

    this.controls.update()

    // 环境风: 先解 (力 → 位移), 再把解出来的状态铺到几何上。
    // 花瓣着色器与标准材质共用同一批 uniform 对象, 这里只写一次, 整株就在同一场里动。
    // 标准材质要在世界空间里变形, 需要每个网格自己的模型矩阵逆。
    this.windTime += dt
    this.materials.setTime(this.windTime)
    const w = this.params?.wind || {}
    const deg = THREE.MathUtils.degToRad(w.dirDeg ?? 35)
    this.solver.step(dt, { ...w, dirXv: Math.sin(deg), dirZv: Math.cos(deg) })
    this.materials.applyWind(this.solver)
    if (this.flower) {
      this.flower.traverse((o) => {
        const sh = o.isMesh && o.material && o.material.userData && o.material.userData.windShader
        if (sh) this.materials.syncModelMatrix(sh, o.matrixWorld)
      })
    }

    this._updateAnim(dt, w, deg)

    // 花瓣互穿: 开合/生长都改姿态, 必须在姿态更新之后解, 否则算的是上一帧的花。
    this._updateContacts(dt)

    // 手动调光后主光方向变了, 自阴影深度图必须重烘一次才准。
    // 拖滑杆时每帧都在改, 而深度图是一整趟额外的几何绘制 (20 万顶点),
    // 所以限速到 ~12Hz: 视觉上跟着走, 又不会把拖动本身卡住。
    this._shadowAcc = (this._shadowAcc || 0) + dt
    if (this._shadowDirty && this._shadowAcc > 0.08) {
      this._shadowDirty = false
      this._shadowAcc = 0
      if (this.shadowOn) this.updateShadowMap()
    }

    if (this.composerOn) this._renderBloom()
    else this.renderer.render(this.scene, this.camera)

    this.frameCount++
    const now = performance.now()
    if (now - this.fpsTime > 500) {
      this.fps = Math.round((this.frameCount * 1000) / (now - this.fpsTime))
      this.frameCount = 0
      this.fpsTime = now
      this._emitStats()
    }
  }

  /**
   * 每帧动画: 花瓣开合 + 落瓣。
   * 开合的"目标角"由循环或手动滑条算出来, 再指数平滑过去 —— 参数突变也不会跳帧。
   * 花瓣的开合是在顶点着色器里做的, 所以静态阴影图会跟不上; 只在开合量明显变化时
   * 以 ~7Hz 重烘一次阴影, 兼顾正确性与帧率。
   */
  _updateGrowth(dt, g) {
    if (g.play) {
      if (!this._growPlaying) {
        this._growPlaying = true
        this.growT = 0
      }
      const dur = Math.max(0.5, g.duration ?? 6)
      const hold = Math.max(0, g.hold ?? 1.5)
      this.growT += dt / dur
      if (this.growT > 1 + hold / dur) this.growT = 0
    } else {
      this._growPlaying = false
      this.growT = Math.max(0, Math.min(1, (g.progress ?? 100) / 100))
    }
    const p = Math.max(0, Math.min(1, this.growT))
    const e = p * p * (3 - 2 * p)
    const on = g.enabled !== false
    const s = on ? 0.34 + 0.66 * e : 1
    const f = this.flower
    if (f && Math.abs(f.scale.x - s) > 1e-4) {
      f.scale.setScalar(s)
      f.updateMatrixWorld(true)
    }
    // 缩放会改世界位置 (影子跟着走), 明显变化时重烘一次深度图
    this._shadowTimer += dt
    if (Math.abs(e - this._growShadow) > 0.02 && this._shadowTimer > 0.14) {
      this._growShadow = e
      this._shadowTimer = 0
      this.updateShadowMap()
    }
    return on ? e : 1
  }

  /**
   * 花瓣接触解算: 每帧把"这瓣该往哪让"解出来写进位移场纹理。
   * 姿态 (开合角) 刚被 _updateAnim 改过, 所以必须紧跟在它后面跑。
   */
  _updateContacts(dt) {
    const c = this.contacts
    if (!c) return
    const p = this.params?.petal?.collision || {}
    const on = p.enabled !== false
    c.setEnabled(on)
    this.materials.setPetalDisp(null, null, 0, on)
    // 花头整个收起来了 (掉光/隐藏) 就别再算了
    if (!on || (this.headObj && !this.headObj.visible)) return
    c.solve(dt, {
      openAmt: this.materials.petal.uniforms.uOpenAmt.value,
      strength: p.strength ?? 1,
      maxPush: p.maxPush ?? 0.032,
      smooth: Math.round(p.smooth ?? 2),
      rate: p.rate ?? 16,
    })
  }

  _updateAnim(dt, wind, windDeg) {
    const a = this.params?.anim || {}
    const maxDeg = a.openAmount ?? 26
    let targetDeg = 0
    if (a.openPlay) {
      this.openPhase += dt / Math.max(0.8, a.openPeriod ?? 6.5)
      // 0 → 1 → 0 的呼吸曲线, 停在"张开"那一端的时间更长 (cos 的慢端)
      targetDeg = (0.5 - 0.5 * Math.cos(this.openPhase * Math.PI * 2)) * maxDeg
    } else {
      targetDeg = ((a.openManual ?? 0) / 100) * maxDeg
    }
    const target = THREE.MathUtils.degToRad(targetDeg)
    // 12/s 的收敛速度 ≈ 0.1 秒到 63%, 手感上"跟着手走"但不抖
    this.openAmt += (target - this.openAmt) * Math.min(1, dt * 12)
    if (Math.abs(this.openAmt) < 1e-4) this.openAmt = 0
    // 生长过程: 花苞阶段花瓣是收拢的, 随着整株长大再逐渐张开
    const grow = this._updateGrowth(dt, a.growth || {})
    const closeAmt = (1 - grow) * 0.78
    this.materials.setOpen(this.openAmt + closeAmt)

    // 开合变了才需要重烘阴影 (顶点着色器的变形, 深度图不知道)
    this._shadowTimer += dt
    if (Math.abs(this.openAmt - this._shadowOpen) > 0.02 && this._shadowTimer > 0.14) {
      this._shadowOpen = this.openAmt
      this._shadowTimer = 0
      this.updateShadowMap()
    }

    // 落瓣
    const fall = this.petalFall
    if (!fall) return
    const head = this.headInfo
    if (a.fall && head) {
      const outward = new THREE.Vector3(Math.sin(windDeg), 0, Math.cos(windDeg))
      fall.emit(
        dt,
        a.fallRate ?? 4,
        head.center,
        head.radius * 0.5,
        outward,
        a.fallLife ?? 7,
      )
    }

    // ---- 逐片掉瓣: 外层先谢, 掉完只剩花茎 ----
    // 时间线是"每 gap 秒摘一片", 而不是按概率乱掉 —— 用户要的是"一片一片",
    // 所以节奏必须可数: 第 k 片在 delay + k*gap 秒离开。
    const shed = a.shed || {}
    const total = this.shedTotal || 0
    if (!shed.enabled) {
      if (this.shedCut) {
        this.shedCut = 0
        this.shedT = 0
        this.shedSpawned = 0
        this.materials.setShedCut(0)
        // 把还在空中的那几片收掉, 否则关掉开关后花头回来了、天上还飘着它的花瓣
        this.petalFall?.clear?.()
        if (this.headObj) this.headObj.visible = true
      }
    } else if (total > 0) {
      this.shedT += dt
      const gap = Math.max(0.03, shed.gap ?? 0.18)
      const t0 = this.shedT - (shed.delay ?? 0.8)
      let cut = t0 <= 0 ? 0 : Math.floor(t0 / gap)
      if (cut > total) cut = total
      // 只增不减: 拖动「每片间隔」时不能让时间线倒回去 —— 已经掉下去的瓣不会飞回花上,
      // 而且倒回会让 uShedCut 变小、被 discard 的花瓣重新长出来。
      if (cut < this.shedCut) cut = this.shedCut
      // 新离开的每一片都在同一帧从花头"摘"到空中, 位姿完全重合, 看不出切换
      while (this.shedSpawned < cut) {
        const j = this.shedJobs[this.shedSpawned]
        if (j) {
          // 花头当前的 world 矩阵: 花瓣起飞的位置 = 它在花上的位置 (含风摆)
          this.headObj.updateWorldMatrix(true, false)
          fall.shedOne(j.matrix, j.len, j.wid, shed.life ?? 9, this.headObj.matrixWorld)
        }
        this.shedSpawned++
      }
      if (cut !== this.shedCut) {
        this.shedCut = cut
        this.materials.setShedCut(cut)
        // 全部掉完: 连花托/副冠/花心一起收掉, 画面里只剩花茎和叶
        if (this.headObj) this.headObj.visible = cut < total || (shed.keepHead ?? false)
      }
    }

    const windVec = new THREE.Vector3(Math.sin(windDeg), 0, Math.cos(windDeg))
    fall.update(dt, {
      windVec,
      windSpeed: (wind?.strength ?? 0) * (a.fallWind ?? 1),
      groundY: 0.012,
      gravity: 1.9,
    })
  }

  resize() {
    const w = this.host.clientWidth || 1
    const h = this.host.clientHeight || 1
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    if (this.rtScene) {
      // RT 是超采样尺寸, resize 时必须跟着倍率走, 否则窗口一变画面就被拉伸
      const sc = this.ssaaScale || 1
      this.rtScene.setSize(Math.max(1, Math.floor(w * sc)), Math.max(1, Math.floor(h * sc)))
      const bw = Math.max(1, Math.floor(w) >> 2)
      const bh = Math.max(1, Math.floor(h) >> 2)
      this.rtBright.setSize(bw, bh)
      this.rtBlurA.setSize(bw, bh)
      this.rtBlurB.setSize(bw, bh)
    }
  }

  /**
   * 改抗锯齿: MSAA 采样数 / 超采样倍率都绑定在 RT 的帧缓冲上, 改完必须重建 RT。
   * 重建只做纹理, 不动场景 (不会重建花朵几何)。
   */
  setAA(msaa, ssaa) {
    const q = this.params?.quality
    if (q) {
      if (msaa != null) q.msaa = msaa
      if (ssaa != null) q.ssaa = ssaa
    }
    const nextMsaa = Math.max(0, Math.min(8, msaa ?? this.msaaSamples ?? 4))
    const nextSsaa = Math.max(1, Math.min(2, ssaa ?? this.ssaaScale ?? 1))
    if (nextMsaa === this.msaaSamples && nextSsaa === this.ssaaScale) return
    for (const rt of [this.rtScene, this.rtBright, this.rtBlurA, this.rtBlurB]) if (rt) rt.dispose()
    for (const m of [this.brightMat, this.blurMat, this.compMat]) if (m) m.dispose()
    this._setupBloom()
    this.setBloom(this.params?.quality.bloom, this.params?.quality.bloomStrength, this.params?.quality.bloomThreshold)
    this.resize()
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    this._resizeObserver.disconnect()
    this.controls.dispose()
    if (this.flower) {
      this.flower.traverse((o) => {
        if (o.isMesh && o.geometry) o.geometry.dispose()
      })
    }
    this.materials.dispose()
    for (const rt of [this.rtScene, this.rtBright, this.rtBlurA, this.rtBlurB]) if (rt) rt.dispose()
    for (const m of [this.brightMat, this.blurMat, this.compMat]) if (m) m.dispose()
    if (this.quad) this.quad.geometry.dispose()
    if (this.shadowRT) this.shadowRT.dispose()
    if (this.shadowDepthMat) this.shadowDepthMat.dispose()
    if (this.bgTexture) this.bgTexture.dispose()
    if (this.envTexture) this.envTexture.dispose()
    this.ground.geometry.dispose()
    this.ground.material.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }
}




