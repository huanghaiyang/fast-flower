<template>
  <!-- data-live: 调光只改灯光对象与着色器 uniform, 不重建几何 -->
  <div data-live="1">
    <Section title="光照 / 手动调光" hint="Lighting">
      <SelectRow label="光照预设" :model-value="l.preset" :options="presetOptions" @update:model-value="applyPreset"
        hint="影棚柔光 = 默认三点布光; 正午硬光 = 顶光短影; 黄昏逆光 = 暖主光打在背面, 花瓣透光; 阴天 = 高天光低主光, 影子极软; 夜拍 = 冷底 + 粉色轮廓; 白底商品 = 产品图打光" />
      <div class="note">
        方位角 0° = 正对镜头, 向右为正; 高度角 0° = 与花同高, 90° = 正上方。
      </div>
    </Section>

    <Section title="主光" hint="Key Light">
      <SliderRow label="方位角" v-model="l.keyAzim" :min="-180" :max="180" :step="1" unit="°"
        hint="主光的水平方向: 决定明暗交界线落在哪一侧" />
      <SliderRow label="高度角" v-model="l.keyElev" :min="-5" :max="89" :step="1" unit="°"
        hint="主光的垂直角度: 越低越像清晨/黄昏的侧射, 越高越像正午顶光 (花瓣会显得平)" />
      <SliderRow label="强度" v-model="l.keyIntensity" :min="0" :max="6" :step="0.01"
        hint="主光强度; 调到 0 就只剩补光与天光, 用来检查环境色是否干净" />
      <ColorRow label="颜色" v-model="l.keyColor" hint="色温用颜色表达: 偏黄 = 黄昏/白炽, 偏蓝 = 正午阴影/月夜" />
    </Section>

    <Section title="补光" hint="Fill Light">
      <SliderRow label="方位角" v-model="l.fillAzim" :min="-180" :max="180" :step="1" unit="°"
        hint="补光通常放在主光的反侧, 用来抬起暗部细节" />
      <SliderRow label="高度角" v-model="l.fillElev" :min="-5" :max="89" :step="1" unit="°"
        hint="补光的高度; 低角度更像地面反射光" />
      <SliderRow label="强度" v-model="l.fillIntensity" :min="0" :max="3" :step="0.01"
        hint="补光过强会让整朵花失去体积感 (两边一样亮), 一般 0.6~1.4" />
      <ColorRow label="颜色" v-model="l.fillColor" hint="暗部里出现的颜色, 常见偏冷蓝" />
    </Section>

    <Section title="轮廓光" hint="Rim Light">
      <SliderRow label="方位角" v-model="l.rimAzim" :min="-180" :max="180" :step="1" unit="°"
        hint="轮廓光一般放在花的背后偏一侧, 擦过边缘" />
      <SliderRow label="高度角" v-model="l.rimElev" :min="-5" :max="89" :step="1" unit="°"
        hint="角度越低, 越能勾出花瓣下方的边缘" />
      <SliderRow label="强度" v-model="l.rimIntensity" :min="0" :max="4" :step="0.01"
        hint="轮廓光负责把花从背景里分离出来; 配合半透明与绒感会勾出一圈毛边" />
      <ColorRow label="颜色" v-model="l.rimColor" hint="粉色/暖橙的轮廓光最有花的空气感" />
    </Section>

    <Section title="天光 / 环境" hint="Hemisphere">
      <SliderRow label="强度" v-model="l.hemiIntensity" :min="0" :max="2" :step="0.01"
        hint="无方向的半球光, 决定暗部到底有多黑; 调到 0 会得到硬朗的棚拍感" />
      <ColorRow label="天空色" v-model="l.skyColor" hint="朝上那一半的光色, 也是高光与反射的底色" />
      <ColorRow label="地面色" v-model="l.groundColor" hint="朝下那一半的光色 (地面反射), 通常取暖一点点" />
    </Section>

    <Section title="自阴影" hint="Self Shadow">
      <SliderRow label="半影柔和度" v-model="l.shadowSoft" :min="0.2" :max="2.6" :step="0.01"
        hint="花瓣互相遮挡的阴影边缘宽度。小 = 硬边硬影 (强光), 大 = 柔化的大片半影 (阴天/柔光箱)。改主光方向会自动重烘深度图" />
    </Section>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import Section from './ui/Section.vue'
