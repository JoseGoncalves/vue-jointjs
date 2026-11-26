<template>
  <div v-if="legacy" class="erm-page">
    <h1>影响性分析演示 <a href="./" class="back">← 返回新版</a></h1>
    <ERMDiagram />
  </div>
  <ImpactAnalysis3D v-else />
</template>

<script setup>
import { defineAsyncComponent } from 'vue';
import ImpactAnalysis3D from '@/components/ImpactAnalysis3D.vue';

// 旧版仅用于对比，按需加载
const ERMDiagram = defineAsyncComponent(() => import('@/components/ERMDiagram.vue'));
const legacy = new URLSearchParams(location.search).has('legacy');
</script>

<style scoped>
.erm-page {
  padding: 20px;
}
.back {
  font-size: 14px;
  font-weight: normal;
  margin-left: 12px;
}
</style>
