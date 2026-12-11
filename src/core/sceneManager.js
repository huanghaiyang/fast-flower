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

    this.materials = createMaterials({
      material: {
        baseColor: '#d94a72', tipColor: '#ffd7e2', throatColor: '#8e1f43',
        veinStrength: 0.38, translucency: 0.8, sheen: 0.6, roughness: 0.52, emissive: 0,
        centerColor: '#f2c14e', stemColor: '#3f7a3a', leafColor: '#356b35', leafTipColor: '#7bbf58',
      },
      petal: { veinCount: 11 },
    })
    this.materials.setLights(this._lightDirs())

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
      // 花瓣已经是闭合壳体, 深度图只写"朝向光的那一层" —— 用 FrontSide,
      // 否则背面壳体也会写深度, 把正面自遮挡出一条条黑线 (shadow acne)
      side: THREE.FrontSide,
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
    this.shadowBiasNdc = 0.006 / (cam.far - cam.near)
    this.shadowSoftNdc = 0.004 / (cam.far - cam.near)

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
  rebuild(params, { frame = false, head = false } = {}) {
    this.params = params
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

    const seg = resolveSegments(params)
    const built = buildFlower(params, this.materials, seg)
    this.flower = built.group
    this.buildStats = built.stats
    this.scene.add(this.flower)
    this.updateShadowMap()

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
    const dir = new THREE.Vector3(0.62, 0.5, 1).normalize()
    // 调试: ?elev=40&azim=25 手动控制俯仰/方位
    if (typeof location !== 'undefined') {
      const q = new URLSearchParams(location.search)
      if (q.has('elev')) {
        const el = (Number(q.get('elev')) * Math.PI) / 180
        const az = (Number(q.get('azim') || 0) * Math.PI) / 180
        dir.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize()
      }
    }
    const pos = center.clone().addScaledVector(dir, dist)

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

    this.renderer.render(this.scene, this.camera)

    this.frameCount++
    const now = performance.now()
    if (now - this.fpsTime > 500) {
      this.fps = Math.round((this.frameCount * 1000) / (now - this.fpsTime))
      this.frameCount = 0
      this.fpsTime = now
      this._emitStats()
    }
  }

  resize() {
    const w = this.host.clientWidth || 1
    const h = this.host.clientHeight || 1
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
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



