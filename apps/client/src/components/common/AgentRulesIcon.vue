<script setup lang="ts">
withDefaults(
  defineProps<{
    size?: number;
  }>(),
  {
    size: 18
  }
);
</script>

<template>
  <!-- 适当外扩 viewBox 留出内边距，使图标视觉尺寸与相邻 Lucide 图标保持一致并跟随 currentColor 适配明暗主题 -->
  <svg
    :width="size"
    :height="size"
    viewBox="-96 -96 1216 1216"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <path
      d="M832 16c61.824 0 112 50.176 112 112v768A112 112 0 0 1 832 1008H192A112 112 0 0 1 80 896V128c0-61.824 50.176-112 112-112z m0 96H192a16 16 0 0 0-16 16v768c0 8.832 7.168 16 16 16h640a16 16 0 0 0 16-16V128a16 16 0 0 0-16-16zM691.2 704a48 48 0 0 1 0 96H330.88a48 48 0 1 1 0-96h360.32z m0-192a48 48 0 0 1 0 96H330.88a48 48 0 0 1 0-96h360.32zM417.536 233.216a64 64 0 0 1 64 64v64a64 64 0 0 1-64 64h-64a64 64 0 0 1-64-64v-64a64 64 0 0 1 64-64h64z"
      fill="currentColor"
    />
  </svg>
</template>
