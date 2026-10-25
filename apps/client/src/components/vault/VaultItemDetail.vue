<script setup lang="ts">
import { ref, onMounted, onUnmounted } from "vue";
import { useI18n } from "vue-i18n";
import { Check, Copy, Edit3, ExternalLink, Eye, EyeOff, Key, Lock, Shield, Trash2, User } from "@lucide/vue";
import { useVault } from "../../composables/useVault";
import type { VaultItemDetail, VaultItemSummary } from "../../types";
import { ClipboardUnavailableError, copyToClipboard } from "../../utils/clipboard";

const { fetchDetail, isUnlocked } = useVault();

const props = defineProps<{
  item: VaultItemSummary;
}>();

const emit = defineEmits<{
  (e: "edit", id: string): void;
  (e: "delete", id: string): void;
  (e: "copy-toast", msg: string): void;
}>();

const { t } = useI18n();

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

function toggleVisibility(field: string) {
  visibleFields.value[field] = !visibleFields.value[field];
}

async function loadDetail() {
  loadingDetail.value = true;
  try {
    const detail = await fetchDetail(props.item.id);
    if (active && isUnlocked.value) detailData.value = detail;
  } catch (e: any) {
    if (active) emit("copy-toast", e.message || "获取详情失败");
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
    <!-- Header -->
    <header class="vault-detail-header">
      <div class="vault-detail-service">
        <div class="vault-detail-icon">
          <img v-if="item.iconUrl" :src="item.iconUrl" alt="" />
          <Shield v-else-if="item.credentialType === 'api_key'" :size="24" />
          <Key v-else-if="item.credentialType === 'secret_pair'" :size="24" />
          <User v-else-if="item.credentialType === 'user_password'" :size="24" />
          <Lock v-else :size="24" />
        </div>
        <div class="vault-detail-meta">
          <div class="vault-detail-title-row">
            <h2>{{ item.title || item.serviceName }}</h2>
            <span class="library-tag-pill blue">{{ t(`vault.types.${item.credentialType}`) }}</span>
          </div>
          <p v-if="item.title && item.title !== item.serviceName" class="vault-detail-service-name">
            {{ item.serviceName }}
          </p>
        </div>
      </div>

      <div class="library-header-actions">
        <button type="button" class="library-button" :title="t('common.edit')" @click="$emit('edit', item.id)">
          <Edit3 :size="14" />
          <span>{{ t("common.edit") }}</span>
        </button>
        <button
          type="button"
          class="library-button danger"
          :title="t('common.delete')"
          @click="$emit('delete', item.id)"
        >
          <Trash2 :size="14" />
        </button>
      </div>
    </header>

    <div v-if="loadingDetail" class="vault-detail-loading">
      <p>{{ t("auth.checkingStatus") }}</p>
    </div>

    <!-- 凭据字段分组面板（1Password 风格） -->
    <div v-else-if="detailData" class="vault-detail-body">
      <div class="vault-fields-group">
        <!-- Single API Key -->
        <div v-if="detailData.payload?.apiKey" class="vault-field-row">
          <span class="vault-field-label">{{ t("vault.apiKey") }}</span>
          <div class="vault-field-value-wrap">
            <span class="vault-masked-val">{{
              visibleFields["apiKey"] ? detailData.payload?.apiKey : "••••••••••••••••••••••••"
            }}</span>
            <div class="vault-field-actions">
              <button
                type="button"
                class="vault-field-action-btn"
                :title="visibleFields['apiKey'] ? t('auth.hidePassword') : t('auth.showPassword')"
                @click="toggleVisibility('apiKey')"
              >
                <EyeOff v-if="visibleFields['apiKey']" :size="15" />
                <Eye v-else :size="15" />
              </button>
              <button
                type="button"
                class="vault-field-action-btn"
                :title="t('vault.copyKey')"
                @click="copyText(detailData.payload?.apiKey || '', 'apiKey', t('vault.copySuccess'))"
              >
                <Check v-if="copiedFields['apiKey']" :size="15" style="color: var(--accent-primary)" />
                <Copy v-else :size="15" />
              </button>
            </div>
          </div>
        </div>

        <!-- Secret Pair: ID & Key -->
        <template v-if="detailData.payload?.secretId || detailData.payload?.secretKey">
          <div v-if="detailData.payload?.secretId" class="vault-field-row">
            <span class="vault-field-label">{{ t("vault.secretId") }}</span>
            <div class="vault-field-value-wrap">
              <span class="vault-masked-val">{{ detailData.payload?.secretId }}</span>
              <div class="vault-field-actions">
                <button
                  type="button"
                  class="vault-field-action-btn"
                  :title="t('resourceLibrary.copyId')"
                  @click="copyText(detailData.payload?.secretId || '', 'secretId', t('vault.copySuccess'))"
                >
                  <Check v-if="copiedFields['secretId']" :size="15" style="color: var(--accent-primary)" />
                  <Copy v-else :size="15" />
                </button>
              </div>
            </div>
          </div>

          <div v-if="detailData.payload?.secretKey" class="vault-field-row">
            <span class="vault-field-label">{{ t("vault.secretKey") }}</span>
            <div class="vault-field-value-wrap">
              <span class="vault-masked-val">{{
                visibleFields["secretKey"] ? detailData.payload?.secretKey : "••••••••••••••••••••••••"
              }}</span>
              <div class="vault-field-actions">
                <button
                  type="button"
                  class="vault-field-action-btn"
                  :title="visibleFields['secretKey'] ? t('auth.hidePassword') : t('auth.showPassword')"
                  @click="toggleVisibility('secretKey')"
                >
                  <EyeOff v-if="visibleFields['secretKey']" :size="15" />
                  <Eye v-else :size="15" />
                </button>
                <button
                  type="button"
                  class="vault-field-action-btn"
                  :title="t('resourceLibrary.copySecret')"
                  @click="copyText(detailData.payload?.secretKey || '', 'secretKey', t('vault.copySuccess'))"
                >
                  <Check v-if="copiedFields['secretKey']" :size="15" style="color: var(--accent-primary)" />
                  <Copy v-else :size="15" />
                </button>
              </div>
            </div>
          </div>
        </template>

        <!-- Username & Password -->
        <template v-if="detailData.payload?.username || detailData.payload?.password">
          <div v-if="detailData.payload?.username" class="vault-field-row">
            <span class="vault-field-label">{{ t("vault.username") }}</span>
            <div class="vault-field-value-wrap">
              <span class="vault-masked-val">{{ detailData.payload?.username }}</span>
              <div class="vault-field-actions">
                <button
                  type="button"
                  class="vault-field-action-btn"
                  :title="t('resourceLibrary.copyUsername')"
                  @click="copyText(detailData.payload?.username || '', 'username', t('vault.copySuccess'))"
                >
                  <Check v-if="copiedFields['username']" :size="15" style="color: var(--accent-primary)" />
                  <Copy v-else :size="15" />
                </button>
              </div>
            </div>
          </div>

          <div v-if="detailData.payload?.password" class="vault-field-row">
            <span class="vault-field-label">{{ t("vault.password") }}</span>
            <div class="vault-field-value-wrap">
              <span class="vault-masked-val">{{
                visibleFields["password"] ? detailData.payload?.password : "••••••••••••••••••••••••"
              }}</span>
              <div class="vault-field-actions">
                <button
                  type="button"
                  class="vault-field-action-btn"
                  :title="visibleFields['password'] ? t('auth.hidePassword') : t('auth.showPassword')"
                  @click="toggleVisibility('password')"
                >
                  <EyeOff v-if="visibleFields['password']" :size="15" />
                  <Eye v-else :size="15" />
                </button>
                <button
                  type="button"
                  class="vault-field-action-btn"
                  :title="t('resourceLibrary.copyPassword')"
                  @click="copyText(detailData.payload?.password || '', 'password', t('vault.copySuccess'))"
                >
                  <Check v-if="copiedFields['password']" :size="15" style="color: var(--accent-primary)" />
                  <Copy v-else :size="15" />
                </button>
              </div>
            </div>
          </div>
        </template>

        <!-- Website URL -->
        <div v-if="detailData.payload?.websiteUrl" class="vault-field-row">
          <span class="vault-field-label">{{ t("vault.websiteUrl") }}</span>
          <div class="vault-field-value-wrap">
            <a :href="detailData.payload?.websiteUrl" target="_blank" rel="noopener" class="vault-link-val">
              <span>{{ detailData.payload?.websiteUrl }}</span>
              <ExternalLink :size="13" />
            </a>
          </div>
        </div>

        <!-- Custom Fields -->
        <div v-for="(cf, idx) in detailData.payload?.customFields || []" :key="idx" class="vault-field-row">
          <span class="vault-field-label">{{ cf.key }}</span>
          <div class="vault-field-value-wrap">
            <span class="vault-masked-val">
              {{ cf.type === "text" || visibleFields["cf_" + idx] ? cf.value : "••••••••••••••••••••••••" }}
            </span>
            <div class="vault-field-actions">
              <button
                v-if="cf.type !== 'text'"
                type="button"
                class="vault-field-action-btn"
                :title="visibleFields['cf_' + idx] ? t('auth.hidePassword') : t('auth.showPassword')"
                @click="toggleVisibility('cf_' + idx)"
              >
                <EyeOff v-if="visibleFields['cf_' + idx]" :size="15" />
                <Eye v-else :size="15" />
              </button>
              <button
                type="button"
                class="vault-field-action-btn"
                :title="t('resourceLibrary.copyField', { field: cf.key })"
                @click="copyText(cf.value, 'cf_' + idx, t('vault.copySuccess'))"
              >
                <Check v-if="copiedFields['cf_' + idx]" :size="15" style="color: var(--accent-primary)" />
                <Copy v-else :size="15" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Notes -->
      <div v-if="detailData.payload?.notes" class="vault-notes-card">
        <span class="vault-notes-title">{{ t("vault.notes") }}</span>
        <p class="vault-notes-content">{{ detailData.payload?.notes }}</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.vault-detail-view {
  display: flex;
  flex-direction: column;
  gap: 20px;
  width: 100%;
}

.vault-detail-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
  padding-bottom: 18px;
  border-bottom: 1px solid var(--border-subtle);
}

.vault-detail-service {
  display: flex;
  align-items: center;
  gap: 14px;
}

.vault-detail-icon {
  width: 48px;
  height: 48px;
  border-radius: var(--radius-md);
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--accent-primary);
  overflow: hidden;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
}

