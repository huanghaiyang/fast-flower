<template>
  <!-- data-live: 生长只改 object 变换, 不重建几何 -->
  <div data-live="1">
  <Section title="生长过程" hint="Growth">
    <ToggleRow label="启用生长" v-model="g.enabled"
      hint="整株从 34% 长到 100%, 花苞同时张开。关掉就是完全长成的样子" />
    <SliderRow label="生长进度" v-model.number="g.progress" :min="0" :max="100" :step="1" unit="%"
      hint="0% = 刚破土的花苞, 100% = 完全开放。拖动实时生效, 不重建几何" />
    <ToggleRow label="自动播放" v-model="g.play"
      hint="从花苞开始长, 长到顶后停留一会儿再从头来" />
    <SliderRow label="生长时长" v-model.number="g.duration" :min="1" :max="30" :step="0.5" unit="s"
      hint="从花苞长到完全开放用的秒数" />
    <SliderRow label="停留时间" v-model.number="g.hold" :min="0" :max="10" :step="0.5" unit="s"
      hint="长满之后停多久再重播" />
  </Section>
  </div>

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

  <Section title="凋谢 / 逐片掉瓣" hint="Shedding">
    <ToggleRow label="逐片掉瓣" v-model="sh.enabled"
      hint="从最外层开始, 一片一片离开花托; 每片掉落的瞬间与原来位置完全重合" />
    <SliderRow label="起始延迟" v-model.number="sh.delay" :min="0" :max="6" :step="0.1" unit="s"
      hint="开始凋谢前先开多久" />
    <SliderRow label="每片间隔" v-model.number="sh.gap" :min="0.04" :max="1.2" :step="0.02" unit="s"
      hint="两片之间的间隔。0.18s 是『一片一片看得清』; 0.04s 接近整朵一起谢" />
    <SliderRow label="飘落时长" v-model.number="sh.life" :min="2" :max="20" :step="0.5" unit="s"
      hint="离开花头后在空中飘多久才落地缩小" />
    <ToggleRow label="保留花托" v-model="sh.keepHead"
      hint="关掉 = 花瓣掉光后连花托/花心一起消失, 画面只剩花茎和叶" />
    <div class="anim-note">
      脱落顺序按"离花轴的距离"从外到内排, 顶点属性里带一个瓣号, 由 uniform 控制丢弃;
      所以掉瓣是逐片整片剥离, 不是把网格重建成一堆小 mesh。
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
const g = computed(() => state.params.anim.growth)
// 旧存档里没有 shed 段: 兜底建一份, 否则 v-model 绑到 undefined 会报错
const sh = computed(() => {
  const an = state.params.anim
  if (!an.shed) an.shed = { enabled: false, delay: 0.8, gap: 0.18, life: 9, keepHead: false }
  return an.shed
})
</script>

<style scoped>
.anim-sep { height: 1px; margin: 8px 0; background: var(--line, rgba(255, 255, 255, 0.08)); }
.anim-note { padding: 2px 0 8px; font-size: 10px; line-height: 1.6; color: var(--text-3); }
</style>