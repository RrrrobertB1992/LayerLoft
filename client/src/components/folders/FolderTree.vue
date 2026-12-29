<!--
  The tree of folders beside the Folders view, as today's: the library's root, then
  each folder, opened down to the one shown. A folder is a place to drop dragged
  items onto, for those who may organize the library.
-->
<script setup>
import { ref, watch } from 'vue';
import { mdiChevronRight, mdiFolderOutline, mdiHomeOutline } from '@mdi/js';

defineOptions({ name: 'FolderTree' });
const props = defineProps({
  nodes: { type: Array, default: () => [] },
  current: { type: String, default: '' },
  depth: { type: Number, default: 0 },
  canDrop: { type: Boolean, default: false }
});
const emit = defineEmits(['open', 'drop']);

// A folder on the way to the one shown starts open.
const opened = ref(new Set());
watch(() => props.current, cur => {
  for (const n of props.nodes) if (cur === n.path || cur.startsWith(`${n.path}/`)) opened.value.add(n.path);
}, { immediate: true });
function flip(path) {
  const next = new Set(opened.value);
  if (next.has(path)) next.delete(path); else next.add(path);
  opened.value = next;
}
const over = ref(null);
function onDrop(e, path) {
  over.value = null;
  if (!props.canDrop) return;
  e.preventDefault();
  const source = e.dataTransfer.getData('text/plain');
  if (source && source !== path) emit('drop', { source, target: path });
}
const label = name => (name === '@store' ? 'LayerLoft Library' : name === '@none' ? 'No category' : name);
</script>

<template>
  <div class="tree" :class="{ 'tree--root': props.depth === 0 }">
    <button v-if="props.depth === 0" type="button" class="tree__row" :class="{ 'tree__row--on': props.current === '', 'tree__row--over': over === '' }" data-test="tree-root" @click="emit('open', '')" @dragover.prevent="props.canDrop && (over = '')" @dragleave="over = null" @drop="onDrop($event, '')">
      <span class="tree__arrow" />
      <v-icon :icon="mdiHomeOutline" size="16" />
      <span class="tree__name">Library root</span>
    </button>
    <template v-for="n in props.nodes" :key="n.path">
      <button type="button" class="tree__row" :class="{ 'tree__row--on': props.current === n.path, 'tree__row--over': over === n.path }" :title="label(n.name)" :data-test="`tree-${n.path}`" @click="emit('open', n.path)" @dragover.prevent="props.canDrop && (over = n.path)" @dragleave="over = null" @drop="onDrop($event, n.path)">
        <span class="tree__indent" :class="`tree__indent--${Math.min(props.depth, 8)}`" />
        <span class="tree__arrow" :class="{ 'tree__arrow--open': opened.has(n.path) }" @click.stop="flip(n.path)"><v-icon v-if="n.children && n.children.length" :icon="mdiChevronRight" size="16" /></span>
        <v-icon :icon="mdiFolderOutline" size="16" class="tree__folder" />
        <span class="tree__name">{{ label(n.name) }}</span>
      </button>
      <FolderTree v-if="n.children && n.children.length && opened.has(n.path)" :nodes="n.children" :current="props.current" :depth="props.depth + 1" :can-drop="props.canDrop" @open="p => emit('open', p)" @drop="d => emit('drop', d)" />
    </template>
  </div>
</template>

<style scoped>
.tree {
  display: flex;
  flex-direction: column;
}
.tree__row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 32px;
  padding: 0 var(--ll-space-2);
  border: 0;
  border-radius: var(--ll-radius-md);
  background: none;
  font: inherit;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
  text-align: left;
  cursor: pointer;
  min-width: 0;
}
.tree__row:hover {
  background: rgba(var(--v-theme-on-surface), 0.06);
}
.tree__row--on {
  background: rgba(var(--v-theme-primary), 0.16);
  color: rgb(var(--v-theme-primary));
  font-weight: 600;
}
.tree__row--over {
  outline: 2px dashed rgb(var(--v-theme-primary));
}
.tree__indent--1 { width: 14px; }
.tree__indent--2 { width: 28px; }
.tree__indent--3 { width: 42px; }
.tree__indent--4 { width: 56px; }
.tree__indent--5 { width: 70px; }
.tree__indent--6 { width: 84px; }
.tree__indent--7 { width: 98px; }
.tree__indent--8 { width: 112px; }
.tree__indent {
  flex: none;
}
.tree__arrow {
  flex: none;
  width: 16px;
  display: inline-flex;
  transition: transform 0.15s;
}
.tree__arrow--open {
  transform: rotate(90deg);
}
.tree__folder {
  flex: none;
  color: rgb(var(--v-theme-warning));
}
.tree__name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
