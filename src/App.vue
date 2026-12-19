<template>
  <div class="app" :class="{ 'sidebar-hidden': !sidebarOpen }">
    <header class="topbar">
      <button class="icon-btn only-narrow" title="参数面板" @click="sidebarOpen = !sidebarOpen">☰</button>
      <div class="brand">
        <span class="logo">🌸</span>
        <span>FastFlower</span>
        <small>程序化精细花朵生成器 · Vue 3 + Three.js</small>
      </div>
      <span class="preset-tag">{{ presetLabel }}</span>
      <div class="spacer"></div>

      <div class="seed-box">
        <span class="muted">seed</span>
        <input type="number" min="1" :value="p.seed" @change="onSeed($event.target.value)" />
        <button class="icon-btn" title="随机种子 (S)" @click="onRandomSeed">🎲</button>
      </div>
      <button class="btn primary" title="随机形变 + 随机配色" @click="onRandomFlower">✨ 随机花</button>
      <button class="btn" title="按当前参数重建 (R)" @click="onRebuild">⟳ 重建</button>
      <button class="btn" title="整枝取景 (F)" @click="onFrame">⛶ 取景</button>
      <button class="btn" :class="{ active: p.quality.wireframe }" title="线框 (W)" @click="toggleWire">🕸 线框</button>
      <button class="btn" :disabled="!state.ready" title="导出 GLB" @click="onGLB">📦 GLB</button>
    </header>

    <aside class="sidebar" :class="{ open: sidebarOpen }" @input="onParamInput" @change="onParamInput">
      <ControlPanel />
    </aside>

    <Viewport />

    <div v-if="state.error && !state.ready" class="fatal">{{ state.error }}</div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import ControlPanel from './components/ControlPanel.vue'
import Viewport from './components/Viewport.vue'
import {
  state, sceneApi, setSeed, randomSeed, randomFlower, rebuildNow, frame,
  requestRebuild, setWireframe,
} from './store/flowerStore.js'
import { getPreset } from './core/presets.js'

const p = computed(() => state.params)
const sidebarOpen = ref(true)
const presetLabel = computed(() => (state.presetId === 'custom' ? '随机花' : getPreset(state.presetId).name))

/**
 * 侧栏里任何原生控件的 input/change 都触发重建 —— 不需要每个面板单独接线。
 * 例外: 带 data-live 的区块 (后处理 / 抗锯齿 / 散射) 只改 uniform, 直接 applyLive,
 * 不重建几何 —— 20 万顶点重建一次 300~600ms, 拖一根滑杆就等于卡死。
 */
function onParamInput(e) {
  if (e.target && e.target.type === 'file') return
  const live = e.target && e.target.closest && e.target.closest('[data-live]')
  if (live) {
    sceneApi.applyLive?.()
    return
  }
  requestRebuild('none', 80)
}

function onSeed(v) {
  setSeed(v)
}
function onRandomSeed() {
  randomSeed()
}
function onRandomFlower() {
  randomFlower()
}
function onRebuild() {
  rebuildNow('none')
}
function onFrame() {
  frame('all')
}
function toggleWire() {
  const next = !p.value.quality.wireframe
  p.value.quality.wireframe = next
  setWireframe(next)
}
function onGLB() {
  sceneApi.exportGLB?.(`fastflower-${p.value.seed}.glb`)
}

function onKeydown(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  const el = e.target
  const tag = el && el.tagName ? el.tagName.toLowerCase() : ''
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || (el && el.isContentEditable)) return
  const k = e.key.toLowerCase()
  if (k === 'w') { e.preventDefault(); toggleWire() }
  if (k === 'f') { e.preventDefault(); onFrame() }
  if (k === 'r') { e.preventDefault(); onRebuild() }
  if (k === 's') { e.preventDefault(); onRandomSeed() }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>