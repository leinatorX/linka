<script setup lang="ts">
import {
  Activity,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit2,
  Eye,
  EyeOff,
  GripVertical,
  Key,
  Layers,
  Loader2,
  PlugZap,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  X
} from "@lucide/vue";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useProviderIcons } from "../../composables/useProviderIcons";
import type { ModelTestResult } from "../../composables/useAiSettings";
import type { AiApiFormat, AiModelConfig, AiProviderConfig } from "../../types";
import ProviderCatalogModal from "./ProviderCatalogModal.vue";

const props = defineProps<{
  aiSettingsForm: {
    providers: AiProviderConfig[];
  };
  activeAiProvider?: AiProviderConfig;
  editingProviderId: string;
  isAiSettingsSaving: boolean;
  revealedApiKeys: Record<string, string>;
  revealingApiKeyProviderIds: Set<string>;
  testingModelId: string | null;
  modelTestResults: Record<string, ModelTestResult>;
  testStatus: "idle" | "testing" | "success" | "failed";
  testMessage: string;
  lastSavedTime: string;
  isApiKeyRevealed: (providerId: string) => boolean;
}>();

const showApiKey = defineModel<boolean>("showApiKey", { required: true });

const emit = defineEmits<{
  selectAiProvider: [providerId: string];
  addAiProvider: [presetId?: string];
  removeAiProvider: [providerId: string];
  toggleRevealApiKey: [providerId: string];
  copyApiKeyValue: [provider: AiProviderConfig];
  testProviderConnection: [];
  openAddAiModelModal: [];
  openEditAiModelModal: [model: AiModelConfig];
  removeAiModel: [provider: AiProviderConfig, modelId: string];
  modelDragStart: [index: number];
  modelDragEnter: [index: number];
  modelDragEnd: [];
  testModel: [provider: AiProviderConfig, model: AiModelConfig];
  clearModelTestResult: [modelId: string];
  loadAiSettings: [];
  saveAiSettings: [];
  reorderProviders: [orderedIds: string[]];
}>();

const { t } = useI18n();

const providerSearch = ref("");
const showCatalogModal = ref(false);
const activeDetailTab = ref<"connections" | "models">("connections");
const providerDropdownOpen = ref(false);

watch(
  () => props.editingProviderId,
  () => {
    activeDetailTab.value = "connections";
    providerDropdownOpen.value = false;
  }
);

const filteredProviders = computed(() => {
  const keyword = providerSearch.value.trim().toLowerCase();
  if (!keyword) return props.aiSettingsForm.providers;
  return props.aiSettingsForm.providers.filter((provider) =>
    `${provider.name} ${provider.id} ${provider.baseUrl}`.toLowerCase().includes(keyword)
  );
});

const addedProviderIds = computed(() => props.aiSettingsForm.providers.map((item) => item.id));

const apiFormatLabels = computed<Record<AiApiFormat, string>>(() => ({
  openai: t("settings.ai.formatOpenAI"),
  anthropic: t("settings.ai.formatAnthropic")
}));

function handleSelectPreset(presetId: string) {
  showCatalogModal.value = false;
  emit("addAiProvider", presetId);
}

function toggleProviderFromList(provider: AiProviderConfig) {
  provider.enabled = !provider.enabled;
  emit("saveAiSettings");
}

function handleDropdownSelect(providerId: string) {
  providerDropdownOpen.value = false;
  emit("selectAiProvider", providerId);
}

function closeDropdownOnOutsideClick() {
  providerDropdownOpen.value = false;
}

onMounted(() => {
  document.addEventListener("click", closeDropdownOnOutsideClick);
});

onUnmounted(() => {
  document.removeEventListener("click", closeDropdownOnOutsideClick);
});

// 供应商列表拖拽排序（HTML5 原生 drag-and-drop）
const draggedProviderId = ref<string | null>(null);
const dropTargetProviderId = ref<string | null>(null);
const dropProviderPosition = ref<"before" | "after">("before");

function onProviderDragStart(event: DragEvent, id: string) {
  if (!event.dataTransfer) return;
  draggedProviderId.value = id;
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", id);
}

