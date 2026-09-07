<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { onBeforeRouteLeave } from "vue-router";
import { useI18n } from "vue-i18n";
import { Eye, EyeOff, KeyRound, Lock, Plus, Search, ShieldCheck, Unlock, X } from "@lucide/vue";
import { useVault } from "../../composables/useVault";
import VaultItemDetail from "./VaultItemDetail.vue";
import VaultItemForm from "./VaultItemForm.vue";
import type { VaultItemDetail as VaultDetailRecord, VaultItemSummary, VaultPayload } from "../../types";


const emit = defineEmits<{
  (e: "show-toast", msg: string): void;
}>();

const { t } = useI18n();

const {
  isInitialized,
  isUnlocked,
  items,
  searchInput,
  selectedCategory,
  loading,
  errorMsg,
  checkStatus,
  initialize,
  unlock,
  lock,
  reset,
  fetchDetail,
  saveItem,
  removeItem
} = useVault();

const masterPassword = ref("");
const confirmMasterPassword = ref("");
const formError = ref("");
const showPassword = ref(false);

const isEditing = ref(false);
const editingDetail = ref<VaultDetailRecord | null>(null);
const isSaving = ref(false);

const showResetConfirm = ref(false);
const loginPassword = ref("");
const resetError = ref("");

const selectedId = ref("");
const selectedItem = computed(() => items.value.find(item => item.id === selectedId.value));
const copiedField = ref("");
const copyingField = ref("");
let pageActive = true;
let copyTimer: number;
let selectionVersion = 0;
const checkingStatus = ref(true);
onMounted(async () => {
  await checkStatus();
  checkingStatus.value = false;
});
onUnmounted(() => {
  pageActive = false;
  selectionVersion++;
  editingDetail.value = null;
  window.clearTimeout(copyTimer);
});
watch(isUnlocked, (unlocked) => {
  if (!unlocked) {
    selectionVersion++;
    selectedId.value = "";
    editingDetail.value = null;
    isEditing.value = false;
    copiedField.value = "";
  }
});

function closeEditor() {
  if (isEditing.value && !confirm(t("resourceLibrary.discard"))) return;
  isEditing.value = false;
  editingDetail.value = null;
}
function closeDetail() {
  if (isEditing.value && !confirm(t("resourceLibrary.discard"))) return;
  isEditing.value = false;
  editingDetail.value = null;
  selectedId.value = "";
}
onBeforeRouteLeave(() => !isEditing.value || confirm(t("resourceLibrary.discard")));

function selectItem(item: VaultItemSummary) {
  if (isEditing.value && !confirm(t("resourceLibrary.discard"))) return;
  selectionVersion++;
  selectedId.value = item.id;
  isEditing.value = false;
  editingDetail.value = null;
}

function quickFields(item: VaultItemSummary): Array<{ key: keyof VaultPayload; label: string }> {
  if (item.credentialType === "user_password") return [
    { key: "username", label: t("resourceLibrary.copyUsername") }, { key: "password", label: t("resourceLibrary.copyPassword") }
  ];
  if (item.credentialType === "api_key") return [{ key: "apiKey", label: t("resourceLibrary.copyKey") }];
  if (item.credentialType === "secret_pair") return [
    { key: "secretId", label: t("resourceLibrary.copyId") }, { key: "secretKey", label: t("resourceLibrary.copySecret") }
  ];
  return [];
}

async function quickCopy(item: VaultItemSummary, key: keyof VaultPayload) {
  if (copyingField.value) return;
  const fieldId = `${item.id}:${key}`;
  copyingField.value = fieldId;
  try {
    // 点击时才请求明文，复制不要求展开或显示密码，也不保留详情缓存。
    const detail = await fetchDetail(item.id);
    if (!pageActive || !isUnlocked.value) return;
    const text = detail.payload[key];
    if (typeof text !== "string" || !text) throw new Error(t("resourceLibrary.emptyField"));
    await navigator.clipboard.writeText(text);
    if (!pageActive || !isUnlocked.value) return;
    copiedField.value = fieldId;
    emit("show-toast", t("vault.copySuccess"));
    window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => { copiedField.value = ""; }, 2000);
  } catch (error) {
    if (pageActive) emit("show-toast", error instanceof Error ? error.message : t("common.error"));
  } finally {
    copyingField.value = "";
  }
}

