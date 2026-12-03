<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useId, watch } from "vue";
import { onBeforeRouteLeave } from "vue-router";
import { useI18n } from "vue-i18n";
import { AlertCircle, Eye, EyeOff, KeyRound, Lock, Plus, Search, ShieldCheck, Unlock, X } from "@lucide/vue";
import { useNativeDialog } from "../../composables/useNativeDialog";
import { VAULT_MASTER_PASSWORD_MIN_LENGTH, useVault } from "../../composables/useVault";
import { HttpError } from "../../api";
import ConfirmDialog from "../common/ConfirmDialog.vue";
import VaultItemDetail from "./VaultItemDetail.vue";
import VaultItemForm from "./VaultItemForm.vue";
import VaultServiceIcon from "./VaultServiceIcon.vue";
import type { VaultItemDetail as VaultDetailRecord, VaultItemSummary } from "../../types";

interface ConfirmOptions {
  title: string;
  message: string;
  confirmText?: string;
  danger?: boolean;
}

const emit = defineEmits<{
  (e: "show-toast", msg: string): void;
}>();

const { t, te } = useI18n();
const authIdBase = useId();
const resetDialogTitleId = useId();
const resetDialogDescId = useId();
const resetPwdId = useId();
const resetDialogRef = ref<HTMLDialogElement | null>(null);

const {
  isInitialized,
  isUnlocked,
  needsProofRegistration,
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
// 旧保险箱首次登记服务端校验值时需要登录密码再认证。
const unlockLoginPassword = ref("");

const isEditing = ref(false);
const editingDetail = ref<VaultDetailRecord | null>(null);
const isSaving = ref(false);
const formDirty = ref(false);

const showResetConfirm = ref(false);
const loginPassword = ref("");
const resetError = ref("");

// 统一使用 <ConfirmDialog> 承载删除与未保存放弃确认，替代阻塞式的浏览器原生 confirm()
const confirmDialogState = ref({
  visible: false,
  title: "",
  message: "",
  confirmText: "",
  danger: true
});
let pendingConfirmResolver: ((result: boolean) => void) | null = null;

function requestConfirm(options: ConfirmOptions): Promise<boolean> {
  if (pendingConfirmResolver) {
    pendingConfirmResolver(false);
    pendingConfirmResolver = null;
  }
  confirmDialogState.value = {
    visible: true,
    title: options.title,
    message: options.message,
    confirmText: options.confirmText || t("common.confirm"),
    danger: options.danger ?? true
  };
  return new Promise((resolve) => {
    pendingConfirmResolver = resolve;
  });
}

function resolveConfirm(result: boolean) {
  confirmDialogState.value.visible = false;
  const resolver = pendingConfirmResolver;
  pendingConfirmResolver = null;
  resolver?.(result);
}

const selectedId = ref("");
const selectedItem = computed(() => items.value.find((item) => item.id === selectedId.value));
let pageActive = true;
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
  if (pendingConfirmResolver) {
    pendingConfirmResolver(false);
    pendingConfirmResolver = null;
  }
});

watch(isUnlocked, (unlocked) => {
  if (!unlocked) {
    selectionVersion++;
    selectedId.value = "";
    editingDetail.value = null;
    isEditing.value = false;
    formDirty.value = false;
  }
});

async function confirmDiscardIfDirty(): Promise<boolean> {
  if (!isEditing.value || !formDirty.value) return true;
  return requestConfirm({
    title: t("vault.discardTitle"),
    message: t("resourceLibrary.discard"),
    confirmText: t("common.confirm"),
    danger: true
  });
}

async function closeEditor() {
  if (!(await confirmDiscardIfDirty())) return;
  isEditing.value = false;
  editingDetail.value = null;
  formDirty.value = false;
}

async function closeDetail() {
  if (!(await confirmDiscardIfDirty())) return;
  isEditing.value = false;
  editingDetail.value = null;
  formDirty.value = false;
  selectedId.value = "";
}

onBeforeRouteLeave(async () => {
  const allowed = await confirmDiscardIfDirty();
  if (allowed) {
    formDirty.value = false;
  }
  return allowed;
});

