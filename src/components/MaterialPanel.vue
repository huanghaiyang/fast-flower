<template>
  <Section title="花瓣配色" hint="Petal Material">
    <ColorRow label="瓣基颜色" v-model="m.baseColor" hint="花瓣基部的深色, 与花喉一起压出纵深" />
    <ColorRow label="瓣身颜色" v-model="m.midColor" hint="中段过渡色, 三段渐变的中间一层" />
    <ColorRow label="瓣尖颜色" v-model="m.tipColor" hint="花瓣尖端颜色" />
    <SelectRow label="渐变模式" v-model="m.gradMode" :options="gradModes" hint="三段渐变 = 瓣基→瓣身→瓣尖; 纯色 = 只用瓣基颜色" />
    <SliderRow label="渐变位置" v-model="m.gradPos" :min="0.2" :max="0.85" :step="0.01" hint="中段色出现在花瓣长度的哪个位置" />
    <ColorRow label="花喉颜色" v-model="m.throatColor" hint="花瓣根部的暗色, 让花心更幽深" />
    <SliderRow label="脉纹强度" v-model="m.veinStrength" :min="0" :max="0.8" :step="0.01" hint="程序化脉纹的压暗程度" />
    <SliderRow label="透光强度" v-model="m.translucency" :min="0" :max="1.2" :step="0.01" hint="逆光时花瓣的通透感 (次表面散射的简化)" />
    <SliderRow label="绒感" v-model="m.sheen" :min="0" :max="1.2" :step="0.01" hint="边缘绒光与高光强度; 山茶/牡丹可以调高" />
    <SliderRow label="粗糙度" v-model="m.roughness" :min="0.15" :max="0.9" :step="0.01" hint="越低高光越尖 (蜡质), 越高越哑光 (绒面)" />
    <SliderRow label="自发光" v-model="m.emissive" :min="0" :max="2" :step="0.01"
      hint="独立于光照的一路光源: 不吃阴影、不吃遮蔽, 暗场里也能自己亮。配合「泛光」才会溢出成光晕" />
    <ColorRow label="自发光颜色" v-model="m.emissiveColor" hint="自发光与花心发光的颜色, 荧光效果可以取高饱和的粉/青/紫" />
    <SelectRow label="自发光位置" v-model="m.emissiveMode" :options="emissiveModes"
      hint="整瓣 = 均匀发光; 瓣尖 = 只有尖端亮 (灯丝); 瓣基 = 花心向内发光" />
    <SliderRow label="花心自发光" v-model="m.centerGlow" :min="0" :max="1.5" :step="0.01"
      hint="花药/花盘/花柱头单独发光; 泛光打开时就是花心那一团光" />
    <SliderRow label="表面细节" v-model="m.detail" :min="0" :max="2.5" :step="0.05"
      hint="表皮细胞 + 纵向纤维的微观起伏强度; 它把镜面高光打碎 —— 调到 0 就退回塑料一样的数学曲面" />
    <SliderRow label="花瓣不透明度" v-model="m.opacity" :min="0.25" :max="1" :step="0.01"
      hint="1 = 关闭 alpha 混合 (完全不透明); 越低越能透出后面的层与花心。花瓣按层分 mesh 绘制, 由内向外叠色, 所以不会出现乱序混色的糊块" />
  </Section>

  <div data-live="1">
    <Section title="次表面散射" hint="Subsurface Scattering">
      <SliderRow label="散射强度" v-model="m.scatter" :min="0" :max="2" :step="0.01"
        hint="光进入花瓣组织里散射一段再出来: 逆光时整片含光发亮、背光面不死黑。0 = 退回纯表面着色 (塑料片)" />
      <SliderRow label="前向聚集度" v-model="m.scatterPower" :min="0.6" :max="6" :step="0.05"
        hint="越大越只在'视线朝光源背面'时透亮, 越小越是整体泛光" />
      <SliderRow label="有效厚度" v-model="m.scatterDepth" :min="0" :max="1.4" :step="0.01"
        hint="越大光透得越远、颜色越糊; 真实花瓣约 0.2~0.4mm, 太大会像果冻" />
      <ColorRow label="散射色" v-model="m.scatterColor"
        hint="光在组织内被吸收后剩下的颜色, 通常比瓣色更红/更饱和 (白瓣会透出粉)" />
    </Section>
  </div>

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
import SelectRow from './ui/SelectRow.vue'
import { state } from '../store/flowerStore.js'
const m = computed(() => state.params.material)

const gradModes = [
  { value: 'length', label: '三段渐变 length' },
  { value: 'solid', label: '纯色 solid' },
]

const emissiveModes = [
  { value: 'all', label: '整瓣均匀' },
  { value: 'tip', label: '瓣尖为主' },
  { value: 'base', label: '瓣基为主' },
]
</script>