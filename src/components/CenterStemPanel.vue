<template>
  <Section title="花心" hint="Center">
    <SelectRow label="花心类型" v-model="c.type" :options="centerTypes" hint="雄蕊群 (玫瑰/樱花) / 花盘 (向日葵) / 雌蕊 (郁金香/荷花)" />
    <template v-if="c.type !== 'none'">
      <SliderRow label="数量" v-model="c.count" :min="1" :max="320" :step="1" hint="雄蕊根数 / 花盘籽粒数 / 柱头裂片数" />
      <SliderRow label="半径" v-model="c.radius" :min="0.02" :max="0.5" :step="0.005" hint="花心在花托上的分布半径" />
      <SliderRow label="长度" v-model="c.length" :min="0.02" :max="0.8" :step="0.005" hint="花丝 / 花柱 / 花盘高度" />
      <SliderRow label="花药大小" v-model="c.anther" :min="0.005" :max="0.09" :step="0.001" hint="花药椭球半径" />
      <SliderRow label="展开角度" v-model="c.spread" :min="0" :max="1.4" :step="0.01" hint="雄蕊向外张开的程度 (弧度)" />
    </template>
  </Section>

  <Section title="花茎与叶片" hint="Stem & Leaves">
    <SliderRow label="花茎长度" v-model="s.length" :min="0.5" :max="3" :step="0.02" hint="从地面到花托的长度" />
    <SliderRow label="弯曲程度" v-model="s.bend" :min="0" :max="0.35" :step="0.005" hint="花茎 S 形弯曲的幅度, 按茎长比例" />
    <SliderRow label="茎粗" v-model="s.radius" :min="0.008" :max="0.08" :step="0.001" hint="花茎基部半径" />
    <SelectRow label="花茎形态" v-model="s.style" :options="stemStyles" hint="玫瑰带刺, 向日葵与菊花茎上有硬毛; 刺/毛是独立几何体" />
    <SliderRow label="叶片数量" v-model="s.leaves" :min="0" :max="8" :step="1" hint="沿花茎生长的叶片数" />
    <SliderRow label="叶片大小" v-model="s.leafSize" :min="0.2" :max="1.4" :step="0.01" hint="叶长; 叶片复用花瓣曲面算法 (带中肋与卷曲)" />
    <SelectRow label="叶片形状" v-model="s.leafShape" :options="leafShapes" hint="卵形 (玫瑰/山茶) / 披针形 (百合) / 心形 (向日葵) / 线形 (郁金香/菊花) / 针形" />
    <SelectRow label="叶片排列" v-model="s.leafArrangement" :options="leafArrangements" hint="互生 (逐片错开) / 对生 (两两相对) / 轮生 (三片一圈)" />
    <SelectRow label="叶型" v-model="s.leafType" :options="leafTypes" hint="简单叶 / 羽状复叶 (玫瑰 5~9 小叶) / 二回三出复叶 (牡丹、大丽花 9 小叶) —— 由植物志数据决定, 复叶会生成叶轴" />
    <SliderRow label="小叶数" v-model="s.leaflets" :min="3" :max="11" :step="2" hint="复叶的小叶数 (含顶生小叶), 只在复叶时生效" />
    <SliderRow label="叶缘锯齿" v-model="s.leafSerration" :min="0" :max="1" :step="0.01" hint="0 = 全缘 (莲/百合), 1 = 锐锯齿 (玫瑰/樱花)" />
    <SliderRow label="叶片厚度" v-model="s.leafThickness" :min="0.001" :max="0.02" :step="0.0005" hint="叶片是有侧壁的厚板, 侧看能看到叶缘厚度" />
    <SliderRow label="萼片数量" v-model="s.sepals" :min="0" :max="8" :step="1" hint="花托下方的一圈绿色萼片" />
    <SliderRow label="萼片大小" v-model="s.sepalsSize" :min="0.1" :max="0.9" :step="0.01" hint="萼片长度" />
    <SliderRow label="侧生花苞" v-model="s.buds" :min="0" :max="2" :step="1" hint="花茎侧面再长出 1~2 个未开放的小花苞" />
  </Section>
</template>

<script setup>
import { computed } from 'vue'
import Section from './ui/Section.vue'
import SliderRow from './ui/SliderRow.vue'
import SelectRow from './ui/SelectRow.vue'
import { state } from '../store/flowerStore.js'

const c = computed(() => state.params.center)
const s = computed(() => state.params.stem)

const centerTypes = [
  { value: 'stamens', label: '雄蕊群 stamens' },
  { value: 'disc', label: '花盘 disc' },
  { value: 'pistil', label: '雌蕊 pistil' },
  { value: 'none', label: '无花心 none' },
]

const stemStyles = [
  { value: 'smooth', label: '光滑 smooth' },
  { value: 'thorny', label: '带刺 thorny' },
  { value: 'hairy', label: '硬毛 hairy' },
]

const leafShapes = [
  { value: 'ovate', label: '卵形 ovate' },
  { value: 'lanceolate', label: '披针形 lanceolate' },
  { value: 'cordate', label: '心形 cordate' },
  { value: 'linear', label: '线形 linear' },
  { value: 'needle', label: '针形 needle' },
]

const leafArrangements = [
  { value: 'alternate', label: '互生 alternate' },
  { value: 'opposite', label: '对生 opposite' },
  { value: 'whorled', label: '轮生 whorled' },
]

const leafTypes = [
  { value: 'simple', label: '单叶 simple' },
  { value: 'pinnate', label: '羽状复叶 pinnate' },
  { value: 'ternate', label: '二回三出复叶 ternate' },
]
</script>