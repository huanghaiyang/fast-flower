<template>
  <Section title="花瓣曲面" hint="Petal Surface" badge="精细建模">
    <div class="curve-presets">
      <button v-for="c in curvePresets" :key="c.id" class="curve-btn" :title="c.hint" @click="useCurve(c)">{{ c.name }}</button>
    </div>
    <SliderRow label="花瓣长度" v-model="p.length" :min="0.25" :max="1.6" :step="0.01" hint="瓣根到瓣尖的长度 (世界单位, 1 ≈ 10cm)" />
    <SliderRow label="花瓣宽度" v-model="p.width" :min="0.1" :max="1.3" :step="0.01" hint="最大宽度; 与长度共同决定长宽比" />
    <SliderRow label="基部宽度" v-model="p.baseWidth" :min="0.02" :max="0.6" :step="0.01" hint="瓣根半宽 / 最大半宽; 越大瓣根越粗 (郁金香/向日葵)" />
    <SliderRow label="最宽处位置" v-model="p.widestAt" :min="0.2" :max="0.7" :step="0.01" hint="0 = 靠近瓣根, 1 = 靠近瓣尖" />
    <SliderRow label="瓣爪收窄" v-model="p.claw" :min="0" :max="1" :step="0.01" hint="瓣根前段保持窄柄再展成瓣身; 0 = 一离瓣根就张开 (像插了张圆片), 1 = 明显瓣爪" />
    <SelectRow label="尖端形状" v-model="p.tipShape" :options="tipOptions" hint="圆钝 / 尖头 / 缺口 (樱花) / 匙形 (菊花舌瓣)" />
    <SliderRow label="尖端宽度" v-model="p.tipWidth" :min="0" :max="0.6" :step="0.01" hint="瓣尖半宽比; 尖瓣接近 0, 樱花式裂片需要 0.3 以上" />
    <SliderRow label="尖端缺口" v-model="p.notch" :min="0" :max="0.5" :step="0.01" hint="只对缺口形有效: 中间被拉回的深度 (相对长度)" />
    <SliderRow label="尖端下垂" v-model="p.droop" :min="0" :max="0.3" :step="0.005" hint="瓣尖向下弯曲的量" />
  </Section>

  <Section title="截面与形变" hint="Curvature">
    <SliderRow label="杯状内凹" v-model="p.cup" :min="0" :max="1" :step="0.01" hint="横向截面边缘上翘的程度; 0 = 平板, 0.8 = 郁金香式深杯" />
    <SliderRow label="纵向弓弯" v-model="p.arch" :min="-0.35" :max="0.5" :step="0.01" hint="花瓣沿长度的中段上拱 (负值 = 下凹)" />
    <SliderRow label="边缘反卷" v-model="p.reflex" :min="-0.2" :max="0.8" :step="0.01" hint="边缘向外翻的量; 玫瑰外瓣 / 百合强反卷" />
    <SliderRow label="沿长扭转" v-model="p.twist" :min="0" :max="0.9" :step="0.01" hint="绕花瓣长轴旋转的角度 (弧度), 让瓣面产生螺旋受光" />
    <SliderRow label="中段鼓胀" v-model="p.plump" :min="0" :max="0.4" :step="0.01" hint="瓣面中部的体积感 (厚度方向), 让薄片看起来有肉" />
    <SliderRow label="中肋脊" v-model="p.keel" :min="0" :max="0.5" :step="0.01" hint="中央主脉压出的凹槽/脊, 是叶片与花瓣的骨架感来源" />
    <SliderRow label="左右不对称" v-model="p.asym" :min="0" :max="0.25" :step="0.005" hint="两侧宽度与侧弯的差异; 真实花瓣几乎都不对称" />
  </Section>

  <Section title="厚度与微观" hint="Shell / Micro">
    <SliderRow label="花瓣厚度" v-model="p.thickness" :min="0" :max="0.03" :step="0.0005" hint="双层壳体厚度 (世界单位, 1 ≈ 10cm)。0.0085 ≈ 0.85mm; 0 = 单层薄片" />
    <SliderRow label="边缘厚度" v-model="p.edgeThickness" :min="0.02" :max="0.95" :step="0.01" hint="边缘保留的厚度比例: 0 = 刀口 (两壳在边缘收成一条线), 0.45 = 圆角厚边 —— 逆光时轮廓上那条亮带就是它" />
    <SliderRow label="微观起伏" v-model="p.micro" :min="0" :max="2" :step="0.05" hint="高频微小位移, 用来打碎完美的数学高光; 太大花瓣会变毛糙" />
  </Section>

  <Section title="边缘褶皱" hint="Ruffle">
    <SliderRow label="褶皱幅度" v-model="p.ruffle" :min="0" :max="0.35" :step="0.005" hint="边缘波浪的高度; 牡丹/康乃馨可以调大" />
    <SliderRow label="褶皱频率" v-model="p.ruffleFreq" :min="0.5" :max="6" :step="0.1" hint="沿长度方向的波数" />
    <SliderRow label="逐瓣随机" v-model="p.ruffleVar" :min="0" :max="1" :step="0.01" hint="每片花瓣的褶皱相位与幅度随机量, 避免整朵花同频" />
    <SliderRow label="褶皱纵深" v-model="p.edgeWaveZ" :min="0" :max="1" :step="0.01" hint="褶皱同时推动长度方向的比例; 越大边缘越像真实的荷叶边" />
    <SliderRow label="脉纹条数" v-model="p.veinCount" :min="2" :max="18" :step="1" hint="着色器程序化脉纹的主脉条数 (不增加几何)" />
  </Section>

  <Section title="瓣缘齿裂" hint="Fringe / Serration">
    <SliderRow label="流苏深度" v-model="p.fringe" :min="0" :max="1" :step="0.01" hint="瓣尖边缘剪成三角齿的深度 —— 康乃馨、剪秋罗的流苏瓣缘就靠它; 0 = 光边" />
    <SliderRow label="流苏齿数" v-model="p.fringeFreq" :min="4" :max="48" :step="1" hint="沿瓣宽的齿数; 24 左右接近石竹类的细密流苏" />
    <SliderRow label="边缘锯齿" v-model="p.serration" :min="0" :max="1" :step="0.01" hint="沿瓣长的波浪边缘 (整片轮廓收放)" />
    <SliderRow label="锯齿齿数" v-model="p.serrationFreq" :min="3" :max="30" :step="1" hint="沿瓣长的齿数" />
  </Section>

  <!-- data-live: 接触解算每帧都在跑, 调参只改解算器, 不重建几何 -->
  <div data-live="1">
    <Section title="瓣间互穿 / 形变解算" hint="Petal Contact">
      <ToggleRow label="禁止穿模" v-model="c.enabled"
        hint="每帧在中面上解出每片花瓣的位移场, 把钻到邻瓣里的部分顶回去; 瓣基钉死不动, 所以不会把花瓣从花托里推出来" />
      <SliderRow label="让位强度" v-model="c.strength" :min="0" :max="1.5" :step="0.01"
        hint="1 = 完全让开 (硬瓣, 玫瑰/牡丹); 0.6~0.8 = 允许轻微贴压 (薄软瓣, 樱花/虞美人); 0 = 关闭效果但保留解算开销" />
      <SliderRow label="最大位移" v-model="c.maxPush" :min="0.004" :max="0.08" :step="0.001"
        hint="单个采样点的位移上限 (1 ≈ 10cm)。太大时解算会互相顶着抖, 太小则密叠的花心顶不开" />
      <SliderRow label="形变平滑" v-model="c.smooth" :min="0" :max="4" :step="1"
        hint="位移场做几轮拉普拉斯平滑。0 = 点状顶开 (瓣面鼓小包), 2~3 = 整片顺势弯过去" />
      <SliderRow label="收敛速度" v-model="c.rate" :min="3" :max="40" :step="1" unit="/s"
        hint="位移场跟随姿态变化的快慢: 小 = 软肉感 (慢半拍), 大 = 硬挺 (立刻弹开)" />
    </Section>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import Section from './ui/Section.vue'
