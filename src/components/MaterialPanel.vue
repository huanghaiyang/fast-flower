<template>
  <Section title="花瓣配色" hint="Petal Material">
    <ColorRow label="瓣身颜色" v-model="m.baseColor" hint="花瓣中段到基部的主色" />
    <ColorRow label="瓣尖颜色" v-model="m.tipColor" hint="花瓣尖端颜色; 与瓣身形成渐变" />
    <ColorRow label="花喉颜色" v-model="m.throatColor" hint="花瓣根部的暗色, 让花心更幽深" />
    <SliderRow label="脉纹强度" v-model="m.veinStrength" :min="0" :max="0.8" :step="0.01" hint="程序化脉纹的压暗程度" />
    <SliderRow label="透光强度" v-model="m.translucency" :min="0" :max="1.2" :step="0.01" hint="逆光时花瓣的通透感 (次表面散射的简化)" />
    <SliderRow label="绒感" v-model="m.sheen" :min="0" :max="1.2" :step="0.01" hint="边缘绒光与高光强度; 山茶/牡丹可以调高" />
    <SliderRow label="粗糙度" v-model="m.roughness" :min="0.15" :max="0.9" :step="0.01" hint="越低高光越尖 (蜡质), 越高越哑光 (绒面)" />
    <SliderRow label="自发光" v-model="m.emissive" :min="0" :max="0.35" :step="0.005" hint="花色的自发光补偿, 逆光场景可微调" />
  </Section>

  <Section title="花心 / 茎叶配色" hint="Other Colors">
    <ColorRow label="花心颜色" v-model="m.centerColor" hint="花药 / 花盘 / 柱头的颜色" />
    <ColorRow label="花茎颜色" v-model="m.stemColor" hint="花茎与花梗的基础色" />
    <ColorRow label="叶片颜色" v-model="m.leafColor" hint="叶片基部与萼片颜色" />
    <ColorRow label="叶尖颜色" v-model="m.leafTipColor" hint="叶尖与叶缘的亮色" />
  </Section>
</template>

<script setup>
import { computed } from 'vue'
import Section from './ui/Section.vue'
import SliderRow from './ui/SliderRow.vue'
import ColorRow from './ui/ColorRow.vue'
import { state } from '../store/flowerStore.js'
const m = computed(() => state.params.material)
</script>