function onProviderDragOver(event: DragEvent, targetId: string) {
  if (!draggedProviderId.value || draggedProviderId.value === targetId) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  const target = event.currentTarget as HTMLElement;
  const rect = target.getBoundingClientRect();
  dropProviderPosition.value = event.clientY - rect.top < rect.height / 2 ? "before" : "after";
  dropTargetProviderId.value = targetId;
}

function onProviderDragLeave(targetId: string) {
  if (dropTargetProviderId.value === targetId) {
    dropTargetProviderId.value = null;
  }
}

function onProviderDragEnd() {
  draggedProviderId.value = null;
  dropTargetProviderId.value = null;
}

function onProviderDrop(event: DragEvent, targetId: string) {
  event.preventDefault();
  const sourceId = draggedProviderId.value ?? event.dataTransfer?.getData("text/plain") ?? "";
  onProviderDragEnd();
  if (!sourceId || sourceId === targetId) return;
  const ids = props.aiSettingsForm.providers.map((provider) => provider.id);
  const fromIndex = ids.indexOf(sourceId);
  const toIndex = ids.indexOf(targetId);
  if (fromIndex < 0 || toIndex < 0) return;
  const next = ids.slice();
  next.splice(fromIndex, 1);
  const insertAt = dropProviderPosition.value === "before" ? toIndex : toIndex + 1;
  next.splice(insertAt > fromIndex ? insertAt - 1 : insertAt, 0, sourceId);
  emit("reorderProviders", next);
}

const { getAvatarStyle, getProviderIconUrl, showProviderIcon, onProviderIconError } = useProviderIcons();
</script>

