<script setup lang="ts">
import { AlertCircle, X } from "@lucide/vue";
import { ref, useId } from "vue";
import { useI18n } from "vue-i18n";
import { useNativeDialog } from "../../composables/useNativeDialog";

const props = withDefaults(
  defineProps<{
    visible: boolean;
    title: string;
    message: string;
    confirmText?: string;
    cancelText?: string;
    danger?: boolean;
  }>(),
  {
    confirmText: "",
    cancelText: "",
    danger: true
  }
);

const emit = defineEmits<{
  confirm: [];
  cancel: [];
}>();

const { t } = useI18n();
const titleId = useId();
const descId = useId();
const dialogRef = ref<HTMLDialogElement | null>(null);

const { closedByAttr } = useNativeDialog(
  dialogRef,
  () => props.visible,
  () => emit("cancel")
);
</script>

<template>
  <dialog
    ref="dialogRef"
    class="native-modal"
    :aria-labelledby="titleId"
    :aria-describedby="descId"
    :closedby="closedByAttr"
  >
    <div v-if="visible" class="modal-card confirm-dialog-card">
      <header class="modal-header">
        <div class="confirm-dialog-title-group">
          <span class="confirm-dialog-icon" :class="danger ? 'is-danger' : 'is-info'" aria-hidden="true">
            <AlertCircle :size="18" />
          </span>
          <h3 :id="titleId">{{ title }}</h3>
        </div>
        <button type="button" class="btn-close" :aria-label="t('common.close')" @click="$emit('cancel')">
          <X :size="20" aria-hidden="true" />
        </button>
      </header>
      <div class="modal-body">
        <p :id="descId" class="confirm-dialog-message">{{ message }}</p>
      </div>
      <footer class="modal-footer">
        <!-- 破坏性确认弹窗默认将焦点放在安全的取消按钮，防止误触回车 -->
        <button type="button" class="btn-secondary" autofocus @click="$emit('cancel')">
          {{ cancelText || t("common.cancel") }}
        </button>
        <button type="button" class="btn-primary" :class="{ 'danger-submit': danger }" @click="$emit('confirm')">
          {{ confirmText || t("common.confirm") }}
        </button>
      </footer>
    </div>
  </dialog>
</template>
