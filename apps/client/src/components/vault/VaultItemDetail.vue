<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { Check, Copy, Edit3, ExternalLink, Eye, EyeOff, ShieldCheck, Trash2 } from "@lucide/vue";
import { useVault } from "../../composables/useVault";
import type { VaultItemDetail, VaultItemSummary } from "../../types";
import { ClipboardUnavailableError, copyToClipboard } from "../../utils/clipboard";
import { toSafeHttpUrl } from "../../utils/safeUrl";
import VaultServiceIcon from "./VaultServiceIcon.vue";

interface DetailFieldItem {
  id: string;
  label: string;
  value: string;
  sensitive: boolean;
  copyTitle: string;
  kind?: "text" | "url";
}

const { fetchDetail, isUnlocked } = useVault();

const props = defineProps<{
  item: VaultItemSummary;
}>();

const emit = defineEmits<{
  (e: "edit", id: string): void;
  (e: "delete", id: string): void;
  (e: "copy-toast", msg: string): void;
}>();

const { t, locale, te } = useI18n();

let active = true;
onUnmounted(() => {
  active = false;
  detailData.value = null;
});
onMounted(loadDetail);

const detailData = ref<VaultItemDetail | null>(null);
const loadingDetail = ref(false);
const visibleFields = ref<Record<string, boolean>>({});
const copiedFields = ref<Record<string, boolean>>({});

const displayTitle = computed(() => props.item.title || props.item.serviceName);

const categoryLabel = computed(() => {
  const key = `vault.categories.${props.item.category}`;
  return te(key) ? t(key) : props.item.category;
});

/**
 * 将所有凭据字段统一收敛为结构化列表，避免模板内为不同凭据类型重复编写行操作逻辑
 */
const displayFields = computed<DetailFieldItem[]>(() => {
  const p = detailData.value?.payload;
  if (!p) return [];

  const list: DetailFieldItem[] = [];
  if (p.apiKey) {
    list.push({
      id: "apiKey",
      label: t("vault.apiKey"),
      value: p.apiKey,
      sensitive: true,
      copyTitle: t("vault.copyKey")
    });
  }
  if (p.secretId) {
    list.push({
      id: "secretId",
      label: t("vault.secretId"),
      value: p.secretId,
      sensitive: false,
      copyTitle: t("resourceLibrary.copyId")
    });
  }
  if (p.secretKey) {
    list.push({
      id: "secretKey",
      label: t("vault.secretKey"),
      value: p.secretKey,
      sensitive: true,
      copyTitle: t("resourceLibrary.copySecret")
    });
  }
  if (p.username) {
    list.push({
      id: "username",
      label: t("vault.username"),
      value: p.username,
      sensitive: false,
      copyTitle: t("resourceLibrary.copyUsername")
    });
  }
  if (p.password) {
    list.push({
      id: "password",
      label: t("vault.password"),
      value: p.password,
      sensitive: true,
      copyTitle: t("resourceLibrary.copyPassword")
    });
  }
  if (p.websiteUrl) {
    list.push({
      id: "websiteUrl",
      label: t("vault.websiteUrl"),
      value: p.websiteUrl,
      sensitive: false,
      copyTitle: t("vault.websiteUrl"),
      kind: "url"
    });
  }
  for (const [idx, cf] of (p.customFields || []).entries()) {
    if (!cf.key && !cf.value) continue;
    list.push({
      id: `cf_${idx}`,
      label: cf.key || t("vault.fieldName"),
      value: cf.value || "",
      sensitive: cf.type !== "text",
      copyTitle: t("resourceLibrary.copyField", { field: cf.key || "" })
    });
  }
  return list;
});

const sensitiveFields = computed(() => displayFields.value.filter((field) => field.sensitive));

const areAllRevealed = computed(
  () =>
    sensitiveFields.value.length > 0 && sensitiveFields.value.every((field) => Boolean(visibleFields.value[field.id]))
);

function toggleVisibility(fieldId: string) {
  visibleFields.value[fieldId] = !visibleFields.value[fieldId];
}

