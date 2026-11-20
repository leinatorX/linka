<script setup lang="ts">
import { X } from "@lucide/vue";
import { ref, useId } from "vue";
import { useI18n } from "vue-i18n";
import { useNativeDialog } from "../../composables/useNativeDialog";

const visible = defineModel<boolean>("visible", { required: true });

const emit = defineEmits<{
  confirm: [];
  cancel: [];
}>();

const { t } = useI18n();
const titleId = useId();
const dialogRef = ref<HTMLDialogElement | null>(null);
const { closedByAttr } = useNativeDialog(
  dialogRef,
  () => visible.value,
  () => {
    emit("cancel");
  }
);
</script>

<template>
  <dialog ref="dialogRef" class="native-modal" :aria-labelledby="titleId" :closedby="closedByAttr">
    <div v-if="visible" class="modal-card delete-provider-modal">
      <header class="modal-header">
        <h3 :id="titleId">{{ t("settings.ai.confirmDelete") }}</h3>
        <button type="button" class="btn-close" :aria-label="t('common.close')" @click="$emit('cancel')">
          <X :size="20" aria-hidden="true" />
        </button>
      </header>
      <div class="modal-body">
        <p class="delete-provider-message">
          {{ t("settings.ai.deleteWarning") }}
        </p>
      </div>
      <footer class="modal-footer">
        <!-- 破坏性确认弹窗默认将焦点置于安全的取消按钮，防止误按回车直接删除 -->
        <button type="button" class="btn-secondary" autofocus @click="$emit('cancel')">
          {{ t("settings.ai.cancel") }}
        </button>
        <button type="button" class="btn-primary danger-submit" @click="$emit('confirm')">
          {{ t("settings.ai.confirmDelete") }}
        </button>
      </footer>
    </div>
  </dialog>
</template>
