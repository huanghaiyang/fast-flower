<template>
  <Section title="环境风 / 物性" hint="Wind & Physics">
    <SliderRow label="风力" v-model.number="w.strength" :min="0" :max="2" :step="0.05"
      hint="0 = 完全静止。全部在顶点着色器里算, 不占 CPU, 不影响生成速度" />
    <SliderRow label="风向" v-model.number="w.dirDeg" :min="0" :max="360" :step="1" unit="°"
      hint="绕 Y 轴的方向角; 花会朝风向弯" />
    <SliderRow label="阵风起伏" v-model.number="w.gust" :min="0" :max="1.5" :step="0.05"
      hint="0 = 恒定风; 越大越忽强忽弱。用两个不可通约的频率叠加, 不会像节拍器" />
    <SliderRow label="软体弯曲" v-model.number="w.soft" :min="0" :max="2" :step="0.05"
      hint="整株绕根部弯, 弯曲量随高度二次增长 (像被压弯的芦苇); 侧弯还会补偿高度损失" />
    <SliderRow label="果冻回弹" v-model.number="w.jelly" :min="0" :max="1.5" :step="0.05"
      hint="花头做保体积挤压回弹 (Y 缩 XZ 胀), 弹性体才有的余震" />
    <SliderRow label="布料飘动" v-model.number="w.cloth" :min="0" :max="2" :step="0.05"
      hint="花瓣自由端沿风向飘 + 离面鼓动; 振幅随瓣尖与瓣缘增长, 相位逐瓣错开" />
    <div class="solver-title">求解器</div>
    <SliderRow label="刚度" v-model.number="w.stiffness" :min="0.2" :max="3" :step="0.05"
      hint="茎干固有频率 ∝ √刚度: 越大回得越快、越像硬枝" />
    <SliderRow label="阻尼比" v-model.number="w.damping" :min="0.05" :max="1.2" :step="0.05"
      hint="0.1 = 大幅过冲、来回余震; 1.0 = 几乎不过冲。这是“像干花还是像活花”的分界线" />
    <SliderRow label="惯性耦合" v-model.number="w.inertia" :min="0" :max="2" :step="0.05"
      hint="茎干加速度传给花头果冻的比例; 0 = 花头自己不动, 只有整株在摆" />
    <div class="wind-note">
      四个量可叠加: 软体管整株走向, 布料管单瓣细节, 果冻管花头弹性。
      位移不是 sin(时间) 算出来的, 而是 弹簧-阻尼-质量 积分出来的 ——
      所以风一变花是"被推着走", 风一停它会过冲再衰减停住。
    </div>
  </Section>
</template>

<script setup>
import { computed } from 'vue'
import Section from './ui/Section.vue'
import SliderRow from './ui/SliderRow.vue'
import { state } from '../store/flowerStore.js'

const w = computed(() => state.params.wind)
</script>

<style scoped>
.wind-note { padding: 2px 0 8px; font-size: 10px; line-height: 1.6; color: var(--text-3); }
.solver-title {
  margin: 8px 0 4px; padding-top: 8px; border-top: 1px solid var(--line, rgba(255,255,255,0.08));
  font-size: 10.5px; letter-spacing: 0.08em; color: var(--text-2, #9aa4b2);
}
</style>