function toggleAllVisibility() {
  const nextState = !areAllRevealed.value;
  for (const field of sensitiveFields.value) {
    visibleFields.value[field.id] = nextState;
  }
}

function formatDate(raw?: string): string {
  if (!raw) return "-";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat(locale.value, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

function isSafeHttpUrl(url: string): boolean {
  // 统一走安全地址工具：只放行 http/https，其余协议一律当作不安全。
  return Boolean(toSafeHttpUrl(url));
}

async function loadDetail() {
  loadingDetail.value = true;
  try {
    const detail = await fetchDetail(props.item.id);
    if (active && isUnlocked.value) detailData.value = detail;
  } catch (e: any) {
    if (active) emit("copy-toast", e.message || t("common.error"));
  } finally {
    loadingDetail.value = false;
  }
}

async function copyText(text: string | undefined, fieldName: string, toastMsg: string) {
  if (!text || !isUnlocked.value || !active) return;
  try {
    await copyToClipboard(text);
    copiedFields.value[fieldName] = true;
    emit("copy-toast", toastMsg);
    setTimeout(() => {
      copiedFields.value[fieldName] = false;
    }, 2000);
  } catch (e: any) {
    emit(
      "copy-toast",
      e instanceof ClipboardUnavailableError ? t("common.copyFailed") : e?.message || t("common.copyFailed")
    );
  }
}
</script>

<template>
  <div class="vault-detail-view">
    <header class="vault-detail-header">
      <div class="vault-detail-service">
        <VaultServiceIcon :icon-url="item.iconUrl" :name="displayTitle" size="lg" />
        <div class="vault-detail-meta">
          <div class="vault-detail-title-row">
            <h2>{{ displayTitle }}</h2>
            <span class="library-tag-pill blue">{{ t(`vault.types.${item.credentialType}`) }}</span>
          </div>
          <p v-if="item.title && item.title !== item.serviceName" class="vault-detail-service-name">
            {{ item.serviceName }}
          </p>
        </div>
      </div>

      <div class="library-header-actions">
        <button
          v-if="sensitiveFields.length > 1"
          type="button"
          class="library-button"
          :aria-pressed="areAllRevealed"
          @click="toggleAllVisibility"
        >
          <EyeOff v-if="areAllRevealed" :size="14" aria-hidden="true" />
          <Eye v-else :size="14" aria-hidden="true" />
          <span>{{ areAllRevealed ? t("vault.hideAll") : t("vault.showAll") }}</span>
        </button>
        <button type="button" class="library-button" :title="t('common.edit')" @click="$emit('edit', item.id)">
          <Edit3 :size="14" aria-hidden="true" />
          <span>{{ t("common.edit") }}</span>
        </button>
        <button
          type="button"
          class="library-button danger"
          :title="t('common.delete')"
          :aria-label="t('common.delete')"
          @click="$emit('delete', item.id)"
        >
          <Trash2 :size="14" aria-hidden="true" />
        </button>
      </div>
    </header>

    <div v-if="loadingDetail" class="vault-detail-loading">
      <p>{{ t("auth.checkingStatus") }}</p>
    </div>

    <div v-else-if="detailData" class="vault-detail-body">
      <section class="vault-fields-column">
        <div v-if="displayFields.length" class="vault-fields-group">
          <div v-for="field in displayFields" :key="field.id" class="vault-field-row">
            <span class="vault-field-label">{{ field.label }}</span>
            <div class="vault-field-value-wrap">
              <a
                v-if="field.kind === 'url' && isSafeHttpUrl(field.value)"
                :href="toSafeHttpUrl(field.value)"
                target="_blank"
                rel="noopener noreferrer"
                class="vault-link-val"
              >
                <span>{{ field.value }}</span>
                <ExternalLink :size="13" aria-hidden="true" />
              </a>
              <span
                v-else
                class="vault-masked-val"
                :class="{ 'is-masked': field.sensitive && !visibleFields[field.id] }"
              >
                {{ !field.sensitive || visibleFields[field.id] ? field.value || "-" : "••••••••••••••••" }}
              </span>

              <div class="vault-field-actions">
                <button
                  v-if="field.sensitive"
                  type="button"
                  class="vault-action-pill"
                  :aria-pressed="Boolean(visibleFields[field.id])"
                  :aria-label="`${visibleFields[field.id] ? t('vault.hideField') : t('vault.showField')} ${field.label}`"
                  @click="toggleVisibility(field.id)"
                >
                  <EyeOff v-if="visibleFields[field.id]" :size="13" aria-hidden="true" />
                  <Eye v-else :size="13" aria-hidden="true" />
                  <span>{{ visibleFields[field.id] ? t("vault.hideField") : t("vault.showField") }}</span>
                </button>
                <button
                  v-if="field.value"
                  type="button"
                  class="vault-action-pill"
                  :class="{ 'is-copied': copiedFields[field.id] }"
                  :aria-label="field.copyTitle"
                  @click="copyText(field.value, field.id, t('vault.copySuccess'))"
                >
                  <Check v-if="copiedFields[field.id]" :size="13" aria-hidden="true" />
                  <Copy v-else :size="13" aria-hidden="true" />
                  <span>{{ copiedFields[field.id] ? t("resourceLibrary.copied") : t("vault.copyBtn") }}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- 右侧概览与备注栏：平衡大工作台的横向空间分配 -->
      <aside class="vault-meta-aside">
        <div class="vault-overview-card">
          <div class="vault-overview-head">
            <h3>{{ t("vault.metaTitle") }}</h3>
            <span class="vault-count-badge">{{ t("vault.fieldsCount", { count: displayFields.length }) }}</span>
          </div>
          <dl class="vault-meta-list">
            <div class="vault-meta-row">
              <dt>{{ t("vault.category") }}</dt>
              <dd>{{ categoryLabel }}</dd>
            </div>
            <div class="vault-meta-row">
              <dt>{{ t("vault.credentialType") }}</dt>
              <dd>{{ t(`vault.types.${item.credentialType}`) }}</dd>
            </div>
            <div class="vault-meta-row">
              <dt>{{ t("vault.updatedAt") }}</dt>
              <dd>{{ formatDate(item.updatedAt) }}</dd>
            </div>
            <div class="vault-meta-row">
              <dt>{{ t("vault.createdAt") }}</dt>
              <dd>{{ formatDate(item.createdAt) }}</dd>
            </div>
          </dl>

          <div v-if="item.tags?.length" class="vault-tags-block">
            <span class="vault-tags-label">{{ t("vault.tagsLabel") }}</span>
            <div class="vault-tags-list">
              <span v-for="tag in item.tags" :key="tag" class="library-tag-pill">#{{ tag }}</span>
            </div>
          </div>
        </div>

        <div v-if="detailData.payload?.notes" class="vault-notes-card">
          <span class="vault-notes-title">{{ t("vault.notes") }}</span>
          <p class="vault-notes-content">{{ detailData.payload?.notes }}</p>
        </div>

        <div class="vault-security-banner">
          <ShieldCheck :size="15" aria-hidden="true" />
          <span>{{ t("vault.securityNote") }}</span>
        </div>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.vault-detail-view {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 24px;
  width: 100%;
  max-width: 1120px;
  margin: 0 auto;
}

.vault-detail-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--border-subtle);
}

