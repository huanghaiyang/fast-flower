<template>
  <div class="control-panel">
    <PresetPanel />
    <MorphologyPanel />
    <FlowerPanel />
    <PetalPanel />
    <CenterStemPanel />
    <MaterialPanel />
    <LightPanel />
    <WindPanel />
    <AnimPanel />
    <QualityPanel />
    <PostPanel />
    <ExportPanel />
    <div class="foot-note">
      花瓣曲面 = 轮廓曲线 + 横向杯状 + 纵向弓弯 + 边缘褶皱 + 扭转 + 反卷,
      法线在最终曲面上重算 · 全部参数由随机种子确定, 可复现。
    </div>
  </div>
</template>

<script setup>
import PresetPanel from './PresetPanel.vue'
import MorphologyPanel from './MorphologyPanel.vue'
import FlowerPanel from './FlowerPanel.vue'
import PetalPanel from './PetalPanel.vue'
import CenterStemPanel from './CenterStemPanel.vue'
import MaterialPanel from './MaterialPanel.vue'
import LightPanel from './LightPanel.vue'
import WindPanel from './WindPanel.vue'
import AnimPanel from './AnimPanel.vue'
import QualityPanel from './QualityPanel.vue'
import PostPanel from './PostPanel.vue'
import ExportPanel from './ExportPanel.vue'
</script>

<style scoped>
.control-panel { padding-bottom: 24px; }
.foot-note { padding: 12px 14px; font-size: 10px; line-height: 1.6; color: var(--text-3); }
</style>