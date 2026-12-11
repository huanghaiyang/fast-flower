<template>
  <Section title="动画 / 开合落瓣" hint="Animation">
    <ToggleRow label="开合循环" v-model="a.openPlay"
      hint="花瓣绕着各自的铰链反复收拢-张开。收拢时内瓣几乎不动, 外瓣摆幅最大, 不会整朵一起抽搐" />
    <SliderRow label="收拢幅度" v-model.number="a.openAmount" :min="0" :max="45" :step="1" unit="°"
      hint="花瓣从自然姿态向上收的最大角度。30° 以上接近花苞闭合" />
    <SliderRow label="呼吸周期" v-model.number="a.openPeriod" :min="2" :max="20" :step="0.5" unit="s"
      hint="一个来回的秒数; 越慢越像植物呼吸" />
    <SliderRow label="手动开合" v-model.number="a.openManual" :min="0" :max="100" :step="1" unit="%"
      hint="关掉循环时用这个手搓开合程度, 100% = 收满『收拢幅度』那个角" />
    <div class="anim-sep"></div>
    <ToggleRow label="落瓣" v-model="a.fall"
      hint="从花头不断甩出单片花瓣: 重力 + 强空气阻力 + 左右飘摆 + 三轴翻滚, 落到地面后缩小消失" />
    <SliderRow label="落瓣频率" v-model.number="a.fallRate" :min="0" :max="16" :step="0.5" unit="片/秒"
      hint="每秒掉几片。超过 8 片/秒开始像暴雨, 不像花瓣" />
    <SliderRow label="落瓣受风" v-model.number="a.fallWind" :min="0" :max="2" :step="0.05"
      hint="0 = 垂直落下; 跟随『环境风』的风向与风力横向飘走" />
    <SliderRow label="落瓣寿命" v-model.number="a.fallLife" :min="2" :max="16" :step="0.5" unit="s"
      hint="单片从离体到消失的时间, 末尾 25% 缩小淡出" />
    <div class="anim-note">
      开合是顶点着色器里的刚体铰链旋转 (每片按层给权重), 零 CPU 开销;
      落瓣是一条 InstancedMesh, 物理在 CPU 上逐片积分。
    </div>
  </Section>
</template>

<script setup>
import { computed } from 'vue'
import Section from './ui/Section.vue'
import SliderRow from './ui/SliderRow.vue'
import ToggleRow from './ui/ToggleRow.vue'
import { state } from '../store/flowerStore.js'

const a = computed(() => state.params.anim)
</script>

<style scoped>
.anim-sep { height: 1px; margin: 8px 0; background: var(--line, rgba(255, 255, 255, 0.08)); }
.anim-note { padding: 2px 0 8px; font-size: 10px; line-height: 1.6; color: var(--text-3); }
</style>