.vault-detail-service {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.vault-detail-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.vault-detail-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.vault-detail-title-row h2 {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  color: var(--text-primary);
  letter-spacing: -0.01em;
}

.vault-detail-service-name {
  margin: 0;
  font-size: 13px;
  color: var(--text-secondary);
}

.vault-detail-loading {
  padding: 48px 20px;
  text-align: center;
  color: var(--text-secondary);
}

/* 默认安全单栏堆叠，在大视口 / 宽容器下自动切换为左主字段 + 右属性概览 */
.vault-detail-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 20px;
  align-items: start;
}

@media (min-width: 1200px) {
  .vault-detail-body {
    grid-template-columns: minmax(0, 1fr) 310px;
  }
}

@supports (container-type: inline-size) {
  @media (min-width: 1200px) {
    .vault-detail-body {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  @container (min-width: 800px) {
    .vault-detail-body {
      grid-template-columns: minmax(0, 1fr) 310px;
    }
  }
}

.vault-fields-column {
  min-width: 0;
}

.vault-fields-group {
  display: flex;
  flex-direction: column;
  background: rgba(255, 255, 255, 0.028);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  overflow: hidden;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.16);
}

:root.light-theme .vault-fields-group {
  background: #ffffff;
  border-color: rgba(0, 0, 0, 0.08);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.04);
}