async function handleUnlock() {
  if (!masterPassword.value) return;
  formError.value = "";
  try {
    await unlock(masterPassword.value);
    masterPassword.value = "";
  } catch (e: any) {
    formError.value = e.message || t("vault.passwordMismatch");
  }
}

async function handleSetup() {
  formError.value = "";
  if (masterPassword.value.length < 6) {
    formError.value = t("vault.masterPasswordMinLength");
    return;
  }
  if (masterPassword.value !== confirmMasterPassword.value) {
    formError.value = t("vault.passwordMismatch");
    return;
  }
  try {
    await initialize(masterPassword.value);
    masterPassword.value = "";
    confirmMasterPassword.value = "";
  } catch (e: any) {
    formError.value = e.message || "初始化失败";
  }
}

async function handleLock() {
  await lock();
  masterPassword.value = "";
  confirmMasterPassword.value = "";
  formError.value = "";
}

function openResetConfirm() {
  showResetConfirm.value = true;
  loginPassword.value = "";
  resetError.value = "";
}

function closeResetConfirm() {
  showResetConfirm.value = false;
  loginPassword.value = "";
  resetError.value = "";
}

async function executeReset() {
  if (!loginPassword.value) {
    resetError.value = "请输入当前登录密码";
    return;
  }
  try {
    await reset(loginPassword.value);
    closeResetConfirm();
    emit("show-toast", "保险箱已注销并重置");
  } catch (e: any) {
    resetError.value = e.message || "注销失败";
  }
}

function openCreate() {
  if (isEditing.value && !confirm(t("resourceLibrary.discard"))) return;
  selectionVersion++;
  editingDetail.value = null;
  isEditing.value = true;
}

async function openEditor(id: string) {
  if (isEditing.value && !confirm(t("resourceLibrary.discard"))) return;
  const version = ++selectionVersion;
  try {
    const detail = await fetchDetail(id);
    if (!pageActive || version !== selectionVersion || !isUnlocked.value) return;
    selectedId.value = id;
    editingDetail.value = detail;
    isEditing.value = true;
  } catch (e: any) {
    emit("show-toast", e.message || "无法加载凭据数据");
  }
}

async function handleDelete(id: string) {
  if (!confirm(t("vault.deleteConfirm"))) return;
  try {
    await removeItem(id);
    emit("show-toast", t("common.success"));
  } catch (e: any) {
    emit("show-toast", e.message || t("common.error"));
  }
}

async function handleSaveItem(payload: any, id?: string) {
  isSaving.value = true;
  try {
    await saveItem(payload, id);
    isEditing.value = false;
    editingDetail.value = null;
    emit("show-toast", t("common.success"));
  } catch (e: any) {
    emit("show-toast", e.message || t("common.error"));
  } finally {
    isSaving.value = false;
  }
}
</script>

