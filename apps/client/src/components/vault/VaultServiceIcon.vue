<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { toSafeImageSrc } from "../../utils/safeUrl";

const props = withDefaults(
  defineProps<{
    iconUrl?: string;
    name: string;
    size?: "sm" | "lg";
  }>(),
  {
    iconUrl: "",
    size: "sm"
  }
);

const imageFailed = ref(false);

watch(
  () => props.iconUrl,
  () => {
    imageFailed.value = false;
  }
);

const showImage = computed(() => Boolean(toSafeImageSrc(props.iconUrl) && !imageFailed.value));

/**
 * 基于服务名称计算简短字母/汉字徽章文本，提升无图标凭据在长列表中的辨识度
 */
const monogram = computed(() => {
  const clean = props.name.trim();
  if (!clean) return "?";
  // 英文/数字命名提取纯字母数字前两位，避免类似 Z.AI 截取出 "Z."
  const alnum = clean.replace(/[^a-z0-9]/gi, "");
  if (/^[a-z0-9]/i.test(clean) && alnum) {
    return alnum.slice(0, 2).toUpperCase();
  }
  return clean.charAt(0);
});

/**
 * 使用确定性字符串哈希映射到 6 套柔和主题色板，保证同一服务商在不同视图下颜色一致
 */
const toneClass = computed(() => {
  const seed = props.name.trim().toLowerCase() || "vault";
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return `tone-${hash % 6}`;
});
</script>

<template>
  <span class="vault-service-badge" :class="[`size-${size}`, toneClass]">
    <img v-if="showImage" :src="toSafeImageSrc(iconUrl)" alt="" @error="imageFailed = true" />
    <span v-else class="vault-service-monogram" aria-hidden="true">{{ monogram }}</span>
  </span>
</template>

<style scoped>
.vault-service-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.12);
  font-weight: 700;
  letter-spacing: -0.02em;
  user-select: none;
}

.vault-service-badge.size-sm {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  font-size: 11.5px;
}

.vault-service-badge.size-lg {
  width: 48px;
  height: 48px;
  border-radius: 14px;
  font-size: 16px;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.18);
}

.vault-service-badge img {
  width: 64%;
  height: 64%;
  object-fit: contain;
}

.vault-service-badge.tone-0 {
  background: rgba(10, 132, 255, 0.15);
  border-color: rgba(10, 132, 255, 0.28);
  color: #5ac8fa;
}

.vault-service-badge.tone-1 {
  background: rgba(94, 92, 230, 0.16);
  border-color: rgba(94, 92, 230, 0.3);
  color: #a5a3ff;
}

.vault-service-badge.tone-2 {
  background: rgba(48, 209, 88, 0.14);
  border-color: rgba(48, 209, 88, 0.28);
  color: #5ce07f;
}

.vault-service-badge.tone-3 {
  background: rgba(255, 159, 10, 0.15);
  border-color: rgba(255, 159, 10, 0.28);
  color: #ffb84d;
}

.vault-service-badge.tone-4 {
  background: rgba(100, 210, 255, 0.14);
  border-color: rgba(100, 210, 255, 0.28);
  color: #70d7ff;
}

.vault-service-badge.tone-5 {
  background: rgba(255, 55, 95, 0.14);
  border-color: rgba(255, 55, 95, 0.28);
  color: #ff6b8a;
}

:root.light-theme .vault-service-badge.tone-0 {
  color: #0066cc;
}

:root.light-theme .vault-service-badge.tone-1 {
  color: #4644b8;
}

:root.light-theme .vault-service-badge.tone-2 {
  color: #15803d;
}

:root.light-theme .vault-service-badge.tone-3 {
  color: #b45309;
}

:root.light-theme .vault-service-badge.tone-4 {
  color: #0369a1;
}

:root.light-theme .vault-service-badge.tone-5 {
  color: #be123c;
}
</style>
