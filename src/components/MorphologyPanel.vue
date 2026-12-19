<template>
  <Section title="植物志形态" hint="Flora of China">
    <div v-if="mo" class="mo">
      <div class="mo-head">
        <b>{{ mo.name }}</b>
        <i>{{ mo.latin }}</i>
      </div>
      <div class="mo-fam">{{ mo.family }}</div>
      <dl>
        <dt>花被</dt><dd>{{ mo.petals }}</dd>
        <dt>轮数</dt><dd>{{ mo.whorls }}</dd>
        <dt>雄蕊</dt><dd>{{ mo.stamens ? mo.stamens + ' 枚' : '不显著 (头状花序)' }}</dd>
        <dt>花序</dt><dd>{{ mo.flower }}</dd>
        <dt>叶型</dt><dd>{{ leafLabel }}</dd>
        <dt>叶缘</dt><dd>{{ mo.leafMargin }}</dd>
        <dt>叶序</dt><dd>{{ arrLabel }}</dd>
      </dl>
      <p class="note">{{ mo.note }}</p>
      <p class="src">数据来源: 植物智 plantplus.cn / iPlant《中国植物志》</p>
      <p class="warn" v-if="custom">当前是「随机花」, 叶型/锯齿仍按上一物种保留; 切到任一预设可回到该物种的严格形态。</p>
    </div>
    <div v-else class="mo empty">随机花: 无对应物种条目, 参数由随机形变生成</div>
  </Section>
</template>

<script setup>
import { computed } from 'vue'
import Section from './ui/Section.vue'
import { state } from '../store/flowerStore.js'
import { MORPHOLOGY } from '../core/morphology.js'

const mo = computed(() => MORPHOLOGY[state.presetId] || null)
const custom = computed(() => state.presetId === 'custom')
const leafLabel = computed(() => {
  const t = mo.value?.leafType
  if (t === 'pinnate') return `羽状复叶 (${mo.value?.leaflets ?? 0} 小叶)`
  if (t === 'ternate') return '二回三出复叶 (9 小叶)'
  return '单叶'
})
const arrLabel = computed(() => {
  const a = mo.value?.leafArrangement
  return a === 'opposite' ? '对生' : a === 'whorled' ? '轮生' : '互生'
})
</script>

<style scoped>
.mo { padding: 2px 0 10px; }
.mo-head { display: flex; align-items: baseline; gap: 8px; }
.mo-head b { font-size: 13px; color: var(--text-1); }
.mo-head i { font-size: 11px; color: var(--text-3); font-style: italic; }
.mo-fam { font-size: 10.5px; color: var(--text-3); margin: 3px 0 8px; }
dl { display: grid; grid-template-columns: 38px 1fr; gap: 3px 8px; margin: 0; font-size: 11px; }
dt { color: var(--text-3); }
dd { margin: 0; color: var(--text-2); }
.note { font-size: 10.5px; line-height: 1.6; color: var(--text-3); margin: 8px 0 0; }
.src { font-size: 10px; color: var(--text-4, var(--text-3)); opacity: 0.75; margin: 6px 0 0; }
.warn { font-size: 10px; line-height: 1.55; color: #e0a24a; margin: 6px 0 0; }
.mo.empty { font-size: 10.5px; color: var(--text-3); line-height: 1.6; }
</style>