.vault-field-row {
  display: grid;
  grid-template-columns: minmax(112px, 148px) minmax(0, 1fr);
  align-items: center;
  gap: 16px;
  padding: 14px 18px;
  border-bottom: 1px solid var(--border-subtle);
  transition: background var(--transition-fast);
}

.vault-field-row:hover {
  background: rgba(255, 255, 255, 0.025);
}

:root.light-theme .vault-field-row:hover {
  background: rgba(0, 0, 0, 0.02);
}

.vault-field-row:last-child {
  border-bottom: none;
}

@container (max-width: 520px) {
  .vault-field-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }
}

.vault-field-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}

.vault-field-value-wrap {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
}

.vault-masked-val {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 13.5px;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  letter-spacing: 0.01em;
}

.vault-masked-val.is-masked {
  color: var(--text-secondary);
  letter-spacing: 0.08em;
}

.vault-link-val {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--accent-primary);
  text-decoration: none;
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.vault-link-val:hover {
  text-decoration: underline;
}

.vault-field-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.vault-action-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 28px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.04);
  color: var(--text-secondary);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: all var(--transition-fast);
}

:root.light-theme .vault-action-pill {
  background: rgba(0, 0, 0, 0.035);
}

.vault-action-pill:hover {
  background: var(--bg-surface-hover);
  border-color: var(--border-strong);
  color: var(--text-primary);
}

.vault-action-pill[aria-pressed="true"] {
  border-color: rgba(10, 132, 255, 0.35);
  background: rgba(10, 132, 255, 0.12);
  color: var(--accent-primary);
}

.vault-action-pill.is-copied {
  border-color: rgba(48, 209, 88, 0.4);
  background: rgba(48, 209, 88, 0.12);
  color: #30d158;
}

.vault-meta-aside {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.vault-overview-card {
  padding: 16px 18px;
  border-radius: var(--radius-md);
  background: rgba(255, 255, 255, 0.025);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 14px;
}

:root.light-theme .vault-overview-card {
  background: #ffffff;
  border-color: rgba(0, 0, 0, 0.08);
}

.vault-overview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.vault-overview-head h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.vault-count-badge {
  font-size: 11.5px;
  color: var(--text-secondary);
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-full);
  padding: 2px 8px;
}

:root.light-theme .vault-count-badge {
  background: rgba(0, 0, 0, 0.04);
}

.vault-meta-list {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.vault-meta-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-size: 12.5px;
}

.vault-meta-row dt {
  color: var(--text-secondary);
  flex-shrink: 0;
}

.vault-meta-row dd {
  margin: 0;
  color: var(--text-primary);
  text-align: right;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.vault-tags-block {
  padding-top: 12px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.vault-tags-label {
  font-size: 12px;
  color: var(--text-secondary);
}

.vault-tags-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.vault-notes-card {
  padding: 16px 18px;
  border-radius: var(--radius-md);
  background: rgba(255, 255, 255, 0.025);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

:root.light-theme .vault-notes-card {
  background: #ffffff;
  border-color: rgba(0, 0, 0, 0.08);
}

.vault-notes-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.vault-notes-content {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-secondary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.vault-security-banner {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 12px 14px;
  border-radius: var(--radius-sm);
  border: 1px dashed var(--border-subtle);
  color: var(--text-tertiary);
  font-size: 12px;
  line-height: 1.5;
}

.vault-security-banner svg {
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--accent-primary);
}
</style>
