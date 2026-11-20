<script setup lang="ts">
import { Check, X } from "@lucide/vue";
import { computed, ref, useId } from "vue";
import { useI18n } from "vue-i18n";
import { useNativeDialog } from "../../composables/useNativeDialog";
import {
  PROVIDER_PRESET_GROUP_ORDER,
  PROVIDER_PRESETS,
  type ProviderPreset,
  type ProviderPresetGroup
} from "../../config/providerPresets";
import { getAvatarStyle } from "../../utils/providerIcons";

const props = defineProps<{
  visible: boolean;
  /** 当前已添加的服务商 ID 列表（非自定义预设标注「已添加」） */
  addedProviderIds: string[];
}>();

const emit = defineEmits<{
  select: [presetId: string];
  close: [];
}>();

const { t } = useI18n();
const titleId = useId();
const dialogRef = ref<HTMLDialogElement | null>(null);

const { closedByAttr } = useNativeDialog(
  dialogRef,
  () => props.visible,
  () => emit("close")
);

const addedSet = computed(() => new Set(props.addedProviderIds));

const groupedPresets = computed(() =>
  PROVIDER_PRESET_GROUP_ORDER.map((group) => ({
    group,
    items: PROVIDER_PRESETS.filter((preset) => preset.group === group)
  })).filter((entry) => entry.items.length > 0)
);

function groupTitle(group: ProviderPresetGroup) {
  return group === "common" ? t("settings.ai.catalogGroupCommon") : t("settings.ai.catalogGroupCustom");
}

function isAdded(preset: ProviderPreset): boolean {
  // 自定义兼容协议允许重复添加多个实例，不标记已添加
  if (preset.group === "custom") return false;
  return addedSet.value.has(preset.presetId);
}

function handleSelect(preset: ProviderPreset) {
  emit("select", preset.presetId);
}
</script>

<template>
  <dialog ref="dialogRef" class="native-modal" :aria-labelledby="titleId" :closedby="closedByAttr">
    <div v-if="visible" class="modal-card provider-catalog-modal">
      <header class="modal-header">
        <div>
          <h3 :id="titleId">{{ t("settings.ai.catalogTitle") }}</h3>
          <p class="provider-catalog-subtitle">{{ t("settings.ai.catalogSubtitle") }}</p>
        </div>
        <button type="button" class="btn-close" :aria-label="t('common.close')" @click="emit('close')">
          <X :size="20" aria-hidden="true" />
        </button>
      </header>

      <div class="provider-catalog-body">
        <section v-for="entry in groupedPresets" :key="entry.group" class="provider-catalog-group">
          <h4>{{ groupTitle(entry.group) }}</h4>
          <div class="provider-catalog-grid">
            <button
              v-for="preset in entry.items"
              :key="preset.presetId"
              type="button"
              class="provider-catalog-card"
              :class="{ added: isAdded(preset) }"
              @click="handleSelect(preset)"
            >
              <!-- 品牌图标统一采用渐变底色 + 白色 SVG，避免单色矢量在暗黑背景下隐身 -->
              <span
                class="provider-avatar provider-catalog-logo"
                :style="getAvatarStyle({ id: preset.brandId, name: preset.brandId })"
              >
                <img :src="`/provider-icons/${preset.brandId}.svg`" alt="" width="22" height="22" />
              </span>
              <span class="provider-catalog-copy">
                <strong>{{ preset.name }}</strong>
                <small>{{ preset.desc }}</small>
              </span>
              <span v-if="isAdded(preset)" class="provider-catalog-added" :title="t('settings.ai.catalogAddedHint')">
                <Check :size="12" aria-hidden="true" />
              </span>
            </button>
          </div>
        </section>
      </div>
    </div>
  </dialog>
</template>
