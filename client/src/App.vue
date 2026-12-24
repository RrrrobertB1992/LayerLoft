<!--
  The frame around every page. The sidebar, tablet rail and phone tab bar come in
  the navigation step of issue #67; for now this is a top bar and the page.
-->
<script setup>
import PageBoundary from './components/PageBoundary.vue';
</script>

<template>
  <v-app>
    <v-app-bar flat border="b" density="comfortable">
      <v-app-bar-title class="app-title">LayerLoft</v-app-bar-title>
      <template #append>
        <v-btn href="/" variant="text">Today's LayerLoft</v-btn>
      </template>
    </v-app-bar>
    <v-main>
      <RouterView v-slot="{ Component, route }">
        <PageBoundary :key="route.fullPath">
          <component :is="Component" />
        </PageBoundary>
      </RouterView>
    </v-main>
  </v-app>
</template>

<style scoped>
.app-title {
  font-weight: 700;
}
</style>
