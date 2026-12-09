<template>
  <label class="toggle-row" :title="hint">
    <span>{{ label }}</span>
    <span class="switch" :class="{ on: value }">
      <input type="checkbox" :checked="value" @change="value = $event.target.checked" />
      <i></i>
    </span>
  </label>
</template>

<script setup>
defineProps({
  label: { type: String, default: '' },
  hint: { type: String, default: '' },
})
const value = defineModel({ type: Boolean, default: false })
</script>