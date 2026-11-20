<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useId, watch } from "vue";
import { onBeforeRouteLeave } from "vue-router";
import { useI18n } from "vue-i18n";
import { Check, Copy, Eye, EyeOff, KeyRound, Lock, Plus, Search, ShieldCheck, Unlock, X } from "@lucide/vue";
import { useNativeDialog } from "../../composables/useNativeDialog";
import { useVault } from "../../composables/useVault";
import VaultItemDetail from "./VaultItemDetail.vue";
import VaultItemForm from "./VaultItemForm.vue";
import type { VaultItemDetail as VaultDetailRecord, VaultItemSummary, VaultPayload } from "../../types";
import { ClipboardUnavailableError, copyToClipboard } from "../../utils/clipboard";

const emit = defineEmits<{
  (e: "show-toast", msg: string): void;
}>();

const { t } = useI18n();
const resetDialogTitleId = useId();
const resetDialogRef = ref<HTMLDialogElement | null>(null);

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
const selectedItem = computed(() => items.value.find((item) => item.id === selectedId.value));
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
  if (item.credentialType === "user_password")
    return [
      { key: "username", label: t("resourceLibrary.copyUsername") },
      { key: "password", label: t("resourceLibrary.copyPassword") }
    ];
  if (item.credentialType === "api_key") return [{ key: "apiKey", label: t("resourceLibrary.copyKey") }];
  if (item.credentialType === "secret_pair")
    return [
      { key: "secretId", label: t("resourceLibrary.copyId") },
      { key: "secretKey", label: t("resourceLibrary.copySecret") }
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
    const text = detail.payload?.[key];
    if (typeof text !== "string" || !text) throw new Error(t("resourceLibrary.emptyField"));
    await copyToClipboard(text);
    if (!pageActive || !isUnlocked.value) return;
    copiedField.value = fieldId;
    emit("show-toast", t("vault.copySuccess"));
    window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      copiedField.value = "";
    }, 2000);
  } catch (error) {
    if (pageActive) {
      // 剪贴板不可用属于环境问题，用统一的 i18n 文案提示，避免直接抛出底层英文错误。
      const message =
        error instanceof ClipboardUnavailableError
          ? t("common.copyFailed")
          : error instanceof Error
            ? error.message
            : t("common.error");
      emit("show-toast", message);
    }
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

// 高危操作弹窗禁用点击外部轻触关闭，仅允许 Esc 或显式取消
const { closedByAttr: resetClosedBy } = useNativeDialog(
  resetDialogRef,
  () => showResetConfirm.value,
  closeResetConfirm,
  { lightDismiss: false }
);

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

function handleChipsWheel(event: WheelEvent) {
  const container = event.currentTarget as HTMLElement | null;
  if (!container || container.scrollWidth <= container.clientWidth) return;

  const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
  const maxScrollLeft = container.scrollWidth - container.clientWidth;
  const nextScrollLeft = Math.min(maxScrollLeft, Math.max(0, container.scrollLeft + delta));
  if (nextScrollLeft === container.scrollLeft) return;

  event.preventDefault();
  container.scrollLeft = nextScrollLeft;
}

function getItemSubtitle(item: VaultItemSummary): string {
  if (item.title && item.title !== item.serviceName) {
    return item.preview ? `${item.serviceName} · ${item.preview}` : item.serviceName;
  }
  return item.preview || "";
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
      <!-- 顶部工作区工具栏 -->
      <header class="library-header">
        <div class="library-header-title">
          <div class="library-header-icon">
            <ShieldCheck :size="20" />
          </div>
          <div>
            <h2>{{ t("vault.title") }}</h2>
            <p>{{ isUnlocked ? t("resourceLibrary.idleHint") : t("vault.setupDesc") }}</p>
          </div>
        </div>

        <div class="library-header-actions">
          <button v-if="isUnlocked" type="button" class="library-button" :title="t('vault.lock')" @click="handleLock">
            <Lock :size="14" />
            <span>{{ t("vault.lock") }}</span>
          </button>
          <button v-if="isUnlocked" type="button" class="library-button primary" @click="openCreate">
            <Plus :size="15" />
            <span>{{ t("vault.newItem") }}</span>
          </button>
        </div>
      </header>

      <p v-if="errorMsg" class="library-error" role="alert">{{ errorMsg }}</p>

      <!-- 状态 1: 检查中 -->
      <div v-if="checkingStatus" class="library-empty-workspace">
        <p>{{ t("auth.checkingStatus") }}</p>
      </div>

      <!-- 状态 2: 首次初始化密码 -->
      <div v-else-if="!isInitialized && !errorMsg" class="vault-auth-screen">
        <div class="vault-auth-card">
          <div class="vault-auth-glow-icon">
            <KeyRound :size="32" />
          </div>
          <h3>{{ t("vault.setupTitle") }}</h3>
          <p class="vault-auth-desc">{{ t("vault.setupDesc") }}</p>

          <form class="auth-form" @submit.prevent="handleSetup">
            <div class="form-group">
              <label>{{ t("vault.masterPassword") }}</label>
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
              <label>{{ t("vault.confirmMasterPassword") }}</label>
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

            <button class="library-button primary btn-auth-submit" :disabled="loading" type="submit">
              {{ t("vault.setupBtn") }}
            </button>
          </form>
        </div>
      </div>

      <!-- 状态 3: 已初始化但锁定 -->
      <div v-else-if="isInitialized && !isUnlocked" class="vault-auth-screen">
        <div class="vault-auth-card">
          <div class="vault-auth-glow-icon locked">
            <Lock :size="32" />
          </div>
          <h3>{{ t("vault.unlockTitle") }}</h3>
          <p class="vault-auth-desc">{{ t("vault.unlockDesc") }}</p>

          <form class="auth-form" @submit.prevent="handleUnlock">
            <div class="form-group">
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

            <button class="library-button primary btn-auth-submit" :disabled="loading" type="submit">
              <Unlock :size="16" />
              <span>{{ t("vault.unlock") }}</span>
            </button>

            <div class="reset-wrapper">
              <button type="button" class="btn-text-danger" @click="openResetConfirm">
                忘记密码？注销并清空保险箱
              </button>
            </div>
          </form>
        </div>
      </div>

      <!-- 状态 4: 已解锁（双栏工作区） -->
      <div v-else-if="isUnlocked" class="library-split" :class="{ 'has-detail': selectedItem || isEditing }">
        <!-- 左侧边栏：检索与凭据列表 -->
        <aside class="library-sidebar">
          <div class="library-filter-panel">
            <div class="library-search-input-wrap">
              <Search :size="14" />
              <input v-model="searchInput" type="text" :placeholder="t('vault.searchPlaceholder')" />
            </div>

            <div class="library-chips-scroll" @wheel="handleChipsWheel">
              <button
                v-for="cat in ['all', 'ai_provider', 'cloud_service', 'account_login', 'custom'] as const"
                :key="cat"
                type="button"
                class="library-chip"
                :class="{ active: selectedCategory === cat }"
                @click="selectedCategory = cat"
              >
                {{ t(`vault.categories.${cat}`) }}
              </button>
            </div>
          </div>

          <div class="library-list">
            <div v-if="loading && items.length === 0" class="library-empty-workspace">
              <p>{{ t("auth.checkingStatus") }}</p>
            </div>

            <div v-else-if="items.length === 0" class="library-empty-workspace">
              <ShieldCheck :size="36" class="empty-icon" />
              <p>{{ t("vault.emptyHint") }}</p>
            </div>

            <article
              v-for="item in items"
              v-else
              :key="item.id"
              class="library-item-card"
              :class="{ selected: selectedId === item.id }"
              @click="selectItem(item)"
            >
              <div class="library-item-row-top">
                <div class="vault-item-title-wrap">
                  <img v-if="item.iconUrl" :src="item.iconUrl" class="vault-list-icon" alt="" />
                  <ShieldCheck v-else :size="15" class="vault-list-icon-fallback" />
                  <span class="library-item-title">{{ item.title || item.serviceName }}</span>
                </div>
                <span class="library-tag-pill blue">{{ t(`vault.types.${item.credentialType}`) }}</span>
              </div>
              <div v-if="getItemSubtitle(item)" class="library-item-desc">
                {{ getItemSubtitle(item) }}
              </div>
              <div class="library-item-footer">
                <div class="vault-quick-copy-group" @click.stop>
                  <button
                    v-for="field in quickFields(item)"
                    :key="field.key"
                    type="button"
                    class="vault-mini-chip-btn"
                    :disabled="Boolean(copyingField)"
                    @click="quickCopy(item, field.key)"
                  >
                    <Check
                      v-if="copiedField === `${item.id}:${field.key}`"
                      :size="11"
                      style="color: var(--accent-primary)"
                    />
                    <Copy v-else :size="11" />
                    <span>{{
                      copiedField === `${item.id}:${field.key}` ? t("resourceLibrary.copied") : field.label
                    }}</span>
                  </button>
                </div>
              </div>
            </article>
          </div>
        </aside>

        <!-- 右侧工作区：详情/编辑/空状态 -->
        <main class="library-detail" :aria-label="t('resourceLibrary.detail')">
          <button v-if="selectedItem || isEditing" class="library-button detail-back" @click="closeDetail">
            {{ t("resourceLibrary.back") }}
          </button>

          <!-- 状态 4.1: 编辑/新增 -->
          <VaultItemForm
            v-if="isEditing"
            :initial-data="editingDetail"
            :saving="isSaving"
            @close="closeEditor"
            @save="handleSaveItem"
          />

          <!-- 状态 4.2: 凭据卡片详情 -->
          <VaultItemDetail
            v-else-if="selectedItem"
            :key="selectedItem.id + selectedItem.updatedAt"
            :item="selectedItem"
            @edit="openEditor"
            @delete="handleDelete"
            @copy-toast="$emit('show-toast', $event)"
          />

          <!-- 状态 4.3: 未选中 Empty State -->
          <div v-else class="library-empty-workspace">
            <div class="library-empty-glow-icon">
              <ShieldCheck :size="32" />
            </div>
            <h3>{{ t("resourceLibrary.selectCredential") }}</h3>
            <p>{{ t("resourceLibrary.selectCredentialDesc") }}</p>
            <button type="button" class="library-button primary" @click="openCreate">
              <Plus :size="15" />
              <span>{{ t("vault.newItem") }}</span>
            </button>
          </div>
        </main>
      </div>
    </div>

    <!-- 高危注销确认 原生模态弹窗 -->
    <dialog ref="resetDialogRef" class="native-modal" :aria-labelledby="resetDialogTitleId" :closedby="resetClosedBy">
      <div v-if="showResetConfirm" class="reset-modal-card">
        <div class="reset-modal-header">
          <h3 :id="resetDialogTitleId">高危操作：注销保险箱</h3>
          <button type="button" class="close-btn" :aria-label="t('common.close')" @click="closeResetConfirm">
            <X :size="18" aria-hidden="true" />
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
          <div v-if="resetError" class="error-msg" style="margin-top: 8px">{{ resetError }}</div>
        </div>
        <div class="reset-modal-footer">
          <button type="button" class="btn-secondary" @click="closeResetConfirm">
            {{ t("common.cancel") }}
          </button>
          <button type="button" class="btn-danger" :disabled="loading" @click="executeReset">确认注销</button>
        </div>
      </div>
    </dialog>
  </section>
</template>

<style scoped>
.vault-auth-screen {
  margin: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 40px 20px;
  width: 100%;
}

.vault-auth-card {
  width: 100%;
  max-width: 380px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
  padding: 32px 28px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  box-shadow: var(--shadow-md);
}

.vault-auth-glow-icon {
  width: 64px;
  height: 64px;
  border-radius: 18px;
  background: radial-gradient(circle at 50% 50%, rgba(10, 132, 255, 0.2), rgba(94, 92, 230, 0.05));
  border: 1px solid rgba(10, 132, 255, 0.2);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--accent-primary);
  margin-bottom: 16px;
  box-shadow: 0 8px 24px var(--accent-glow);
}

.vault-auth-glow-icon.locked {
  background: radial-gradient(circle at 50% 50%, rgba(255, 149, 0, 0.2), rgba(255, 69, 58, 0.05));
  border-color: rgba(255, 149, 0, 0.25);
  color: #ff9f0a;
  box-shadow: 0 8px 24px rgba(255, 159, 10, 0.2);
}

.vault-auth-card h3 {
  margin: 0 0 6px;
  font-size: 18px;
  font-weight: 600;
  color: var(--text-primary);
}

.vault-auth-desc {
  margin: 0 0 24px;
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.5;
}

.auth-form {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
  text-align: left;
}

.form-group label {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--text-secondary);
}