import SliderRow from './ui/SliderRow.vue'
import ColorRow from './ui/ColorRow.vue'
import SelectRow from './ui/SelectRow.vue'
import { state } from '../store/flowerStore.js'

const l = computed(() => state.params.light)

const presetOptions = [
  { value: 'studio', label: '影棚柔光 studio' },
  { value: 'noon', label: '正午硬光 noon' },
  { value: 'dusk', label: '黄昏逆光 dusk' },
  { value: 'overcast', label: '阴天 overcast' },
  { value: 'night', label: '夜拍轮廓 night' },
  { value: 'product', label: '白底商品 product' },
]

// 每个预设只描述"灯在哪、多亮、什么颜色", 不含几何参数
const PRESETS = {
  studio: {
    keyAzim: 38, keyElev: 46, keyIntensity: 2.35, keyColor: '#fff5e8',
    fillAzim: -118, fillElev: 27, fillIntensity: 1.0, fillColor: '#cfe2ff',
    rimAzim: 196, rimElev: 34, rimIntensity: 1.15, rimColor: '#ffd9e8',
    hemiIntensity: 0.55, skyColor: '#ffffff', groundColor: '#cbb8a4',
    shadowSoft: 1.0,
  },
  noon: {
    keyAzim: 12, keyElev: 74, keyIntensity: 3.4, keyColor: '#fffaf0',
    fillAzim: -142, fillElev: 22, fillIntensity: 0.45, fillColor: '#dbe7ff',
    rimAzim: 188, rimElev: 30, rimIntensity: 0.5, rimColor: '#fff2e0',
    hemiIntensity: 0.42, skyColor: '#eaf2ff', groundColor: '#cfc0a6',
    shadowSoft: 0.45,
  },
  dusk: {
    keyAzim: 156, keyElev: 15, keyIntensity: 2.4, keyColor: '#ffb066',
    fillAzim: 18, fillElev: 20, fillIntensity: 0.55, fillColor: '#6f86c8',
    rimAzim: 6, rimElev: 24, rimIntensity: 1.3, rimColor: '#ff8a4c',
    hemiIntensity: 0.28, skyColor: '#b7c6ff', groundColor: '#6a4a34',
    shadowSoft: 1.6,
  },
  overcast: {
    keyAzim: 62, keyElev: 62, keyIntensity: 1.5, keyColor: '#eef2f8',
    fillAzim: -64, fillElev: 40, fillIntensity: 1.15, fillColor: '#dfe7f5',
    rimAzim: 200, rimElev: 50, rimIntensity: 0.5, rimColor: '#eef4ff',
    hemiIntensity: 1.15, skyColor: '#ffffff', groundColor: '#b9b2a6',
    shadowSoft: 2.2,
  },
  night: {
    keyAzim: 204, keyElev: 30, keyIntensity: 1.55, keyColor: '#9db4e8',
    fillAzim: 22, fillElev: 16, fillIntensity: 0.42, fillColor: '#3a476f',
    rimAzim: 0, rimElev: 20, rimIntensity: 1.6, rimColor: '#ff7fa3',
    hemiIntensity: 0.24, skyColor: '#2b3757', groundColor: '#161b24',
    shadowSoft: 1.1,
  },
  product: {
    keyAzim: 8, keyElev: 52, keyIntensity: 3.0, keyColor: '#ffffff',
    fillAzim: -172, fillElev: 34, fillIntensity: 1.6, fillColor: '#f2f6ff',
    rimAzim: 180, rimElev: 40, rimIntensity: 0.6, rimColor: '#ffffff',
    hemiIntensity: 0.8, skyColor: '#ffffff', groundColor: '#e8e8ea',
    shadowSoft: 1.9,
  },
}

// 预设 → 背景主题 (quality.background)。只在选预设时联动一次, 之后背景仍可单独改。
const BG_OF = {
  studio: 'studio', noon: 'studio', dusk: 'dawn',
  overcast: 'studio', night: 'night', product: 'studio',
}

function applyPreset(id) {
  const p = PRESETS[id]
  if (!p) return
  Object.assign(l.value, p, { preset: id })
  // 光照预设同时给一个匹配的背景主题: 冷光配白棚会立刻破功
  const bg = BG_OF[id]
  if (bg) state.params.quality.background = bg
}
</script>

<style scoped>
.note {
  padding: 4px 14px 10px;
  font-size: 10px;
  line-height: 1.6;
  color: var(--text-3);
}
</style>
