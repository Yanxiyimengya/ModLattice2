<script setup lang="ts">
const paths = {
  create: 'M12 4v16M4 12h16',
  open: 'M2 18V5a1.5 1.5 0 0 1 1.5-1.5H9l2.5 3H19A1.5 1.5 0 0 1 20.5 8v2M2 18l2.8-7a1.5 1.5 0 0 1 1.4-1h15a1 1 0 0 1 1 1.4l-2.8 7.1a2 2 0 0 1-1.9 1.3H3.6A1.6 1.6 0 0 1 2 18Z',
  import: 'M12 3v12m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
  star: 'm12 2.6 3 6.1 6.8 1-4.9 4.8 1.2 6.8-6.1-3.2-6.1 3.2 1.2-6.8-4.9-4.8 6.8-1Z',
  list: 'M8.5 5.5H21M8.5 12H21M8.5 18.5H21M3 5.5h1M3 12h1m-1 6.5h1',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  sort: 'M3 5.5h18M3 12h13M3 18.5h8',
  triangle: 'M3 6h18l-9 12Z',
  image: 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2Zm-2 14 6-6 6 6 3-3 3 3M15 8a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0',
};
defineProps<{ name: keyof typeof paths }>();
</script>

<template>
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
       stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="paths[name]"/>
  </svg>
</template>
