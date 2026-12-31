<!--
  Settings, About LayerLoft (issue #67), as today's About tab: the logo and what
  LayerLoft is, GitHub and the support link (when one is set), the version with
  whether an update is out, and what's new.
-->
<script setup>
import { onMounted, ref } from 'vue';
import { mdiGithub, mdiOpenInNew, mdiCoffeeOutline, mdiCheckCircleOutline, mdiArrowUpCircleOutline } from '@mdi/js';
import { api } from '../../api.js';
import { renderMarkdown, safeUrl } from '../../markdown.js';
import SettingsSection from '../../components/SettingsSection.vue';

// The logo today's pages serve (public/img), not a file of the new front end's own build.
const LOGO = '/img/logo-icon.png?v=36';

const version = ref(null);
const support = ref('');
const loaded = ref(false);
onMounted(async () => {
  const [v, config] = await Promise.all([
    api('/api/system/updates').catch(() => null),
    api('/api/system/public-config').catch(() => null)
  ]);
  // The update check gives the version; the public config has it too, for when that check failed.
  version.value = v && v.currentVersion ? v : { currentVersion: (config && config.version) || '', changelog: '' };
  support.value = safeUrl(config && config.support_url) || '';
  loaded.value = true;
});
</script>

<template>
  <SettingsSection title="About LayerLoft">
    <v-card variant="flat" class="about__card">
      <div class="about__top">
        <img :src="LOGO" alt="LayerLoft" class="about__logo">
        <div class="about__text">
          <h3 class="about__name">LayerLoft</h3>
          <p class="about__hint">Self-hosted 3D model management for enthusiasts and professionals.</p>
          <div class="about__links">
            <v-btn variant="tonal" size="small" href="https://github.com/RrrrobertB1992/LayerLoft" target="_blank" rel="noopener noreferrer" :prepend-icon="mdiGithub" :append-icon="mdiOpenInNew" data-test="about-github">GitHub</v-btn>
            <v-btn v-if="support" variant="tonal" size="small" :href="support" target="_blank" rel="noopener noreferrer" :prepend-icon="mdiCoffeeOutline" data-test="about-support">Support LayerLoft</v-btn>
          </div>
        </div>
      </div>
    </v-card>
    <v-progress-linear v-if="!loaded" indeterminate color="primary" data-test="page-loading" />
    <v-card v-else variant="flat" class="about__card" data-test="about-version">
      <div class="about__head">
        <strong>Version</strong>
        <v-chip size="small" variant="tonal" data-test="about-version-number">{{ version.currentVersion ? `v${version.currentVersion}` : 'Version unknown' }}</v-chip>
      </div>
      <v-alert v-if="version.hasUpdate" type="info" variant="tonal" :icon="mdiArrowUpCircleOutline" data-test="about-update">
        Update available: v{{ version.latestVersion }}
        <template #append><v-btn variant="text" :href="safeUrl(version.url)" target="_blank" rel="noopener noreferrer">View on GitHub</v-btn></template>
      </v-alert>
      <p v-else class="about__ok" data-test="about-latest"><v-icon :icon="mdiCheckCircleOutline" size="18" /> This is the latest version.</p>
      <strong>What's new</strong>
      <!-- eslint-disable-next-line vue/no-v-html -- escaped by renderMarkdown -->
      <div class="about__changelog" data-test="about-changelog" v-html="renderMarkdown(version.changelog || 'No release notes available.')" />
    </v-card>
  </SettingsSection>
</template>

<style scoped>
.about__card {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-3);
  padding: var(--ll-space-4);
  background: rgb(var(--v-theme-surface));
  border-radius: var(--ll-radius-lg);
}
.about__top {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--ll-space-4);
}
.about__logo {
  width: 72px;
  height: 72px;
  border-radius: var(--ll-radius-lg);
}
.about__text {
  display: flex;
  flex-direction: column;
  gap: var(--ll-space-2);
  min-width: 0;
}
.about__name {
  margin: 0;
  font-size: var(--ll-text-xl);
  font-weight: 700;
}
.about__hint {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}
.about__links {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ll-space-2);
}
.about__links .v-btn {
  min-height: var(--ll-touch-target);
}
.about__head {
  display: flex;
  align-items: center;
  gap: var(--ll-space-2);
}
.about__ok {
  display: flex;
  align-items: center;
  gap: var(--ll-space-1);
  margin: 0;
  color: rgb(var(--v-theme-success));
}
.about__changelog {
  max-height: 480px;
  overflow-y: auto;
  overflow-wrap: anywhere;
  font-size: var(--ll-text-sm);
}
@media (max-width: 599px) {
  .about__card {
    padding: var(--ll-space-3);
  }
}
</style>
