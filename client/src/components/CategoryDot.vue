<!-- A category's color as a small dot. The color comes from the category itself. -->
<script setup>
const props = defineProps({ color: { type: String, default: '' } });
// Only a plain color is used; anything else falls back to the theme's grey.
const dotColor = /^#[0-9a-fA-F]{3,8}$/.test(props.color) ? props.color : 'rgb(var(--v-theme-on-surface-variant))';
</script>

<template>
  <span class="category-dot" aria-hidden="true" />
</template>

<style scoped>
.category-dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  flex: none;
  border-radius: 50%;
  background: v-bind(dotColor);
}
</style>