<template>
  <section class="library-page vault-page">
    <div class="library-surface">
      <!-- Top Bar Header -->
      <div class="vault-header">
        <div class="header-title">
          <ShieldCheck class="brand-icon" :size="22" />
          <span>{{ t('vault.title') }}</span>
        </div>
        <div class="header-right">
          <button
            v-if="isUnlocked"
            class="btn-header-action"
            :title="t('vault.lock')"
            @click="handleLock"
          >
            <Lock :size="16" />
            <span>{{ t('vault.lock') }}</span>
          </button>
          <span class="library-description">{{ t('resourceLibrary.idleHint') }}</span>
        </div>
      </div>

      <p v-if="errorMsg" class="library-error" role="alert">{{ errorMsg }}</p>
      <!-- 首次初始化 -->
      <div v-if="checkingStatus" class="auth-box">{{ t('auth.checkingStatus') }}</div>
      <div v-else-if="!isInitialized && !errorMsg" class="auth-box">
        <div class="auth-icon-wrapper">
          <KeyRound :size="36" />
        </div>
        <h3>{{ t('vault.setupTitle') }}</h3>
        <p class="auth-desc">{{ t('vault.setupDesc') }}</p>

        <form class="auth-form" @submit.prevent="handleSetup">
          <div class="form-group">
            <label>{{ t('vault.masterPassword') }}</label>
            <div class="password-input-wrapper">
              <input
                v-model="masterPassword"
                :type="showPassword ? 'text' : 'password'"
                :placeholder="t('auth.passwordPlaceholder')"
                required
              />
              <button type="button" class="eye-btn" @click="showPassword = !showPassword">
                <EyeOff v-if="showPassword" :size="16" />
                <Eye v-else :size="16" />
              </button>
            </div>
          </div>

          <div class="form-group">
            <label>{{ t('vault.confirmMasterPassword') }}</label>
            <div class="password-input-wrapper">
              <input
                v-model="confirmMasterPassword"
                :type="showPassword ? 'text' : 'password'"
                :placeholder="t('auth.passwordPlaceholder')"
                required
              />
            </div>
          </div>

          <div v-if="formError" class="error-msg">{{ formError }}</div>

          <button class="btn-primary-block" :disabled="loading" type="submit">
            {{ t('vault.setupBtn') }}
          </button>
        </form>
      </div>

      <!-- State 2: Locked -->
      <div v-else-if="isInitialized && !isUnlocked" class="auth-box">
        <div class="auth-icon-wrapper locked">
          <Lock :size="36" />
        </div>
        <h3>{{ t('vault.unlockTitle') }}</h3>
        <p class="auth-desc">{{ t('vault.unlockDesc') }}</p>

        <form class="auth-form" @submit.prevent="handleUnlock">
          <div class="form-group">
            <label>{{ t('vault.masterPassword') }}</label>
            <div class="password-input-wrapper">
              <input
                v-model="masterPassword"
                :type="showPassword ? 'text' : 'password'"
                :placeholder="t('auth.passwordPlaceholder')"
                autofocus
                required
              />
              <button type="button" class="eye-btn" @click="showPassword = !showPassword">
                <EyeOff v-if="showPassword" :size="16" />
                <Eye v-else :size="16" />
              </button>
            </div>
          </div>

          <div v-if="formError" class="error-msg">{{ formError }}</div>

          <button class="btn-primary-block" :disabled="loading" type="submit">
            <Unlock :size="16" />
            <span>{{ t('vault.unlock') }}</span>
          </button>

          <div class="reset-wrapper">
            <button type="button" class="btn-text-danger" @click="openResetConfirm">
              忘记密码？注销并清空保险箱
            </button>
          </div>
        </form>
      </div>

      <!-- State 3: Unlocked Vault List -->
      <div v-else-if="isUnlocked" class="vault-content">
        <!-- Search & Control Bar -->
        <div class="controls-bar">
          <div class="search-box">
            <Search :size="16" />
            <input
              v-model="searchInput"
              type="text"
              :placeholder="t('vault.searchPlaceholder')"
            />
          </div>
          <button class="btn-add" @click="openCreate">
            <Plus :size="16" />
            <span>{{ t('vault.newItem') }}</span>
          </button>
        </div>

        <!-- Filter Categories Tabs -->
        <div class="category-tabs">
          <button
            class="tab-btn"
            :class="{ active: selectedCategory === 'all' }"
            @click="selectedCategory = 'all'"
          >
            {{ t('vault.categories.all') }}
          </button>
          <button
            class="tab-btn"
            :class="{ active: selectedCategory === 'ai_provider' }"
            @click="selectedCategory = 'ai_provider'"
          >
            {{ t('vault.categories.ai_provider') }}
          </button>
          <button
            class="tab-btn"
            :class="{ active: selectedCategory === 'cloud_service' }"
            @click="selectedCategory = 'cloud_service'"
          >
            {{ t('vault.categories.cloud_service') }}
          </button>
          <button
            class="tab-btn"
            :class="{ active: selectedCategory === 'account_login' }"
            @click="selectedCategory = 'account_login'"
          >
            {{ t('vault.categories.account_login') }}
          </button>
          <button
            class="tab-btn"
            :class="{ active: selectedCategory === 'custom' }"
            @click="selectedCategory = 'custom'"
          >
            {{ t('vault.categories.custom') }}
          </button>
        </div>

        <!-- Items Grid / List -->
        <div class="library-split" :class="{ 'has-detail': selectedItem || isEditing }">
        <div class="items-scroll-area library-list">
          <div v-if="loading && items.length === 0" class="empty-state">
            <span>{{ t('auth.checkingStatus') }}</span>
          </div>

          <div v-else-if="items.length === 0" class="empty-state">
            <ShieldCheck :size="48" class="empty-icon" />
            <p>{{ t('vault.emptyHint') }}</p>
          </div>

          <div v-else class="vault-list">
            <article v-for="item in items" :key="item.id" class="vault-list-row" :class="{ selected: selectedId === item.id }">
              <button class="vault-select" @click="selectItem(item)">
                <img v-if="item.iconUrl" :src="item.iconUrl" class="vault-list-icon" alt="" />
                <ShieldCheck v-else :size="22" />
                <span><strong>{{ item.title || item.serviceName }}</strong><small>{{ item.serviceName }} · {{ t(`vault.types.${item.credentialType}`) }}</small></span>
              </button>
              <div class="library-actions">
                <button v-for="field in quickFields(item)" :key="field.key" class="library-button"
                  :disabled="Boolean(copyingField)" @click="quickCopy(item, field.key)">
                  {{ copiedField === `${item.id}:${field.key}` ? t('resourceLibrary.copied') : field.label }}
                </button>
                <button v-if="item.credentialType === 'custom'" class="library-button" @click="selectItem(item)">{{ t('resourceLibrary.detail') }}</button>
              </div>
            </article>
          </div>
        </div>
        <aside class="library-detail" :aria-label="t('resourceLibrary.detail')">
          <button v-if="selectedItem || isEditing" class="library-button detail-back" @click="closeDetail">{{ t('resourceLibrary.back') }}</button>
          <VaultItemForm v-if="isEditing" :initial-data="editingDetail" :saving="isSaving"
            @close="closeEditor" @save="handleSaveItem" />
          <VaultItemDetail v-else-if="selectedItem" :key="selectedItem.id + selectedItem.updatedAt" :item="selectedItem"
            @edit="openEditor" @delete="handleDelete" @copy-toast="$emit('show-toast', $event)" />
          <p v-else class="library-placeholder">{{ t('resourceLibrary.selectCredential') }}</p>
        </aside>
        </div>
      </div>
    </div>

    <!-- 自定义注销确认弹窗 -->
    <div v-if="showResetConfirm" class="reset-modal-overlay">
      <div class="reset-modal-card">
        <div class="reset-modal-header">
          <h3>高危操作：注销保险箱</h3>
          <button class="close-btn" @click="closeResetConfirm">
            <X :size="18" />
          </button>
        </div>
        <div class="reset-modal-body">
          <p class="reset-warning-text">
            此操作将<strong>永久删除</strong>保险箱内的【所有凭据数据】，且<strong>无法恢复</strong>！
          </p>
          <div class="reset-form-group">
            <label>当前登录密码：</label>
            <input
              v-model="loginPassword"
              type="password"
              placeholder="请输入当前账号的登录密码"
              autofocus
              @keyup.enter="executeReset"
            />
          </div>
          <div v-if="resetError" class="error-msg" style="margin-top: 8px;">{{ resetError }}</div>
        </div>
        <div class="reset-modal-footer">
          <button class="btn-secondary" @click="closeResetConfirm">
            {{ t('common.cancel') }}
          </button>
          <button class="btn-danger" :disabled="loading" @click="executeReset">
            确认注销
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.vault-header {
  padding: 16px 24px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  display: flex;
  align-items: center;
  justify-content: space-between;
  background-color: #1c1c1e;
}

