<template>
  <Section title="曲面细分 / 场景" hint="Quality">
    <SelectRow label="细分档位" v-model="q.level" :options="levels" hint="每片花瓣的 u/v 网格密度; 高画质下单瓣约 1500 顶点" />
    <ToggleRow label="自适应细分" v-model="q.adaptive"
      hint="花瓣总数很多时自动降低单瓣细分, 把顶点预算压在 ~30 万以内" />
    <div class="seg-info">
      <span>当前单瓣网格</span>
      <b>{{ seg.uSeg }} × {{ seg.vSeg }}</b>
      <span>≈ {{ perVerts.toLocaleString() }} 顶点 / 瓣</span>
    </div>
    <SelectRow label="背景" v-model="q.background" :options="backgrounds" hint="摄影棚 / 墨黑 / 晨雾 / 夜蓝" />
    <ToggleRow label="地面与投影" v-model="q.ground" hint="关闭后只留花体, 适合抠图/预览" />
    <ToggleRow label="阴影" v-model="q.shadow" hint="主光投影; 关掉可提升低端设备帧率" />
    <ToggleRow label="光追遮蔽" v-model="q.rayTracing"
      hint="构建时对每片花瓣发射光线与所有花瓣求交, 算出天光被挡掉多少 (射线追踪 AO)。关掉后花心只剩按层压暗, 层次会糊成一团" />
    <SelectRow label="光追采样" v-model="q.rtRays" :options="rayOptions"
      :hint="'每个采样点的光线数; 越多越细腻, 构建越慢 (当前 ' + rayOptions.length + ' 档)'" />
    <ToggleRow label="自动旋转" v-model="q.autoRotate" hint="相机绕花缓慢环绕, 方便观察背面" />
    <ToggleRow label="泛光" v-model="q.bloom"
      hint="后期泛光: 只有超过阈值的高亮 (自发光 / 高光 / 花心) 才会溢出光晕。关掉可省一次全屏后期" />
    <SliderRow label="泛光强度" v-model="q.bloomStrength" :min="0" :max="2" :step="0.01" hint="光晕的强度; 0 = 直接关闭后期链路" />
    <SliderRow label="泛光阈值" v-model="q.bloomThreshold" :min="0.7" :max="1" :step="0.005" hint="按映射后的显示亮度算 (1.0 = 纯白)。低于 0.95 会把米白背景也糊成一团雾" />
    <ToggleRow label="线框" v-model="q.wireframe" hint="显示三角面, 用于检查曲面细分是否足够" />
  </Section>
</template>

<script setup>
import { computed } from 'vue'
import Section from './ui/Section.vue'
import SelectRow from './ui/SelectRow.vue'
import ToggleRow from './ui/ToggleRow.vue'
import SliderRow from './ui/SliderRow.vue'
import { state } from '../store/flowerStore.js'
import { QUALITY_LEVELS, resolveSegments } from '../core/params.js'

const q = computed(() => state.params.quality)
const seg = computed(() => resolveSegments(state.params))
const perVerts = computed(() => (seg.value.uSeg + 1) * (seg.value.vSeg + 1))

const levels = Object.entries(QUALITY_LEVELS).map(([value, v]) => ({
  value,
  label: `${v.label} · ${v.uSeg}×${v.vSeg}`,
}))

const rayOptions = [
  { value: 4, label: '4 条 · 快' },
  { value: 6, label: '6 条 · 标准' },
  { value: 10, label: '10 条 · 细腻' },
  { value: 16, label: '16 条 · 慢' },
]

const backgrounds = [
  { value: 'studio', label: '米白摄影棚' },
  { value: 'ink', label: '墨黑' },
  { value: 'dawn', label: '晨雾' },
  { value: 'night', label: '夜蓝' },
]
</script>

<style scoped>
.seg-info { display: flex; flex-wrap: wrap; gap: 5px; align-items: baseline; font-size: 10.5px; color: var(--text-3); padding: 2px 0 8px; }
.seg-info b { color: var(--accent); font-size: 11.5px; font-variant-numeric: tabular-nums; }
</style>