import SliderRow from './ui/SliderRow.vue'
import SelectRow from './ui/SelectRow.vue'
import ToggleRow from './ui/ToggleRow.vue'
import { state, requestRebuild } from '../store/flowerStore.js'

const p = computed(() => state.params.petal)
const c = computed(() => {
  // 旧存档没有 collision 段: 兜底建出来, 否则面板读 undefined.enabled 会白屏
  if (!state.params.petal.collision) state.params.petal.collision = { enabled: true, strength: 1, maxPush: 0.032, smooth: 2, rate: 16 }
  return state.params.petal.collision
})

const tipOptions = [
  { value: 'round', label: '圆钝 round' },
  { value: 'point', label: '尖头 point' },
  { value: 'notch', label: '缺口 notch' },
  { value: 'spatula', label: '匙形 spatula' },
]

const curvePresets = [
  { id: 'flat', name: '平展', hint: '接近平面, 适合樱花/向日葵舌瓣', v: { cup: 0.08, arch: 0.05, droop: 0.02, reflex: 0.03, twist: 0.04, ruffle: 0.02, plump: 0.05, keel: 0.08 } },
  { id: 'cup', name: '杯状', hint: '深杯, 适合郁金香/花苞', v: { cup: 0.7, arch: 0.02, droop: 0.01, reflex: 0.05, twist: 0.04, ruffle: 0.02, plump: 0.2, keel: 0.06 } },
  { id: 'wave', name: '波浪', hint: '牡丹/康乃馨式荷叶边', v: { cup: 0.22, arch: 0.16, droop: 0.06, reflex: 0.18, twist: 0.14, ruffle: 0.18, ruffleFreq: 3.8, plump: 0.12, keel: 0.1 } },
  { id: 'reflex', name: '强反卷', hint: '百合/大丽花外翻', v: { cup: 0.3, arch: 0.06, droop: 0.04, reflex: 0.58, twist: 0.2, ruffle: 0.05, plump: 0.1, keel: 0.24 } },
  { id: 'point', name: '尖瓣', hint: '荷花/菊花式尖头', v: { cup: 0.28, arch: 0.12, droop: 0.04, reflex: 0.12, twist: 0.12, ruffle: 0.03, plump: 0.1, keel: 0.26, tipShape: 'point', tipWidth: 0.06, widestAt: 0.4 } },
]

function useCurve(c) {
  Object.assign(p.value, c.v)
  requestRebuild('none', 40)
}
</script>

<style scoped>
.curve-presets { display: grid; grid-template-columns: repeat(5, 1fr); gap: 4px; margin-bottom: 10px; }
.curve-btn { padding: 5px 2px; font-size: 10.5px; background: var(--bg-3); color: var(--text-2); border: 1px solid var(--line); border-radius: 6px; cursor: pointer; white-space: nowrap; }
.curve-btn:hover { color: var(--text-1); border-color: var(--accent); }
</style>