.password-input-wrapper {
  position: relative;
  display: flex;
  align-items: center;
}

.password-input-wrapper input {
  width: 100%;
  height: 38px;
  padding: 0 38px 0 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.05);
  color: var(--text-primary);
  font-size: 13.5px;
  outline: none;
  transition: all var(--transition-fast);
}

:root.light-theme .password-input-wrapper input {
  background: rgba(0, 0, 0, 0.03);
}

.password-input-wrapper input:focus {
  border-color: var(--accent-primary);
  box-shadow: 0 0 0 3px var(--accent-glow);
}

.eye-btn {
  position: absolute;
  right: 8px;
  background: transparent;
  border: none;
  color: var(--text-tertiary);
  cursor: pointer;
  padding: 4px;
  display: flex;
  align-items: center;
}

.eye-btn:hover {
  color: var(--text-primary);
}

.btn-auth-submit {
  width: 100%;
  height: 38px;
  font-size: 13.5px;
  gap: 8px;
}

.error-msg {
  color: var(--danger);
  font-size: 12px;
  text-align: left;
}

.reset-wrapper {
  margin-top: 8px;
}

.btn-text-danger {
  background: transparent;
  border: none;
  color: var(--danger);
  font-size: 12px;
  cursor: pointer;
  padding: 4px;
  opacity: 0.8;
  transition: opacity var(--transition-fast);
}

