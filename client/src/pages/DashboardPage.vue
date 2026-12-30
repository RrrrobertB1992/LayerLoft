<!--
  The Dashboard (issue #67), in the new look, with everything today's Dashboard has:
  the totals (models, printed models, how many prints succeeded, files and the space
  they take), the five newest models, the five latest prints with how each went and
  its material, and which materials are printed most. Each model and print opens its
  model's page, and each total opens the models it counts.
-->
<script setup>
import { computed, onMounted, ref } from 'vue';
import { mdiCubeOutline, mdiCheckCircleOutline, mdiTargetVariant, mdiFolderOutline, mdiClockOutline, mdiPrinter3dNozzle, mdiChartBar, mdiChevronRight } from '@mdi/js';
import { api } from '../api.js';
import { countOf, dateText, sizeText } from '../format.js';

const stats = ref(null);
const loading = ref(true);
const error = ref('');

onMounted(async () => {
  try {
    stats.value = await api('/api/stats');
  } catch (e) {
    error.value = e.message || 'The Dashboard could not be loaded';
  } finally {
    loading.value = false;
  }
});

const tiles = computed(() => {
  const s = stats.value || {};
  return [
    { key: 'models', icon: mdiCubeOutline, value: Number(s.totalModels) || 0, label: 'Models', to: '/models', tone: 'primary' },
    { key: 'printed', icon: mdiCheckCircleOutline, value: Number(s.printedModels) || 0, label: 'Printed models', to: { path: '/models', query: { printed: 'true' } }, tone: 'success' },
    { key: 'success', icon: mdiTargetVariant, value: `${Number(s.successRate) || 0}%`, label: `Prints that worked (${countOf(Number(s.successfulPrints) || 0, 'print')} of ${Number(s.totalPrints) || 0})`, tone: 'secondary' },
    { key: 'files', icon: mdiFolderOutline, value: Number(s.totalFiles) || 0, label: `Files (${sizeText(s.totalSize)})`, tone: 'warning' }
  ];
});
const recentModels = computed(() => (stats.value && stats.value.recentModels) || []);
const recentPrints = computed(() => (stats.value && stats.value.recentPrints) || []);
const materials = computed(() => (stats.value && stats.value.materialUsage) || []);
const most = computed(() => Math.max(1, ...materials.value.map(m => Number(m.count) || 0)));
const barValue = m => Math.round(((Number(m.count) || 0) / most.value) * 100);
</script>

<template>
  <div class="dash">
    <div class="dash__head">
      <h1 class="dash__title">Dashboard</h1>
      <span class="dash__sub">Your 3D printing at a glance</span>
    </div>

    <v-alert v-if="error" type="error" variant="tonal" data-test="dashboard-error">{{ error }}</v-alert>

    <div class="dash__tiles" data-test="dashboard-stats">
      <component
        :is="t.to ? 'router-link' : 'div'" v-for="t in tiles" :key="t.key" :to="t.to" class="tile" :class="{ 'tile--link': t.to }"
        :data-test="`dashboard-stat-${t.key}`"
      >
        <span class="tile__icon" :class="`tile__icon--${t.tone}`"><v-icon :icon="t.icon" size="22" /></span>
        <span class="tile__text">
          <v-skeleton-loader v-if="loading" type="heading" width="60" class="tile__skeleton" />
          <strong v-else class="tile__value">{{ t.value }}</strong>
          <span class="tile__label">{{ t.label }}</span>
        </span>
      </component>
    </div>

    <div class="dash__panels">
      <v-card variant="flat" class="panel" data-test="dashboard-recent-models">
        <div class="panel__head"><v-icon :icon="mdiClockOutline" size="18" /><h2 class="panel__title">Recent models</h2><v-btn to="/models" variant="text" size="small" color="primary" :append-icon="mdiChevronRight" class="panel__more" data-test="dashboard-all-models">All models</v-btn></div>
        <v-progress-linear v-if="loading" indeterminate color="primary" />
        <p v-else-if="!recentModels.length" class="panel__empty">No models yet</p>
        <router-link v-for="m in recentModels" :key="m.id" :to="`/models/${Number(m.id)}`" class="row" :data-test="`dashboard-model-${m.id}`">
          <span class="row__name" :title="m.name">{{ m.name }}</span>
          <span class="row__date">{{ dateText(m.created_at) }}</span>
        </router-link>
      </v-card>

      <v-card variant="flat" class="panel" data-test="dashboard-recent-prints">
        <div class="panel__head"><v-icon :icon="mdiPrinter3dNozzle" size="18" /><h2 class="panel__title">Recent prints</h2></div>
        <v-progress-linear v-if="loading" indeterminate color="primary" />
        <p v-else-if="!recentPrints.length" class="panel__empty">No prints logged yet</p>
        <router-link v-for="p in recentPrints" :key="p.id" :to="`/models/${Number(p.model_id)}`" class="row" :data-test="`dashboard-print-${p.id}`">
          <span class="row__dot" :class="p.successful ? 'row__dot--ok' : 'row__dot--failed'" :aria-label="p.successful ? 'Worked' : 'Failed'" role="img" />
          <span class="row__name" :title="p.model_name">{{ p.model_name }}</span>
          <span class="row__extra">{{ p.material_name || 'Unknown material' }}</span>
          <span class="row__date">{{ dateText(p.printed_at) }}</span>
        </router-link>
      </v-card>

      <v-card variant="flat" class="panel" data-test="dashboard-materials">
        <div class="panel__head"><v-icon :icon="mdiChartBar" size="18" /><h2 class="panel__title">Material usage</h2></div>
        <v-progress-linear v-if="loading" indeterminate color="primary" />
        <p v-else-if="!materials.length" class="panel__empty">No prints with a material yet</p>
        <div v-for="m in materials" :key="m.name" class="bar" :data-test="`dashboard-material-${m.name}`">
          <span class="bar__name" :title="m.name">{{ m.name }}</span>
          <v-progress-linear :model-value="barValue(m)" color="primary" height="20" rounded class="bar__track" :aria-label="`${m.name}: ${countOf(Number(m.count) || 0, 'print')}`" />
          <span class="bar__count">{{ countOf(Number(m.count) || 0, 'print') }}</span>
        </div>
      </v-card>
    </div>
  </div>
</template>

<style scoped>
.dash {
  /* No width cap: the Dashboard uses the whole screen, as today's does. */
  padding: var(--ll-space-5) var(--ll-space-6) var(--ll-space-7);
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-4);
}
.dash__head {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.dash__title {
  margin: 0;
  font-size: 28px;
  font-weight: 700;
  letter-spacing: -0.02em;
}
.dash__sub {
  color: rgb(var(--v-theme-on-surface-variant));
}
.dash__tiles {
  display: grid;
  /* The four totals share the whole width, as on today's Dashboard; two to a row
     when there isn't room for four. */
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--ll-space-3);
}
@media (max-width: 1099px) {
  .dash__tiles {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.tile {
  display: flex;
  align-items: center;
  gap: var(--ll-space-3);
  padding: var(--ll-space-4);
  border-radius: var(--ll-radius-lg);
  background: rgb(var(--v-theme-surface));
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  color: inherit;
  text-decoration: none;
  min-width: 0;
}
.tile--link:hover {
  border-color: rgb(var(--v-theme-primary));
}
.tile__icon {
  flex: none;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.tile__icon--primary { background: rgba(var(--v-theme-primary), 0.18); color: rgb(var(--v-theme-primary)); }
.tile__icon--success { background: rgba(var(--v-theme-success), 0.18); color: rgb(var(--v-theme-success)); }
.tile__icon--secondary { background: rgba(var(--v-theme-secondary), 0.18); color: rgb(var(--v-theme-secondary)); }
.tile__icon--warning { background: rgba(var(--v-theme-warning), 0.18); color: rgb(var(--v-theme-warning)); }
.tile__text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.tile__value {
  font-size: 26px;
  font-weight: 700;
  line-height: 1.2;
}
.tile__skeleton {
  background: transparent;
}
.tile__label {
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.dash__panels {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  gap: var(--ll-space-4);
  align-items: start;
}
.panel {
  display: flex;
  flex-direction: column;
  padding: var(--ll-space-3) var(--ll-space-4) var(--ll-space-4);
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  min-width: 0;
}
.panel__head {
  display: flex;
  align-items: center;
  gap: var(--ll-space-2);
  padding-bottom: var(--ll-space-2);
}
.panel__title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}
.panel__more {
  margin-left: auto;
}
.panel__empty {
  margin: var(--ll-space-2) 0 0;
  font-size: var(--ll-text-sm);
  color: rgb(var(--v-theme-on-surface-variant));
}
.row {
  display: flex;
  align-items: center;
  gap: var(--ll-space-2);
  min-height: 44px;
  padding: 0 var(--ll-space-1);
  border-radius: var(--ll-radius-md);
  color: inherit;
  text-decoration: none;
  min-width: 0;
}
.row:hover {
  background: rgba(var(--v-theme-on-surface), 0.06);
}
.row__dot {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: rgb(var(--v-theme-on-surface-variant));
}
.row__dot--ok { background: rgb(var(--v-theme-success)); }
.row__dot--failed { background: rgb(var(--v-theme-error)); }
.row__name {
  flex: 1 1 auto;
  min-width: 0;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.row__extra {
  flex: 0 1 auto;
  min-width: 0;
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.row__date {
  flex: none;
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
}
.bar {
  display: grid;
  grid-template-columns: minmax(48px, 96px) 1fr auto;
  align-items: center;
  gap: var(--ll-space-2);
  min-height: 36px;
}
.bar__name {
  font-weight: 600;
  font-size: var(--ll-text-sm);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.bar__track {
  min-width: 0;
}
.bar__count {
  font-size: var(--ll-text-xs);
  color: rgb(var(--v-theme-on-surface-variant));
  white-space: nowrap;
}
@media (max-width: 599px) {
  .dash {
    padding: var(--ll-space-4) var(--ll-space-3) var(--ll-space-7);
  }
  .dash__tiles {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--ll-space-2);
  }
  .tile {
    flex-direction: column;
    align-items: flex-start;
    gap: var(--ll-space-2);
    padding: var(--ll-space-3);
  }
}
</style>
