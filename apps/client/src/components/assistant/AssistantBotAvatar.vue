<script setup lang="ts">
withDefaults(
  defineProps<{
    /** 输出或思考中开启左右张望动画，平时正面平视并偶尔眨眼 */
    looking?: boolean;
  }>(),
  {
    looking: false
  }
);
</script>

<template>
  <!-- 裁切原图四周空白边距（球心 512,512 半径 452），使圆球饱满贴合容器 -->
  <svg class="assistant-bot-svg" :class="{ 'is-looking': looking }" viewBox="60 60 904 904" aria-hidden="true">
    <!-- 球体轮廓（纯色 #1e86fc，忠实还原原 SVG 几何比例） -->
    <circle cx="512" cy="512" r="452" fill="#1e86fc" />

    <!-- 正面平视双眸：外层控制输出时左右顾盼，内层控制平时偶尔自然眨眼 -->
    <g class="bot-eyes">
      <rect class="bot-eye bot-eye-left" x="348" y="394" width="84" height="236" rx="42" fill="#FFFFFF" />
      <rect class="bot-eye bot-eye-right" x="592" y="394" width="84" height="236" rx="42" fill="#FFFFFF" />
    </g>
  </svg>
</template>

<style scoped>
.assistant-bot-svg {
  width: 100%;
  height: 100%;
  display: block;
}

.bot-eyes {
  transform-box: view-box;
  transform-origin: 512px 512px;
  transition: transform 0.3s cubic-bezier(0.25, 1, 0.5, 1);
}

.bot-eye {
  transform-box: fill-box;
  transform-origin: center;
}

/* 仅在用户未开启减弱动态时启用眨眼与左右张望动画，并仅对合成层 transform 做动画 */
@media (prefers-reduced-motion: no-preference) {
  .bot-eye {
    animation: bot-blink 4.6s ease-in-out infinite;
  }

  .assistant-bot-svg.is-looking .bot-eyes {
    animation: bot-look-around 2.8s cubic-bezier(0.4, 0, 0.2, 1) infinite;
  }
}

@keyframes bot-blink {
  0%,
  88%,
  100% {
    transform: scaleY(1);
  }
  92% {
    transform: scaleY(0.12);
  }
  95% {
    transform: scaleY(1);
  }
  97.5% {
    transform: scaleY(0.18);
  }
}

@keyframes bot-look-around {
  0%,
  100% {
    transform: translate(0, 0);
  }
  20%,
  38% {
    transform: translate(-92px, -16px) scale(0.96, 1);
  }
  62%,
  80% {
    transform: translate(92px, -16px) scale(0.96, 1);
  }
}
</style>