.vault-detail-icon img {
  width: 28px;
  height: 28px;
  object-fit: contain;
}

.vault-detail-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.vault-detail-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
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
  padding: 40px;
  text-align: center;
  color: var(--text-secondary);
}

/* 1Password 风格分组凭据容器 */
.vault-detail-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-width: 800px;
}

.vault-fields-group {
  display: flex;
  flex-direction: column;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  overflow: hidden;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.15);
}

:root.light-theme .vault-fields-group {
  background: #ffffff;
  border-color: rgba(0, 0, 0, 0.08);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.04);
}

.vault-field-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 18px;
  border-bottom: 1px solid var(--border-subtle);
}

.vault-field-row:last-child {
  border-bottom: none;
}

.vault-field-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-secondary);
  min-width: 90px;
  flex-shrink: 0;
}

.vault-field-value-wrap {
  flex: 1;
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
}

.vault-link-val:hover {
  text-decoration: underline;
}

.vault-field-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.vault-field-action-btn {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: var(--text-tertiary);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: all var(--transition-fast);
}

.vault-field-action-btn:hover {
  background: var(--bg-surface-hover);
  color: var(--text-primary);
}

/* 备注卡片 */
.vault-notes-card {
  padding: 16px 18px;
  border-radius: var(--radius-md);
  background: rgba(255, 255, 255, 0.02);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

:root.light-theme .vault-notes-card {
  background: #ffffff;
  border-color: rgba(0, 0, 0, 0.08);
}

.vault-notes-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
}

.vault-notes-content {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-primary);
  white-space: pre-wrap;
}
</style>