async function selectItem(item: VaultItemSummary) {
  if (selectedId.value === item.id && !isEditing.value) return;
  if (!(await confirmDiscardIfDirty())) return;
  selectionVersion++;
  selectedId.value = item.id;
  isEditing.value = false;
  editingDetail.value = null;
  formDirty.value = false;
}

async function handleUnlock() {
  if (!masterPassword.value) return;
  formError.value = "";
  try {
    await unlock(masterPassword.value, needsProofRegistration.value ? unlockLoginPassword.value : undefined);
    masterPassword.value = "";
    unlockLoginPassword.value = "";
  } catch (e: any) {
    if (e instanceof HttpError && e.status === 409 && e.code === "VAULT_REAUTH_REQUIRED") {
      formError.value = t("vault.reauthHint");
      return;
    }
    formError.value = e.message || t("vault.passwordMismatch");
  }
}

async function handleSetup() {
  formError.value = "";
  if (masterPassword.value.length < VAULT_MASTER_PASSWORD_MIN_LENGTH) {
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
    formError.value = e.message || t("vault.passwordMismatch");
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

async function openCreate() {
  if (!(await confirmDiscardIfDirty())) return;
  selectionVersion++;
  editingDetail.value = null;
  formDirty.value = false;
  isEditing.value = true;
}

async function openEditor(id: string) {
  if (!(await confirmDiscardIfDirty())) return;
  const version = ++selectionVersion;
  try {
    const detail = await fetchDetail(id);
    if (!pageActive || version !== selectionVersion || !isUnlocked.value) return;
    selectedId.value = id;
    editingDetail.value = detail;
    formDirty.value = false;
    isEditing.value = true;
  } catch (e: any) {
    emit("show-toast", e.message || "无法加载凭据数据");
  }
}

async function handleDelete(id: string) {
  const target = items.value.find((entry) => entry.id === id);
  const name = target ? target.title || target.serviceName : "";
  const confirmed = await requestConfirm({
    title: t("vault.deleteTitle"),
    message: name ? t("vault.deleteConfirmTarget", { name }) : t("vault.deleteConfirm"),
    confirmText: t("common.delete"),
    danger: true
  });
  if (!confirmed) return;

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

function getCategoryLabel(category: string): string {
  const key = `vault.categories.${category}`;
  return te(key) ? t(key) : category;
}

/**
 * 统一列表副信息为单行摘要：若独立标题不同于服务名则展示服务名，否则展示所属分类，点击选中后在右侧统一查看与复制
 */
function getItemSubtitle(item: VaultItemSummary): string {
  if (item.title && item.title !== item.serviceName) {
    return item.serviceName;
  }
  return getCategoryLabel(item.category);
}

async function handleSaveItem(payload: any, id?: string) {
  isSaving.value = true;
  try {
    await saveItem(payload, id);
    isEditing.value = false;
    editingDetail.value = null;
    formDirty.value = false;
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
            <ShieldCheck :size="20" aria-hidden="true" />
          </div>
          <div>
            <h2>{{ t("vault.title") }}</h2>
            <p>{{ isUnlocked ? t("resourceLibrary.idleHint") : t("vault.setupDesc") }}</p>
          </div>
        </div>

        <div class="library-header-actions">
          <button v-if="isUnlocked" type="button" class="library-button" :title="t('vault.lock')" @click="handleLock">
            <Lock :size="14" aria-hidden="true" />
            <span>{{ t("vault.lock") }}</span>
          </button>
          <button v-if="isUnlocked" type="button" class="library-button primary" @click="openCreate">
            <Plus :size="15" aria-hidden="true" />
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
            <KeyRound :size="32" aria-hidden="true" />
          </div>
          <h3>{{ t("vault.setupTitle") }}</h3>
          <p class="vault-auth-desc">{{ t("vault.setupDesc") }}</p>

          <form class="auth-form" @submit.prevent="handleSetup">
            <div class="form-group">
              <label :for="`${authIdBase}-setup-pwd`">{{ t("vault.masterPassword") }}</label>
              <div class="password-input-wrapper">
                <input
                  :id="`${authIdBase}-setup-pwd`"
                  v-model="masterPassword"
                  :type="showPassword ? 'text' : 'password'"
                  :placeholder="t('auth.passwordPlaceholder')"
                  autocomplete="new-password"
                  required
                />
                <button
                  type="button"
                  class="eye-btn"
                  :aria-pressed="showPassword"
                  :aria-label="showPassword ? t('auth.hidePassword') : t('auth.showPassword')"
                  @click="showPassword = !showPassword"
                >
                  <EyeOff v-if="showPassword" :size="16" aria-hidden="true" />
                  <Eye v-else :size="16" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div class="form-group">
              <label :for="`${authIdBase}-setup-confirm`">{{ t("vault.confirmMasterPassword") }}</label>
              <div class="password-input-wrapper">
                <input
                  :id="`${authIdBase}-setup-confirm`"
                  v-model="confirmMasterPassword"
                  :type="showPassword ? 'text' : 'password'"
                  :placeholder="t('auth.passwordPlaceholder')"
                  autocomplete="new-password"
                  required
                />
              </div>
            </div>

            <div v-if="formError" class="error-msg" role="alert">{{ formError }}</div>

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
            <Lock :size="32" aria-hidden="true" />
          </div>
          <h3>{{ t("vault.unlockTitle") }}</h3>
          <p class="vault-auth-desc">{{ t("vault.unlockDesc") }}</p>

          <form class="auth-form" @submit.prevent="handleUnlock">
            <div class="form-group">
              <label :for="`${authIdBase}-unlock-pwd`" class="visually-hidden">{{ t("vault.masterPassword") }}</label>
              <div class="password-input-wrapper">
                <input
                  :id="`${authIdBase}-unlock-pwd`"
                  v-model="masterPassword"
                  :type="showPassword ? 'text' : 'password'"
                  :placeholder="t('auth.passwordPlaceholder')"
                  autocomplete="current-password"
                  autofocus
                  required
                />
                <button
                  type="button"
                  class="eye-btn"
                  :aria-pressed="showPassword"
                  :aria-label="showPassword ? t('auth.hidePassword') : t('auth.showPassword')"
                  @click="showPassword = !showPassword"
                >
                  <EyeOff v-if="showPassword" :size="16" aria-hidden="true" />
                  <Eye v-else :size="16" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div v-if="needsProofRegistration" class="form-group">
              <label :for="`${authIdBase}-unlock-login-pwd`" class="visually-hidden">
                {{ t("vault.reauthLoginPassword") }}
              </label>
              <div class="password-input-wrapper">
                <input
                  :id="`${authIdBase}-unlock-login-pwd`"
                  v-model="unlockLoginPassword"
                  type="password"
                  :placeholder="t('vault.reauthLoginPasswordPlaceholder')"
                  autocomplete="current-password"
                />
              </div>
            </div>

            <div v-if="formError" class="error-msg" role="alert">{{ formError }}</div>

            <button class="library-button primary btn-auth-submit" :disabled="loading" type="submit">
              <Unlock :size="16" aria-hidden="true" />
              <span>{{ t("vault.unlock") }}</span>
            </button>

            <div class="reset-wrapper">
              <button type="button" class="btn-text-danger" @click="openResetConfirm">
                {{ t("vault.forgotPassword") }}
              </button>
            </div>
          </form>
        </div>
      </div>

      <!-- 状态 4: 已解锁（全屏双栏工作区） -->
      <div v-else-if="isUnlocked" class="library-split" :class="{ 'has-detail': selectedItem || isEditing }">
        <!-- 左侧边栏：检索与凭据列表 -->
        <aside class="library-sidebar">
          <search class="library-filter-panel">
            <div class="library-search-input-wrap">
              <Search :size="14" aria-hidden="true" />
              <input
                v-model="searchInput"
                type="text"
                :aria-label="t('vault.searchPlaceholder')"
                :placeholder="t('vault.searchPlaceholder')"
                autocorrect="off"
                autocapitalize="none"
                spellcheck="false"
              />
              <button
                v-if="searchInput"
                type="button"
                class="vault-search-clear"
                :aria-label="t('vault.clearSearch')"
                @click="searchInput = ''"
              >
                <X :size="13" aria-hidden="true" />
              </button>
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
          </search>

          <div class="library-list">
            <div v-if="loading && items.length === 0" class="library-empty-workspace">
              <p>{{ t("auth.checkingStatus") }}</p>
            </div>

            <div v-else-if="items.length === 0" class="library-empty-workspace">
              <ShieldCheck :size="36" class="empty-icon" aria-hidden="true" />
              <p>{{ t("vault.emptyHint") }}</p>
            </div>

            <ul v-else class="vault-item-list" role="list">
              <li
                v-for="item in items"
                :key="item.id"
                class="library-item-card vault-item-card"
                :class="{ selected: selectedId === item.id }"
              >
                <VaultServiceIcon
                  :icon-url="item.iconUrl"
                  :name="item.title || item.serviceName"
                  size="sm"
                  class="vault-card-icon"
                />

                <button
                  type="button"
                  class="vault-card-trigger"
                  :aria-current="selectedId === item.id ? 'true' : undefined"
                  @click="selectItem(item)"
                >
                  <span class="library-item-title">{{ item.title || item.serviceName }}</span>
                </button>

                <span class="vault-item-kind">{{ t(`vault.types.${item.credentialType}`) }}</span>

                <span class="library-item-desc vault-card-desc">{{ getItemSubtitle(item) }}</span>
              </li>
            </ul>
          </div>
        </aside>

        <!-- 右侧工作区：详情/编辑/空状态 -->
        <main class="library-detail" :aria-label="t('resourceLibrary.detail')">
          <button
            v-if="selectedItem || isEditing"
            type="button"
            class="library-button detail-back"
            @click="closeDetail"
          >
            {{ t("resourceLibrary.back") }}
          </button>

          <!-- 状态 4.1: 编辑/新增 -->
          <VaultItemForm
            v-if="isEditing"
            :initial-data="editingDetail"
            :saving="isSaving"
            @close="closeEditor"
            @save="handleSaveItem"
            @dirty-change="formDirty = $event"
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
              <ShieldCheck :size="32" aria-hidden="true" />
            </div>
            <h3>{{ t("resourceLibrary.selectCredential") }}</h3>
            <p>{{ t("resourceLibrary.selectCredentialDesc") }}</p>
            <button type="button" class="library-button primary" @click="openCreate">
              <Plus :size="15" aria-hidden="true" />
              <span>{{ t("vault.newItem") }}</span>
            </button>
          </div>
        </main>
      </div>
    </div>

    <!-- 统一确认弹窗（删除凭据 / 放弃未保存变更） -->
    <ConfirmDialog
      :visible="confirmDialogState.visible"
      :title="confirmDialogState.title"
      :message="confirmDialogState.message"
      :confirm-text="confirmDialogState.confirmText"
      :danger="confirmDialogState.danger"
      @confirm="resolveConfirm(true)"
      @cancel="resolveConfirm(false)"
    />

    <!-- 高危注销确认 原生模态弹窗：统一复用全局 .modal-card 体系 -->
    <dialog
      ref="resetDialogRef"
      class="native-modal"
      :aria-labelledby="resetDialogTitleId"
      :aria-describedby="resetDialogDescId"
      :closedby="resetClosedBy"
    >
      <form v-if="showResetConfirm" class="modal-card reset-dialog-card" @submit.prevent="executeReset">
        <header class="modal-header">
          <div class="confirm-dialog-title-group">
            <span class="confirm-dialog-icon is-danger" aria-hidden="true">
              <AlertCircle :size="18" />
            </span>
            <h3 :id="resetDialogTitleId">高危操作：注销保险箱</h3>
          </div>
          <button type="button" class="btn-close" :aria-label="t('common.close')" @click="closeResetConfirm">
            <X :size="18" aria-hidden="true" />
          </button>
        </header>
        <div class="modal-body reset-dialog-body">
          <p :id="resetDialogDescId" class="reset-warning-text">
            此操作将<strong>永久删除</strong>保险箱内的【所有凭据数据】，且<strong>无法恢复</strong>！
          </p>
          <div class="form-group">
            <label :for="resetPwdId">当前登录密码</label>
            <input
              :id="resetPwdId"
              v-model="loginPassword"
              type="password"
              placeholder="请输入当前账号的登录密码"
              autocomplete="current-password"
              autofocus
              required
            />
          </div>
          <div v-if="resetError" class="error-msg" role="alert">{{ resetError }}</div>
        </div>
        <footer class="modal-footer">
          <button type="button" class="btn-secondary" @click="closeResetConfirm">
            {{ t("common.cancel") }}
          </button>
          <button type="submit" class="btn-primary danger-submit" :disabled="loading">确认注销</button>
        </footer>
      </form>
    </dialog>
  </section>
</template>

<style scoped>
/* 保留全屏工作台宽度，适度收窄左侧列表至 348px 并加强右侧工作区呼吸感 */
.vault-page .library-header {
  padding: 14px 24px;
}

@media (min-width: 861px) {
  .vault-page .library-split {
    grid-template-columns: 348px minmax(0, 1fr);
  }
}

.vault-page .library-detail {
  padding: 28px 40px;
}

.vault-search-clear {
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-tertiary);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: all var(--transition-fast);
}

.vault-search-clear:hover {
  background: var(--bg-surface-hover);
  color: var(--text-primary);
}

.vault-item-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

/* 统一双行网格卡片：图标占左侧两行，标题与类型标签对齐首行，分类/服务摘要占次行，保证全列卡片风格完全一致 */
.vault-item-card {
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr) auto;
  grid-template-rows: auto 20px;
  column-gap: 10px;
  row-gap: 4px;
  align-items: center;
  padding: 11px 12px 11px 14px;
  cursor: default;
}

.vault-card-icon {
  grid-column: 1;
  grid-row: 1 / 3;
  align-self: center;
  pointer-events: none;
}

.vault-card-trigger {
  grid-column: 2;
  grid-row: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.vault-card-trigger::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: var(--radius-md);
}

.vault-card-trigger:focus-visible {
  outline: none;
}

.vault-card-trigger:focus-visible::after {
  outline: 2px solid var(--accent-primary);
  outline-offset: -2px;
}

.vault-item-kind {
  grid-column: 3;
  grid-row: 1;
  justify-self: end;
  font-size: 10.5px;
  line-height: 1.3;
  padding: 2px 7px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.045);
  border: 1px solid var(--border-subtle);
  color: var(--text-secondary);
  white-space: nowrap;
  flex-shrink: 0;
  pointer-events: none;
}

:root.light-theme .vault-item-kind {
  background: rgba(0, 0, 0, 0.035);
}

.vault-item-card.selected .vault-item-kind {
  background: rgba(10, 132, 255, 0.14);
  border-color: rgba(10, 132, 255, 0.28);
  color: #5ac8fa;
  font-weight: 500;
}

:root.light-theme .vault-item-card.selected .vault-item-kind {
  color: #007aff;
}

.vault-card-desc {
  grid-column: 2 / 4;
  grid-row: 2;
  min-width: 0;
  pointer-events: none;
}

/* 锁屏 / 初始化鉴权卡片 */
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
  max-width: 390px;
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

.password-input-wrapper input,
.reset-dialog-body .form-group input {
  width: 100%;
  height: 38px;
  padding: 0 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.05);
  color: var(--text-primary);
  font: inherit;
  font-size: 13.5px;
  outline: none;
  transition: all var(--transition-fast);
}

.password-input-wrapper input {
  padding-right: 38px;
}

:root.light-theme .password-input-wrapper input,
:root.light-theme .reset-dialog-body .form-group input {
  background: rgba(0, 0, 0, 0.03);
}

.password-input-wrapper input:focus,
.reset-dialog-body .form-group input:focus {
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

/* 注销弹窗：复用全局 .modal-card 结构并保留红色边框强调 */
.reset-dialog-card {
  width: min(440px, calc(100vw - 48px));
  max-width: 440px;
  border-color: rgba(255, 69, 58, 0.32);
}

.reset-dialog-card .modal-header {
  border-bottom: none;
  padding: 20px 24px 0;
}

.reset-dialog-card .modal-header h3 {
  font-size: 17px;
  color: var(--danger);
}

.reset-dialog-body {
  padding: 14px 24px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.reset-warning-text {
  font-size: 13.5px;
  color: var(--text-secondary);
  line-height: 1.6;
  margin: 0;
}

.reset-warning-text strong {
  color: var(--text-primary);
}

.reset-dialog-card .modal-footer {
  border-top: none;
  padding: 0 24px 20px;
}
</style>
