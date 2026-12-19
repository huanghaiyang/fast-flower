<template>
  <div class="viewport-wrap">
    <div ref="host" class="viewport-canvas"></div>

    <div class="overlay stats-card">
      <div class="stat-line">
        <span class="k">花瓣</span><b>{{ state.stats.petals }}</b>
        <span class="sep">·</span>
        <span class="k">网格</span><b>{{ (state.stats.meshes || 0) }}</b>
      </div>
      <div class="stat-line">
        <span class="k">顶点</span><b>{{ fmt(state.stats.verts) }}</b>
        <span class="sep">·</span>
        <span class="k">三角面</span><b>{{ fmt(state.stats.tris) }}</b>
      </div>
      <div class="stat-line">
        <span class="k">构建</span><b>{{ (state.stats.buildMs || 0).toFixed(1) }} ms</b>
        <span class="sep">·</span>
        <span class="k">FPS</span><b>{{ state.fps }}</b>
      </div>
      <div class="stat-line">
        <span class="k">高</span><b>{{ (state.stats.height || 0).toFixed(2) }} m</b>
        <span class="sep">·</span>
        <span class="k">冠幅</span><b>{{ (state.stats.width || 0).toFixed(2) }} m</b>
      </div>
      <div class="stat-line subtle">
        <span class="k">绘制调用</span><b>{{ state.calls }}</b>
      </div>
    </div>

    <div class="overlay brand-chip">
      <span class="dot"></span>
      <b>{{ presetName }}</b>
      <span class="seed">seed {{ state.params.seed }}</span>
    </div>

    <div class="overlay view-help">
      左键旋转 · 右键平移 · 滚轮缩放 · 花头特写见右侧「导出」
    </div>

    <div v-if="state.busy" class="busy">
      <span class="spinner"></span> 正在重建花瓣曲面…
    </div>

    <div v-if="state.error" class="error-banner">
      <button class="close" @click="state.error = ''">✕</button>
      <b>生成失败</b>
      <pre>{{ state.error }}</pre>
    </div>

    <div v-if="!state.ready" class="booting">初始化渲染器…</div>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { FlowerScene } from '../core/sceneManager.js'
import { state, sceneApi, updateStats, setWireframe, markBuildDone } from '../store/flowerStore.js'
import { getPreset } from '../core/presets.js'

const host = ref(null)
let scene = null
let disposed = false

const presetName = computed(() => {
  if (state.presetId === 'custom') return '随机花'
  return getPreset(state.presetId).name
})

function fmt(n) {
  return (n || 0).toLocaleString('en-US')
}

onMounted(() => {
  try {
    scene = new FlowerScene(host.value, { onStats: updateStats })
  } catch (e) {
    state.error = `WebGL 初始化失败: ${e.message}`
    return
  }
  sceneApi.rebuild = (params, opts) => scene.rebuild(params, opts)
  sceneApi.frame = (mode) => scene.frame(mode)
  sceneApi.exportGLB = (name) => scene.exportGLB(name)
  sceneApi.screenshot = (name) => scene.screenshot(name)
  sceneApi.setWireframe = (mode) => scene.setWireframe(mode)
  sceneApi.setAA = (msaa, ssaa) => scene.setAA(msaa, ssaa)
  sceneApi.applyLive = () => scene.applyLive()
  // 调试: 暴露 scene 实例, 便于用 CDP 直接驱动 _updateAnim 做时间线验证
  sceneApi.scene = scene

  // 首帧: 直接按当前参数生成, 并自动取景
  try {
    scene.rebuild(state.params, { frame: true })
    // 调试: ?frame=head 首帧就取花头特写
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('frame') === 'head') {
      scene.frame('head')
    }
    state.ready = true
  } catch (e) {
    state.error = e.stack || e.message
    console.error(e)
  }
})

watch(() => state.rebuildVersion, () => {
  if (!scene) return
  const mode = state.frameMode
  state.frameMode = 'none'
  state.busy = true
  // 先让浏览器把「重建中」画出来, 再做同步的几何构建
  nextTick(() => setTimeout(() => {
    if (disposed || !scene) return
    try {
      state.error = ''
      scene.rebuild(state.params, { frame: mode !== 'none', head: mode === 'head' })
    } catch (e) {
      state.error = e.stack || e.message
      console.error(e)
    } finally {
      state.busy = false
      markBuildDone()
    }
  }, 0))
})

watch(() => state.frameVersion, () => {
  if (!scene) return
  scene.frame(state.frameMode === 'head' ? 'head' : 'all')
})

