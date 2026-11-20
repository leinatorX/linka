<script setup lang="ts">
import { AlertCircle, Check, Info } from "@lucide/vue";
import { nextTick, onMounted, ref, watch } from "vue";
import type { Toast } from "../../composables/useToast";

const props = defineProps<{
  toasts: Toast[];
}>();

const containerRef = ref<HTMLElement | null>(null);
const liveMessage = ref("");
const supportsPopover = typeof HTMLElement !== "undefined" && Object.hasOwn(HTMLElement.prototype, "popover");

// 借助原生 popover="manual" 将通知提升至 Top Layer（避免被 <dialog> 遮挡）；旧浏览器平滑回退到 fixed 定位
function syncPopoverState() {
  const el = containerRef.value;
  if (!el || !supportsPopover) return;
  try {
    if (props.toasts.length > 0) {
      if (!el.matches(":popover-open")) {
        el.showPopover();
      }
    } else if (el.matches(":popover-open")) {
      el.hidePopover();
    }
  } catch {
    // 忽略卸载或非连接节点时的边缘异常
  }
}

// 使用 ariaNotify() 优先播报新通知，未支持的浏览器回退到预置的 ARIA live region
function announceToast(message: string) {
  const doc = document as Document & { ariaNotify?: (text: string) => void };
  if (typeof doc.ariaNotify === "function") {
    doc.ariaNotify(message);
    return;
  }
  liveMessage.value = "";
  void nextTick(() => {
    liveMessage.value = message;
  });
}

onMounted(() => {
  syncPopoverState();
});

watch(
  () => props.toasts.map((item) => item.id),
  (nextIds, prevIds = []) => {
    syncPopoverState();
    const addedId = nextIds.find((id) => !prevIds.includes(id));
    if (addedId !== undefined) {
      const added = props.toasts.find((item) => item.id === addedId);
      if (added) {
        announceToast(added.message);
      }
    }
  },
  { flush: "post" }
);
</script>

<template>
  <!-- 预置的屏幕阅读器播报区域，仅在 ariaNotify() 不可用时作为回退 -->
  <div class="visually-hidden" aria-live="polite" aria-atomic="true">{{ liveMessage }}</div>

  <div
    ref="containerRef"
    class="toast-container"
    role="region"
    aria-label="Notifications"
    :popover="supportsPopover ? 'manual' : undefined"
  >
    <TransitionGroup name="toast">
      <div v-for="toast in toasts" :key="toast.id" :class="['toast-item', toast.type]">
        <Check v-if="toast.type === 'success'" :size="16" aria-hidden="true" />
        <AlertCircle v-else-if="toast.type === 'error' || toast.type === 'warning'" :size="16" aria-hidden="true" />
        <Info v-else :size="16" aria-hidden="true" />
        <span>{{ toast.message }}</span>
      </div>
    </TransitionGroup>
  </div>
</template>