:root.light-theme .vault-header {
  border-bottom-color: rgba(0, 0, 0, 0.06);
  background-color: #fbfbfd;
}

.header-title {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 18px;
  font-weight: 600;
  color: inherit;
}

.brand-icon {
  color: #3b82f6;
}

.header-right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.btn-header-action {
  display: flex;
  align-items: center;
  gap: 6px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background-color: #242426;
  color: #9ca3af;
  font-size: 13px;
  padding: 6px 12px;
  border-radius: 8px;
  cursor: pointer;
  transition: all 0.15s ease;
}

:root.light-theme .btn-header-action {
  border-color: rgba(0, 0, 0, 0.1);
  background-color: #f3f4f6;
  color: #4b5563;
}

.btn-header-action:hover {
  background-color: #2c2c2e;
  color: #ffffff;
}

:root.light-theme .btn-header-action:hover {
  background-color: #e5e7eb;
  color: #111827;
}

.close-btn {
  border: none;
  background: transparent;
  color: #9ca3af;
  cursor: pointer;
  padding: 6px;
  border-radius: 8px;
}

:root.light-theme .close-btn {
  color: #6b7280;
}

.close-btn:hover {
  background-color: rgba(255, 255, 255, 0.08);
  color: #ffffff;
}

:root.light-theme .close-btn:hover {
  background-color: rgba(0, 0, 0, 0.05);
  color: #111827;
}

