<template>
  <div class="preset-block">
    <div class="preset-head">
      <span>花型预设</span>
      <button class="mini" title="随机形变 + 随机配色" @click="randomFlower">🎲 随机花</button>
    </div>
    <div class="preset-grid">
      <button
        v-for="p in presets"
        :key="p.id"
        class="preset-card"
        :class="{ active: state.presetId === p.id }"
        :title="p.desc"
        @click="applyPreset(p.id)"
      >
        <span class="emoji">{{ p.emoji }}</span>
        <span class="pname">{{ p.name }}</span>
        <span class="pdesc">{{ p.desc }}</span>
      </button>
    </div>
    <div v-if="state.presetId === 'custom'" class="custom-note">
      当前是随机形变结果 · <button class="link" @click="resetPreset">回到预设</button>
    </div>
  </div>
</template>

<script setup>
import { state, applyPreset, randomFlower, resetPreset } from '../store/flowerStore.js'
import { PRESETS } from '../core/presets.js'
const presets = PRESETS
</script>

<style scoped>
.preset-block { padding: 10px 12px 12px; border-bottom: 1px solid var(--line); }
.preset-head { display: flex; justify-content: space-between; align-items: center; font-size: 11.5px; color: var(--text-2); margin-bottom: 8px; letter-spacing: 0.04em; }
.preset-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; }
.preset-card {
  display: grid; grid-template-columns: 22px 1fr; grid-template-rows: auto auto; align-items: center;
  gap: 0 6px; text-align: left; padding: 7px 8px; border-radius: 8px; cursor: pointer;
  background: var(--bg-3); border: 1px solid var(--line); color: var(--text-1); transition: all 0.13s ease;
}
.preset-card:hover { border-color: var(--line-2); background: #20242c; }
.preset-card.active { border-color: var(--accent); background: linear-gradient(160deg, rgba(255, 122, 158, 0.16), rgba(255, 122, 158, 0.04)); box-shadow: 0 0 0 1px rgba(255, 122, 158, 0.2) inset; }
.preset-card .emoji { grid-row: 1 / 3; font-size: 17px; }
.preset-card .pname { font-size: 12px; font-weight: 600; }
.preset-card .pdesc { font-size: 10px; color: var(--text-3); line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.custom-note { margin-top: 8px; font-size: 11px; color: var(--text-2); }
.link { background: none; border: none; color: var(--accent); cursor: pointer; padding: 0; font-size: 11px; }
.mini { background: var(--bg-3); border: 1px solid var(--line-2); color: var(--text-1); border-radius: 6px; font-size: 11px; padding: 3px 8px; cursor: pointer; }
.mini:hover { border-color: var(--accent); }
</style>