<template>
  <section class="settings-section ai-provider-v2">
    <!-- 列表态：服务商总览 -->
    <template v-if="!activeAiProvider">
      <div class="provider-list-header">
        <div>
          <h3>{{ t("settings.ai.title") }}</h3>
          <p class="provider-list-subtitle">{{ t("settings.ai.listSubtitle") }}</p>
        </div>
        <button type="button" class="btn-primary provider-add-trigger" @click="showCatalogModal = true">
          <Plus :size="16" aria-hidden="true" />
          <span>{{ t("settings.ai.addProvider") }}</span>
        </button>
      </div>

      <div class="provider-list-card">
        <div class="provider-search-bar">
          <Search :size="15" class="provider-search-icon" aria-hidden="true" />
          <input
            v-model="providerSearch"
            type="search"
            class="provider-search-input"
            :placeholder="t('settings.ai.searchPlaceholder')"
            :aria-label="t('settings.ai.searchPlaceholder')"
          />
          <button
            v-if="providerSearch"
            type="button"
            class="provider-search-clear"
            :aria-label="t('settings.ai.clearSearch')"
            @click="providerSearch = ''"
          >
            <X :size="14" aria-hidden="true" />
          </button>
        </div>

        <div class="provider-rows" role="list">
          <div
            v-for="provider in filteredProviders"
            :key="provider.id"
            role="listitem"
            class="provider-row"
            :class="{
              disabled: !provider.enabled,
              dragging: draggedProviderId === provider.id,
              'drop-before': dropTargetProviderId === provider.id && dropProviderPosition === 'before',
              'drop-after': dropTargetProviderId === provider.id && dropProviderPosition === 'after'
            }"
            draggable="true"
            @dragstart="onProviderDragStart($event, provider.id)"
            @dragover="onProviderDragOver($event, provider.id)"
            @dragleave="onProviderDragLeave(provider.id)"
            @drop="onProviderDrop($event, provider.id)"
            @dragend="onProviderDragEnd"
            @click="emit('selectAiProvider', provider.id)"
          >
            <div class="provider-row-left">
              <span class="provider-row-drag" :title="t('settings.ai.dragToSort')" aria-hidden="true" @click.stop>
                <GripVertical :size="15" />
              </span>
              <!-- 复用原生 .provider-avatar（品牌渐变底 + 白色图标） -->
              <span class="provider-avatar" :style="getAvatarStyle(provider)">
                <img
                  v-if="showProviderIcon(provider)"
                  :src="getProviderIconUrl(provider)!"
                  :alt="provider.name"
                  width="22"
                  height="22"
                  @error="onProviderIconError(provider)"
                />
                <span v-else>{{ (provider.name || "A").slice(0, 1).toUpperCase() }}</span>
              </span>
              <div class="provider-row-meta">
                <div class="provider-row-title-line">
                  <strong>{{ provider.name }}</strong>
                  <span class="provider-protocol-pill">{{ apiFormatLabels[provider.apiFormat] }}</span>
                  <span
                    class="provider-key-pill"
                    :class="{ configured: provider.apiKeySet || Boolean(provider.apiKey) }"
                  >
                    {{
                      provider.apiKeySet || provider.apiKey
                        ? t("settings.ai.apiKeySetText")
                        : t("settings.ai.apiKeyNotSet")
                    }}
                  </span>
                </div>
                <small class="provider-row-url">{{ provider.baseUrl }}</small>
              </div>
            </div>

            <div class="provider-row-right">
              <span class="provider-model-count">{{
                t("settings.ai.modelCount", { count: provider.models.length })
              }}</span>
              <button
                type="button"
                role="switch"
                :aria-checked="provider.enabled"
                :aria-label="`${provider.name} ${t('settings.ai.enableStatus')}`"
                class="switch-toggle"
                :class="{ active: provider.enabled }"
                @click.stop="toggleProviderFromList(provider)"
              >
                <div></div>
              </button>
              <button
                v-if="aiSettingsForm.providers.length > 1"
                type="button"
                class="provider-row-delete"
                :title="t('settings.ai.delete')"
                :aria-label="`${t('settings.ai.delete')} ${provider.name}`"
                @click.stop="emit('removeAiProvider', provider.id)"
              >
                <Trash2 :size="15" aria-hidden="true" />
              </button>
              <ChevronRight :size="16" class="provider-row-chevron" aria-hidden="true" />
            </div>
          </div>

          <div v-if="!filteredProviders.length" class="provider-list-empty">
            <p>{{ t("settings.ai.emptyFiltered") }}</p>
            <button v-if="providerSearch" type="button" class="btn-secondary" @click="providerSearch = ''">
              {{ t("settings.ai.clearSearch") }}
            </button>
          </div>
        </div>
      </div>
    </template>

    <!-- 详情态：顶部综合卡片 + 分段 Tab + 底部保存栏 -->
    <template v-else>
      <div class="provider-detail-header-card">
        <div class="provider-detail-identity">
          <button
            type="button"
            class="provider-back-btn"
            :aria-label="t('settings.ai.backToList')"
            @click="emit('selectAiProvider', '')"
          >
            <ArrowLeft :size="15" aria-hidden="true" />
            <span>{{ t("settings.ai.backToList") }}</span>
          </button>

          <div class="provider-identity-main">
            <span class="provider-avatar large" :style="getAvatarStyle(activeAiProvider)">
              <img
                v-if="showProviderIcon(activeAiProvider)"
                :src="getProviderIconUrl(activeAiProvider)!"
                :alt="activeAiProvider.name"
                width="30"
                height="30"
                @error="onProviderIconError(activeAiProvider)"
              />
              <span v-else>{{ (activeAiProvider.name || "A").slice(0, 1).toUpperCase() }}</span>
            </span>
            <div class="provider-identity-text">
              <h3>{{ activeAiProvider.name }}</h3>
              <span
                >{{ apiFormatLabels[activeAiProvider.apiFormat] }} ·
                {{ t("settings.ai.modelCount", { count: activeAiProvider.models.length }) }}</span
              >
            </div>
          </div>

          <div class="provider-detail-controls">
            <div class="provider-switcher" @click.stop>
              <button
                type="button"
                class="provider-switcher-trigger"
                :aria-expanded="providerDropdownOpen"
                @click="providerDropdownOpen = !providerDropdownOpen"
              >
                <span class="provider-avatar mini" :style="getAvatarStyle(activeAiProvider)">
                  <img
                    v-if="showProviderIcon(activeAiProvider)"
                    :src="getProviderIconUrl(activeAiProvider)!"
                    alt=""
                    width="14"
                    height="14"
                    @error="onProviderIconError(activeAiProvider)"
                  />
                  <span v-else>{{ (activeAiProvider.name || "A").slice(0, 1).toUpperCase() }}</span>
                </span>
                <span>{{ activeAiProvider.name }}</span>
                <ChevronDown :size="14" aria-hidden="true" />
              </button>
              <div v-if="providerDropdownOpen" class="provider-switcher-menu" role="listbox">
                <button
                  v-for="p in aiSettingsForm.providers"
                  :key="p.id"
                  type="button"
                  role="option"
                  class="provider-switcher-option"
                  :class="{ active: p.id === activeAiProvider.id }"
                  :aria-selected="p.id === activeAiProvider.id"
                  @click="handleDropdownSelect(p.id)"
                >
                  <span class="provider-switcher-option-left">
                    <span class="provider-avatar mini" :style="getAvatarStyle(p)">
                      <img
                        v-if="showProviderIcon(p)"
                        :src="getProviderIconUrl(p)!"
                        alt=""
                        width="14"
                        height="14"
                        @error="onProviderIconError(p)"
                      />
                      <span v-else>{{ (p.name || "A").slice(0, 1).toUpperCase() }}</span>
                    </span>
                    <span>{{ p.name }}</span>
                  </span>
                  <Check v-if="p.id === activeAiProvider.id" :size="14" aria-hidden="true" />
                </button>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              :aria-checked="activeAiProvider.enabled"
              :aria-label="t('settings.ai.enableStatus')"
              class="switch-toggle"
              :class="{ active: activeAiProvider.enabled }"
              @click="activeAiProvider.enabled = !activeAiProvider.enabled"
            >
              <div></div>
            </button>
          </div>
        </div>

        <nav class="provider-detail-tabs" role="tablist" aria-label="服务商配置分页">
          <button
            type="button"
            role="tab"
            class="provider-detail-tab"
            :class="{ active: activeDetailTab === 'connections' }"
            :aria-selected="activeDetailTab === 'connections'"
            @click="activeDetailTab = 'connections'"
          >
            <PlugZap :size="15" aria-hidden="true" />
            <span>{{ t("settings.ai.tabConnections") }}</span>
          </button>
          <button
            type="button"
            role="tab"
            class="provider-detail-tab"
            :class="{ active: activeDetailTab === 'models' }"
            :aria-selected="activeDetailTab === 'models'"
            @click="activeDetailTab = 'models'"
          >
            <Layers :size="15" aria-hidden="true" />
            <span>{{ t("settings.ai.tabModels") }} ({{ activeAiProvider.models.length }})</span>
          </button>
        </nav>
      </div>

      <!-- Tab 1：连接与参数（已移除 Temperature，默认走服务商默认） -->
      <div v-if="activeDetailTab === 'connections'" class="grand-panel settings-form provider-panel-card">
        <div class="ai-form-grid">
          <label>
            <span>{{ t("settings.ai.providerName") }}</span>
            <input v-model="activeAiProvider.name" placeholder="DeepSeek" />
          </label>

          <label>
            <span>{{ t("settings.ai.apiFormat") }}</span>
            <div class="select-field">
              <select v-model="activeAiProvider.apiFormat">
                <option value="openai">{{ apiFormatLabels.openai }}</option>
                <option value="anthropic">{{ apiFormatLabels.anthropic }}</option>
              </select>
              <ChevronDown :size="16" aria-hidden="true" />
            </div>
          </label>
        </div>

        <label>
          <span>{{ t("settings.ai.baseUrl") }}</span>
          <input
            v-model="activeAiProvider.baseUrl"
            :placeholder="
              activeAiProvider.apiFormat === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.deepseek.com'
            "
          />
        </label>

        <div class="provider-apikey-field-group">
          <div class="provider-apikey-head">
            <span class="provider-field-label">{{ t("settings.ai.apiKey") }}</span>
            <span v-if="activeAiProvider.apiKeySet" class="provider-key-pill configured">
              <Key :size="11" aria-hidden="true" />
              <span>{{ t("settings.ai.apiKeySetText") }} ({{ activeAiProvider.apiKeyPreview }})</span>
            </span>
          </div>

          <div class="provider-apikey-row">
            <!-- 严格复用原生 .api-key-field / .api-key-actions 样式 -->
            <div class="api-key-field">
              <input
                v-if="activeAiProvider.apiKeySet && !isApiKeyRevealed(activeAiProvider.id)"
                type="text"
                :value="'•'.repeat(Math.max(activeAiProvider.apiKeyPreview.length || 12, 12))"
                readonly
                tabindex="-1"
                class="api-key-mask"
              />
              <input
                v-else-if="revealingApiKeyProviderIds.has(activeAiProvider.id)"
                type="text"
                :value="t('settings.ai.loading')"
                readonly
                tabindex="-1"
              />
              <input
                v-else-if="isApiKeyRevealed(activeAiProvider.id)"
                v-model="revealedApiKeys[activeAiProvider.id]"
                type="text"
                :placeholder="t('settings.ai.enterNewKey')"
                autocomplete="off"
              />
              <input
                v-else
                v-model="activeAiProvider.apiKey"
                :type="showApiKey ? 'text' : 'password'"
                :placeholder="t('settings.ai.enterKey')"
                autocomplete="off"
              />

              <div class="api-key-actions">
                <button
                  v-if="activeAiProvider.apiKeySet && !isApiKeyRevealed(activeAiProvider.id)"
                  type="button"
                  :disabled="revealingApiKeyProviderIds.has(activeAiProvider.id)"
                  :title="t('settings.ai.unlockKey')"
                  :aria-label="t('settings.ai.unlockKey')"
                  @click="emit('toggleRevealApiKey', activeAiProvider.id)"
                >
                  <Loader2
                    v-if="revealingApiKeyProviderIds.has(activeAiProvider.id)"
                    class="spin"
                    :size="14"
                    aria-hidden="true"
                  />
                  <Eye v-else :size="16" aria-hidden="true" />
                </button>
                <button
                  v-else-if="activeAiProvider.apiKeySet"
                  type="button"
                  :title="t('settings.ai.lockKey')"
                  :aria-label="t('settings.ai.lockKey')"
                  @click="emit('toggleRevealApiKey', activeAiProvider.id)"
                >
                  <EyeOff :size="16" aria-hidden="true" />
                </button>
                <button
                  v-else
                  type="button"
                  :title="showApiKey ? t('settings.ai.lockKey') : t('settings.ai.unlockKey')"
                  :aria-label="showApiKey ? t('settings.ai.lockKey') : t('settings.ai.unlockKey')"
                  @click="showApiKey = !showApiKey"
                >
                  <EyeOff v-if="showApiKey" :size="16" aria-hidden="true" />
                  <Eye v-else :size="16" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  :title="t('settings.ai.copy')"
                  :aria-label="t('settings.ai.copy')"
                  @click="emit('copyApiKeyValue', activeAiProvider)"
                >
                  <Copy :size="16" aria-hidden="true" />
                </button>
              </div>
            </div>

            <button
              type="button"
              class="btn-secondary provider-test-btn"
              :disabled="testStatus === 'testing' || !activeAiProvider.models.length"
              @click="emit('testProviderConnection')"
            >
              <Loader2 v-if="testStatus === 'testing'" :size="15" class="spin" aria-hidden="true" />
              <Activity v-else :size="15" aria-hidden="true" />
              <span>{{ testStatus === "testing" ? t("settings.ai.testing") : t("settings.ai.testConnection") }}</span>
            </button>
          </div>

          <div
            v-if="testStatus === 'success' || testStatus === 'failed'"
            class="provider-test-banner"
            :class="testStatus === 'success' ? 'model-test-result-success' : 'model-test-result-failed'"
          >
            <Check v-if="testStatus === 'success'" :size="14" aria-hidden="true" />
            <X v-else :size="14" aria-hidden="true" />
            <span>{{ testMessage }}</span>
          </div>
        </div>
      </div>

      <!-- Tab 2：模型管理（完全复用原版 .ai-model-header / .ai-model-row 等经过打磨的样式类） -->
      <div v-else class="grand-panel provider-panel-card">
        <div class="ai-model-header">
          <div>
            <h4>{{ t("settings.ai.modelList") }}</h4>
            <p class="provider-models-desc">{{ t("settings.ai.modelListDesc") }}</p>
          </div>
          <button type="button" class="outline-btn" @click="emit('openAddAiModelModal')">
            <Plus :size="14" aria-hidden="true" />
            <span>{{ t("settings.ai.addModel") }}</span>
          </button>
        </div>

        <div class="ai-model-list">
          <div
            v-for="(model, index) in activeAiProvider.models"
            :key="model.id"
            class="ai-model-row"
            :class="{ active: index === 0 }"
            draggable="true"
            @dragstart="emit('modelDragStart', index)"
            @dragenter="emit('modelDragEnter', index)"
            @dragend="emit('modelDragEnd')"
            @dragover.prevent
          >
            <div class="ai-model-row-main">
              <div class="drag-handle" :title="t('settings.ai.dragToSort')" aria-hidden="true">
                <GripVertical :size="16" />
              </div>
              <div class="ai-model-info">
                <div class="ai-model-name-row">
                  <span class="ai-model-name">{{ model.name }}</span>
                  <span v-if="index === 0" class="default-model-badge">{{ t("settings.ai.default") }}</span>
                  <span v-if="model.supportsVision" class="vision-model-badge">{{ t("settings.ai.vision") }}</span>
                </div>
                <div class="ai-model-tokens">
                  <span
                    >{{ t("settings.ai.contextPrefix") }}{{ model.maxTokens.toLocaleString()
                    }}{{ t("settings.ai.tokenSuffix") }}</span
                  >
                </div>
              </div>

              <div class="ai-model-actions">
                <button
                  type="button"
                  class="btn-model-icon"
                  :disabled="testingModelId === model.id"
                  :title="t('settings.ai.testConnection')"
                  :aria-label="`${t('settings.ai.testConnection')} ${model.name}`"
                  @click="emit('testModel', activeAiProvider, model)"
                >
                  <Loader2 v-if="testingModelId === model.id" class="spin" :size="14" aria-hidden="true" />
                  <Activity v-else :size="14" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="btn-model-icon"
                  :title="t('settings.ai.edit')"
                  :aria-label="`${t('settings.ai.edit')} ${model.name}`"
                  @click="emit('openEditAiModelModal', model)"
                >
                  <Edit2 :size="14" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="btn-model-icon btn-model-icon-danger"
                  :disabled="activeAiProvider.models.length <= 1"
                  :title="t('settings.ai.delete')"
                  :aria-label="`${t('settings.ai.delete')} ${model.name}`"
                  @click="emit('removeAiModel', activeAiProvider, model.id)"
                >
                  <Trash2 :size="14" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div
              v-if="modelTestResults[model.id]"
              class="model-test-result"
              :class="
                modelTestResults[model.id].status === 'success'
                  ? 'model-test-result-success'
                  : 'model-test-result-failed'
              "
            >
              <Check v-if="modelTestResults[model.id].status === 'success'" :size="14" aria-hidden="true" />
              <X v-else :size="14" aria-hidden="true" />
              <span>{{ modelTestResults[model.id].message }}</span>
              <button
                type="button"
                :title="t('settings.ai.close')"
                :aria-label="t('common.close')"
                @click="emit('clearModelTestResult', model.id)"
              >
                <X :size="12" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div v-if="!activeAiProvider.models.length" class="provider-list-empty">
            <Sparkles :size="20" aria-hidden="true" />
            <span>{{ t("settings.ai.emptyModels") }}</span>
          </div>
        </div>
      </div>

      <!-- 底部保存栏 -->
      <div class="provider-save-bar">
        <span class="provider-last-saved">{{ t("settings.ai.lastSaved") }}{{ lastSavedTime }}</span>
        <div class="provider-save-actions">
          <button
            v-if="aiSettingsForm.providers.length > 1"
            type="button"
            class="btn-secondary provider-delete-footer-btn"
            @click="emit('removeAiProvider', activeAiProvider.id)"
          >
            <Trash2 :size="15" aria-hidden="true" />
            <span>{{ t("settings.ai.deleteProvider") }}</span>
          </button>
          <button type="button" class="btn-secondary" @click="emit('loadAiSettings')">
            <RotateCcw :size="15" aria-hidden="true" />
            <span>{{ t("settings.ai.reset") }}</span>
          </button>
          <button type="button" class="btn-primary" :disabled="isAiSettingsSaving" @click="emit('saveAiSettings')">
            <Loader2 v-if="isAiSettingsSaving" class="spin" :size="16" aria-hidden="true" />
            <Save v-else :size="16" aria-hidden="true" />
            <span>{{ t("settings.ai.saveConfig") }}</span>
          </button>
        </div>
      </div>
    </template>

    <ProviderCatalogModal
      :visible="showCatalogModal"
      :added-provider-ids="addedProviderIds"
      @select="handleSelectPreset"
      @close="showCatalogModal = false"
    />
  </section>
</template>