.btn-text-danger:hover {
  opacity: 1;
  text-decoration: underline;
}

/* 列表卡片内部视觉元素 */
.vault-item-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.vault-list-icon {
  width: 18px;
  height: 18px;
  object-fit: contain;
  border-radius: 4px;
  flex-shrink: 0;
}

.vault-list-icon-fallback {
  color: var(--accent-primary);
  flex-shrink: 0;
}

.vault-quick-copy-group {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.vault-mini-chip-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 6px;
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.04);
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;
  transition: all var(--transition-fast);
}

:root.light-theme .vault-mini-chip-btn {
  background: rgba(0, 0, 0, 0.03);
}

.vault-mini-chip-btn:hover {
  background: var(--bg-surface-hover);
  color: var(--text-primary);
  border-color: var(--accent-primary);
}

/* 重置弹窗样式 */
.reset-modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
  backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  padding: 20px;
}

.reset-modal-card {
  width: min(440px, 100%);
  background: var(--bg-panel);
  border: 1px solid rgba(255, 69, 58, 0.3);
  border-radius: var(--radius-md);
  padding: 24px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.6);
}

.reset-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}

.reset-modal-header h3 {
  margin: 0;
  font-size: 16px;
  color: var(--danger);
}

.reset-modal-header .close-btn {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  cursor: pointer;
}

.reset-warning-text {
  font-size: 13px;
  color: var(--text-primary);
  line-height: 1.5;
  margin: 0 0 16px;
}

.reset-form-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.reset-form-group label {
  font-size: 12px;
  color: var(--text-secondary);
}

.reset-form-group input {
  height: 36px;
  padding: 0 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.05);
  color: var(--text-primary);
  font-size: 13px;
  outline: none;
}

.reset-modal-footer {
  margin-top: 20px;
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.btn-secondary {
  padding: 7px 14px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 12.5px;
}

.btn-danger {
  padding: 7px 16px;
  border-radius: var(--radius-sm);
  border: none;
  background: var(--danger);
  color: #ffffff;
  cursor: pointer;
  font-size: 12.5px;
  font-weight: 500;
}
</style>
