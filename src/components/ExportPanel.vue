<template>
  <Section title="导出" hint="Export">
    <div class="btn-grid">
      <button class="btn primary" :disabled="!state.ready" @click="onGLB">📦 导出 GLB</button>
      <button class="btn" :disabled="!state.ready" @click="onPNG">📷 截图 PNG</button>
      <button class="btn" @click="exportJSON">🧾 参数 JSON</button>
      <button class="btn" @click="fileInput?.click()">📥 导入参数</button>
    </div>
    <input ref="fileInput" type="file" accept=".json,application/json" style="display: none" @change="onFile" />
    <div class="btn-grid" style="margin-top: 6px">
      <button class="btn" @click="frame('all')">⛶ 整枝取景</button>
      <button class="btn" @click="frame('head')">🔍 花头特写</button>
    </div>
    <p class="note">
      GLB 导出会自动把花瓣的自定义着色器换成带顶点色的标准材质 (脉纹不随文件导出),
      Unity / Blender / three 里可以直接打开。
    </p>
  </Section>
</template>

<script setup>
import { ref } from 'vue'
import Section from './ui/Section.vue'
import { state, sceneApi, frame, exportJSON, importJSON } from '../store/flowerStore.js'
const fileInput = ref(null)

function onGLB() {
  sceneApi.exportGLB?.(`fastflower-${state.params.seed}.glb`)
}
function onPNG() {
  sceneApi.screenshot?.(`fastflower-${state.params.seed}.png`)
}
async function onFile(e) {
  const f = e.target.files?.[0]
  if (!f) return
  const text = await f.text()
  importJSON(text)
  e.target.value = ''
}
</script>

<style scoped>
.btn-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.note { margin: 10px 0 2px; font-size: 10.5px; line-height: 1.55; color: var(--text-3); }
</style>