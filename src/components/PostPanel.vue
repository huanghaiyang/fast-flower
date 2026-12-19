<template>
  <!-- data-live: 这一块的参数只改 uniform, 不重建几何 —— App 收到 input 事件时走 applyLive -->
  <div data-live="1">
    <Section title="抗锯齿" hint="Anti-aliasing">
      <SelectRow label="MSAA" v-model="msaaSel" :options="msaaOptions"
        hint="场景先渲到 RT, 画布自带的 antialias 对它无效 —— 只能在 RT 上开多重采样。4x 是性价比拐点" />
      <SliderRow label="超采样倍率" v-model="q.ssaa" :min="1" :max="2" :step="0.25"
        hint="RT 按倍率放大渲染再缩回合成: 连着色器边缘和细高光的锯齿一起压掉, 代价是填充率按平方涨" />
      <div class="aa-info">
        <span>RT 尺寸</span><b>{{ rtSize }}</b>
        <span>· 采样 {{ q.msaa || 0 }}x</span>
      </div>
    </Section>

    <Section title="后处理" hint="Post / Grading">
      <SliderRow label="曝光" v-model="post.exposure" :min="0.5" :max="2" :step="0.01"
        hint="进 tone mapping 之前的线性增益, 等价于相机曝光补偿" />
      <SliderRow label="对比度" v-model="post.contrast" :min="0.8" :max="1.4" :step="0.005" hint="围绕 0.5 灰点展开/收拢" />
      <SliderRow label="饱和度" v-model="post.saturation" :min="0" :max="1.6" :step="0.01" hint="0 = 黑白, 1 = 原始" />
      <SliderRow label="暗角" v-model="post.vignette" :min="0" :max="1" :step="0.01" hint="四角压暗, 把视线收到花上" />
      <SliderRow label="胶片颗粒" v-model="post.grain" :min="0" :max="0.15" :step="0.005"
        hint="显示空间加噪, 顺便打散米白背景上的 8bit 色带" />
      <SliderRow label="边缘色散" v-model="post.aberration" :min="0" :max="0.03" :step="0.001"
        hint="横向色差: RGB 沿画面径向分离, 越靠边越明显" />
    </Section>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import Section from './ui/Section.vue'
import SelectRow from './ui/SelectRow.vue'
import SliderRow from './ui/SliderRow.vue'
import { state, sceneApi } from '../store/flowerStore.js'

const q = computed(() => state.params.quality)
const post = computed(() => state.params.post)

const msaaOptions = [
  { value: 0, label: '关闭' },
  { value: 2, label: '2x' },
  { value: 4, label: '4x · 推荐' },
  { value: 8, label: '8x · 慢' },
]

// MSAA 改了必须重建 RT (帧缓冲属性), 所以单独走 setAA, 不走参数重建
const msaaSel = computed({
  get: () => q.value.msaa ?? 4,
  set: (v) => {
    const n = Number(v)
    q.value.msaa = n
    sceneApi.setAA?.(n, q.value.ssaa ?? 1)
  },
})

const rtSize = computed(() => {
  const host = document.querySelector('.viewport canvas')
  const w = host ? host.clientWidth : 0
  const h = host ? host.clientHeight : 0
  const sc = q.value.ssaa ?? 1
  if (!w || !h) return '—'
  return `${Math.round(w * sc)} × ${Math.round(h * sc)}`
})
</script>

<style scoped>
.aa-info { display: flex; flex-wrap: wrap; gap: 5px; align-items: baseline; font-size: 10.5px; color: var(--text-3); padding: 2px 0 8px; }
.aa-info b { color: var(--accent); font-size: 11.5px; font-variant-numeric: tabular-nums; }
</style>