<!-- Collection, until it is rebuilt (issue #67). -->
<script setup>
import ComingSoon from '../components/ComingSoon.vue';
import { useRoute } from 'vue-router';
const route = useRoute();
</script>

<template>
  <ComingSoon title="Collection" :old-page="`/#/collections/${route.params.id}`" />
</template>
