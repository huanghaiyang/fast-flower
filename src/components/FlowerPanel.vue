<template>
  <Section title="朵型结构" hint="Flower">
    <SliderRow label="开放度" v-model="f.open" :min="0" :max="1" :step="0.01"
      hint="0 = 花苞 (花瓣近乎竖直包裹), 1 = 完全盛开 (外层花瓣向外摊开)" />
    <SliderRow label="整体尺寸" v-model="f.size" :min="0.4" :max="2" :step="0.02" hint="整朵花头 (不含花茎) 的缩放" />
    <SliderRow label="花瓣层数" v-model="f.layers" :min="1" :max="10" :step="1" hint="重瓣花的核心参数; 层数越多越饱满, 构建时间线性增加" />
    <SliderRow label="内层花瓣数" v-model="f.petalsPerLayer" :min="3" :max="22" :step="1" hint="最内层每层的花瓣数, 外层会按层增量自动增加" />
    <SliderRow label="外层增量" v-model="f.layerGrowth" :min="0" :max="0.4" :step="0.01" hint="每向外一层花瓣数增加的比例 (0.12 = 每层多 12%)" />
    <SliderRow label="花托半径" v-model="f.headRadius" :min="0.04" :max="0.45" :step="0.005" hint="花瓣根部的分布半径; 向日葵这类大花盘需要较大值" />
    <SliderRow label="花托高度" v-model="f.headHeight" :min="0.03" :max="0.4" :step="0.005" hint="花瓣层从花托底部到顶部的分布高度" />
    <SliderRow label="内层张角" v-model="f.pitchInner" :min="0" :max="60" :step="1" unit="°" hint="内层花瓣相对竖直方向的倾角" />
    <SliderRow label="外层张角" v-model="f.pitchOuter" :min="20" :max="110" :step="1" unit="°" hint="外层花瓣的最终张角; 与开放度相乘" />
    <SliderRow label="内层缩放" v-model="f.scaleInner" :min="0.25" :max="1.1" :step="0.01" hint="最内层花瓣的大小" />
    <SliderRow label="外层缩放" v-model="f.scaleOuter" :min="0.6" :max="1.3" :step="0.01" hint="最外层花瓣的大小" />
    <SliderRow label="内瓣起始半径" v-model="f.rimStart" :min="0.1" :max="0.98" :step="0.01"
      hint="最内层花瓣离花心多远 (相对花托半径); 玫瑰要包住花心 ≈0.4, 向日葵要长在花盘外面 ≈0.9" />
    <SliderRow label="花头前倾" v-model="f.tilt" :min="-45" :max="45" :step="1" unit="°"
      hint="整个花头向前倾倒的角度; 向日葵、郁金香朝侧前方更有生气" />
  </Section>

  <Section title="逐瓣随机" hint="Variation">
    <SliderRow label="尺寸随机" v-model="f.sizeVar" :min="0" :max="0.2" :step="0.005" hint="每片花瓣尺寸的随机浮动; 0 = 完全一致" />
    <SliderRow label="张角抖动" v-model="f.pitchJitter" :min="0" :max="14" :step="0.5" unit="°" hint="每片花瓣张角的随机抖动" />
    <SliderRow label="滚转抖动" v-model="f.rollJitter" :min="0" :max="0.5" :step="0.01" hint="绕花瓣自身长轴的滚转随机量 (弧度)" />
    <SliderRow label="方位抖动" v-model="f.yawJitter" :min="0" :max="0.3" :step="0.005" hint="花瓣绕花心旋转的随机偏移 (弧度)" />
    <ToggleRow label="黄金角错位" v-model="f.goldenAngle" hint="层与层之间按 137.5° 错开, 避免所有花瓣排成一条缝" />
    <SliderRow label="固定每层花瓣数" v-model="f.symmetry" :min="0" :max="24" :step="1"
      hint="0 = 不限制; >0 时每层强制使用该花瓣数 (用于百合/郁金香这类定数花)" />
  </Section>
</template>

<script setup>
import { computed } from 'vue'
import Section from './ui/Section.vue'
import SliderRow from './ui/SliderRow.vue'
import ToggleRow from './ui/ToggleRow.vue'
import { state } from '../store/flowerStore.js'
const f = computed(() => state.params.flower)
</script>