/* Auth Section */
.auth-box {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 32px 32px 10vh 32px; /* 底部增加 padding 整体向上推 */
  max-width: 380px;
  margin: 0 auto;
  width: 100%;
  text-align: center;
}

.auth-icon-wrapper {
  width: 68px;
  height: 68px;
  border-radius: 20px;
  background-color: rgba(59, 130, 246, 0.15);
  color: #3b82f6;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 16px;
}

.auth-icon-wrapper.locked {
  background-color: rgba(245, 158, 11, 0.15);
  color: #f59e0b;
}

.auth-box h3 {
  margin: 0 0 8px 0;
  font-size: 20px;
  font-weight: 600;
  color: inherit;
}

.auth-desc {
  font-size: 13px;
  color: #9ca3af;
  margin-bottom: 24px;
  line-height: 1.5;
}

:root.light-theme .auth-desc {
  color: #6b7280;
}

.auth-form {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.auth-form .form-group {
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.auth-form label {
  font-size: 13px;
  font-weight: 500;
  color: #9ca3af;
}

:root.light-theme .auth-form label {
  color: #4b5563;
}

.password-input-wrapper {
  position: relative;
  display: flex;
  align-items: center;
}

.auth-form input {
  background-color: #242426;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 10px;
  padding: 10px 40px 10px 14px; /* 右侧留出眼睛图标的空间 */
  color: #ffffff;
  font-size: 14px;
  outline: none;
  width: 100%;
}

:root.light-theme .auth-form input {
  background-color: #f3f4f6;
  border-color: rgba(0, 0, 0, 0.1);
  color: #111827;
}

.eye-btn {
  position: absolute;
  right: 12px;
  background: transparent;
  border: none;
  color: #9ca3af;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 4px;
  border-radius: 4px;
}

.eye-btn:hover {
  color: #ffffff;
}

:root.light-theme .eye-btn:hover {
  color: #111827;
}

.reset-wrapper {
  margin-top: 16px;
  text-align: center;
}

.btn-text-danger {
  background: transparent;
  border: none;
  color: #6b7280;
  font-size: 12px;
  cursor: pointer;
  transition: color 0.15s ease;
}

.btn-text-danger:hover {
  color: #ef4444;
  text-decoration: underline;
}

/* Reset Modal Styles */
.reset-modal-overlay {
  position: absolute;
  inset: 0;
  z-index: 1060;
  background-color: rgba(0, 0, 0, 0.7);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

:root.light-theme .reset-modal-overlay {
  background-color: rgba(0, 0, 0, 0.4);
}

.reset-modal-card {
  background-color: #1c1c1e;
  border: 1px solid rgba(239, 68, 68, 0.3);
  border-radius: 12px;
  width: 100%;
  max-width: 400px;
  display: flex;
  flex-direction: column;
  box-shadow: 0 20px 40px -10px rgba(0, 0, 0, 0.6), 0 0 20px rgba(239, 68, 68, 0.1);
}

:root.light-theme .reset-modal-card {
  background-color: #ffffff;
  border-color: rgba(239, 68, 68, 0.4);
  box-shadow: 0 20px 40px -10px rgba(0, 0, 0, 0.2), 0 0 20px rgba(239, 68, 68, 0.1);
}

.reset-modal-header {
  padding: 16px 20px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

:root.light-theme .reset-modal-header {
  border-bottom-color: rgba(0, 0, 0, 0.06);
}

.reset-modal-header h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: #ef4444;
}

.reset-modal-body {
  padding: 20px;
  display: flex;
  flex-direction: column;
}

.reset-warning-text {
  margin: 0 0 16px 0;
  font-size: 14px;
  color: #d1d5db;
  line-height: 1.5;
}

.reset-warning-text strong {
  color: #ef4444;
}

:root.light-theme .reset-warning-text {
  color: #4b5563;
}

.reset-form-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.reset-form-group label {
  font-size: 13px;
  color: #9ca3af;
}

:root.light-theme .reset-form-group label {
  color: #4b5563;
}

.reset-form-group input {
  background-color: #242426;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  padding: 10px 14px;
  color: #ffffff;
  font-size: 14px;
  outline: none;
}

:root.light-theme .reset-form-group input {
  background-color: #f3f4f6;
  border-color: rgba(0, 0, 0, 0.1);
  color: #111827;
}

.reset-form-group input:focus {
  border-color: #ef4444;
}

.reset-modal-footer {
  padding: 16px 20px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  display: flex;
  justify-content: flex-end;
  gap: 12px;
}

:root.light-theme .reset-modal-footer {
  border-top-color: rgba(0, 0, 0, 0.06);
}

.btn-danger {
  background-color: #ef4444;
  color: #ffffff;
  border: none;
  padding: 8px 16px;
  border-radius: 8px;
  font-weight: 500;
  font-size: 14px;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.btn-danger:hover:not(:disabled) {
  background-color: #dc2626;
}

.btn-danger:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.btn-secondary {
  background-color: #242426;
  color: #9ca3af;
  border: 1px solid rgba(255, 255, 255, 0.12);
  padding: 8px 16px;
  border-radius: 8px;
  font-size: 14px;
  cursor: pointer;
}

:root.light-theme .btn-secondary {
  background-color: #f3f4f6;
  color: #4b5563;
  border-color: rgba(0, 0, 0, 0.1);
}

.auth-form input:focus {
  border-color: #3b82f6;
}

.error-msg {
  color: #ef4444;
  font-size: 13px;
  text-align: left;
}

.btn-primary-block {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background-color: #3b82f6;
  color: #ffffff;
  border: none;
  padding: 11px;
  border-radius: 10px;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  transition: opacity 0.15s ease;
  margin-top: 6px;
}

.btn-primary-block:hover {
  opacity: 0.9;
}

/* Vault Content Layout */
.vault-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.controls-bar {
  padding: 16px 24px;
  display: flex;
  gap: 12px;
  align-items: center;
}

.search-box {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 10px;
  background-color: #242426;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 10px;
  padding: 8px 14px;
  color: #9ca3af;
}

:root.light-theme .search-box {
  background-color: #f3f4f6;
  border-color: rgba(0, 0, 0, 0.1);
  color: #6b7280;
}

.search-box input {
  flex: 1;
  border: none;
  background: transparent;
  color: inherit;
  font-size: 14px;
  outline: none;
}

.btn-add {
  display: flex;
  align-items: center;
  gap: 6px;
  background-color: #3b82f6;
  color: #ffffff;
  border: none;
  padding: 8px 16px;
  border-radius: 10px;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.category-tabs {
  padding: 0 24px 12px 24px;
  display: flex;
  gap: 8px;
  overflow-x: auto;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}

:root.light-theme .category-tabs {
  border-bottom-color: rgba(0, 0, 0, 0.06);
}

.tab-btn {
  background: transparent;
  border: none;
  color: #9ca3af;
  font-size: 13px;
  padding: 6px 12px;
  border-radius: 8px;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.15s ease;
}

:root.light-theme .tab-btn {
  color: #6b7280;
}

.tab-btn:hover {
  background-color: rgba(255, 255, 255, 0.05);
  color: #ffffff;
}

:root.light-theme .tab-btn:hover {
  background-color: rgba(0, 0, 0, 0.05);
  color: #111827;
}

.tab-btn.active {
  background-color: #2c2c2e;
  color: #ffffff;
  font-weight: 600;
}

:root.light-theme .tab-btn.active {
  background-color: #e5e7eb;
  color: #111827;
}

.items-scroll-area {
  flex: 1;
  overflow-y: auto;
  padding: 20px 24px;
}

.empty-state {
  height: 100%;
  min-height: 200px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: #9ca3af;
  gap: 12px;
}

:root.light-theme .empty-state {
  color: #6b7280;
}

.empty-icon {
  opacity: 0.3;
}

.items-grid {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.vault-list-icon { width: 24px; height: 24px; object-fit: contain; border-radius: 5px; }
.vault-list { display: flex; flex-direction: column; gap: 10px; }
.vault-list-row { padding: 16px; border: 1px solid var(--border-subtle); border-radius: 14px; background: var(--bg-surface); }
.vault-list-row.selected { border-color: var(--accent-primary); }
.vault-select { display: flex; align-items: center; gap: 12px; width: 100%; text-align: left; border: 0; background: none; color: var(--text-primary); cursor: pointer; padding: 0 0 14px; }
.vault-select strong, .vault-select small { display: block; overflow-wrap: anywhere; }
.vault-select small { color: var(--text-secondary); margin-top: 5px; }
</style>