// 这些只影响渲染状态, 不需要重建几何, 立即生效
watch(() => state.params.quality.wireframe, (v) => scene?.setWireframe(v))
watch(() => state.params.quality.ground, (v) => scene?.setGroundVisible(v))
watch(() => state.params.quality.shadow, (v) => scene?.setShadow(v))
watch(() => state.params.quality.background, (v) => scene?.setBackground(v))
watch(() => state.params.quality.autoRotate, (v) => { if (scene) scene.controls.autoRotate = !!v })
// 泛光三项只改后期参数, 不重建几何
watch(() => [state.params.quality.bloom, state.params.quality.bloomStrength, state.params.quality.bloomThreshold],
  ([on, s, th]) => scene?.setBloom(on, s, th))
// 自发光改的是 uniform (花瓣) + 标准材质 emissive (花心), 直接重走进材质更新即可
watch(() => [state.params.material.emissive, state.params.material.emissiveColor, state.params.material.emissiveMode,
  state.params.material.centerGlow], () => {
  if (!scene) return
  scene.materials.update(state.params)
})
// 散射四项是纯 uniform: 拖滑杆不该重建几何
watch(() => [state.params.material.scatter, state.params.material.scatterPower,
  state.params.material.scatterDepth, state.params.material.scatterColor], () => {
  if (!scene) return
  scene.materials.update(state.params)
})

onBeforeUnmount(() => {
  disposed = true
  scene?.dispose()
  scene = null
})
</script>

<style scoped>
.viewport-wrap { position: relative; overflow: hidden; min-width: 0; min-height: 0; background: #0b0d10; }
.viewport-canvas { position: absolute; inset: 0; }
.viewport-canvas :deep(canvas) { display: block; width: 100%; height: 100%; }

.overlay { position: absolute; z-index: 3; pointer-events: none; }

.stats-card {
  top: 14px; right: 14px; padding: 10px 12px; min-width: 210px;
  background: rgba(12, 14, 18, 0.58); border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 10px; backdrop-filter: blur(10px); color: #e9edf4;
  font-size: 11px; line-height: 1.75; font-variant-numeric: tabular-nums;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
}
.stat-line { display: flex; align-items: baseline; gap: 5px; white-space: nowrap; }
.stat-line b { color: #fff; font-weight: 600; }
.stat-line .k { color: rgba(233, 237, 244, 0.6); }
.stat-line .sep { color: rgba(233, 237, 244, 0.28); }
.stat-line.subtle { opacity: 0.72; }

.brand-chip {
  top: 14px; left: 14px; display: flex; align-items: center; gap: 7px;
  padding: 5px 11px; border-radius: 999px; color: #fff; font-size: 11.5px;
  background: rgba(12, 14, 18, 0.5); border: 1px solid rgba(255, 255, 255, 0.14);
  backdrop-filter: blur(8px);
}
.brand-chip .dot { width: 6px; height: 6px; border-radius: 50%; background: #ff7a9e; box-shadow: 0 0 8px #ff7a9e; }
.brand-chip .seed { color: rgba(255, 255, 255, 0.55); font-size: 10.5px; }

.view-help {
  left: 14px; bottom: 12px; font-size: 10.5px; color: rgba(255, 255, 255, 0.66);
  background: rgba(10, 12, 16, 0.42); border-radius: 20px; padding: 4px 10px;
  backdrop-filter: blur(6px);
}

.busy {
  position: absolute; left: 50%; top: 16px; transform: translateX(-50%); z-index: 4;
  display: flex; align-items: center; gap: 8px; padding: 5px 12px; border-radius: 999px;
  background: rgba(16, 18, 24, 0.8); color: #ffe6ee; font-size: 11px;
  border: 1px solid rgba(255, 122, 158, 0.35);
}
.spinner {
  width: 11px; height: 11px; border-radius: 50%;
  border: 2px solid rgba(255, 122, 158, 0.25); border-top-color: #ff7a9e;
  animation: spin 0.7s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }

.error-banner {
  position: absolute; left: 50%; top: 52px; transform: translateX(-50%); z-index: 6;
  max-width: min(720px, 86%); padding: 10px 14px; border-radius: 10px;
  background: rgba(60, 12, 20, 0.94); border: 1px solid #a33; color: #ffd9dd;
  font-size: 11px;
}
.error-banner pre { margin: 6px 0 0; white-space: pre-wrap; max-height: 220px; overflow: auto; }
.error-banner .close { position: absolute; right: 6px; top: 6px; background: none; border: none; color: #ffd9dd; cursor: pointer; }

.booting { position: absolute; inset: 0; display: grid; place-items: center; color: #8b93a5; font-size: 12px; }
</style>