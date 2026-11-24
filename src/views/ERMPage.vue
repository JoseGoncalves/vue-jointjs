<template>
    <div class="erm-page">
      <h1>Genesys Model</h1>
      <ERMDiagram />
    </div>
  </template>
  
  <script>
  import ERMDiagram from '@/components/ERMDiagram.vue'
  
  export default {
    name: 'ERMPage',
    components: {
      ERMDiagram
    }
  }
  </script>
  
  <style scoped>
  .erm-page {
    padding: 20px;
  }
  </style>