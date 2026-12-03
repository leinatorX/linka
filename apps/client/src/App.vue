<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import AppTopbar from "./components/AppTopbar.vue";
import LoginPage from "./components/auth/LoginPage.vue";
import ForcePasswordChange from "./components/auth/ForcePasswordChange.vue";
import AssistantPanel from "./components/assistant/AssistantPanel.vue";
import BookmarkLibrary from "./components/bookmarks/BookmarkLibrary.vue";
import ToastContainer from "./components/common/ToastContainer.vue";
import GeneralSettings from "./components/settings/GeneralSettings.vue";
import AccountSettings from "./components/settings/AccountSettings.vue";
import AddBookmarkModal from "./components/settings/AddBookmarkModal.vue";
import AiModelModal from "./components/settings/AiModelModal.vue";
import AiProviderSettings from "./components/settings/AiProviderSettings.vue";
import BookmarkSettings from "./components/settings/BookmarkSettings.vue";
import CategorySettings from "./components/settings/CategorySettings.vue";
import DeleteProviderModal from "./components/settings/DeleteProviderModal.vue";
import EditBookmarkModal from "./components/settings/EditBookmarkModal.vue";
import SettingsPage from "./components/settings/SettingsPage.vue";
import ToolboxContainer from "./tools/ToolboxContainer.vue";
import { RouterLink, RouterView } from "vue-router";
import { UNAUTHENTICATED_EVENT } from "./api";
import { useVault, useVaultSession } from "./composables/useVault";

import { useAiSettings } from "./composables/useAiSettings";
import { useAssistant } from "./composables/useAssistant";
import { useAuth } from "./composables/useAuth";
import { useBookmarks } from "./composables/useBookmarks";
import { useCategories } from "./composables/useCategories";
import { useToast } from "./composables/useToast";
import { useTheme } from "./composables/useTheme";

type SettingsTab = "general" | "categories" | "manage_bookmarks" | "ai" | "account";
const HOME_CATEGORY = "首页";

const route = useRoute();
const router = useRouter();
const settingsTab = ref<SettingsTab>("account");
const showToolbox = ref(false);
const isLibraryPage = computed(() => route.name === "vault" || route.name === "rules");
const { lock: lockVaultSession } = useVault();
useVaultSession();
const isSettingsPage = computed(() => route.path === "/settings");

const { t } = useI18n();

const { toasts, showToast } = useToast();
const { theme, applyTheme } = useTheme();

const {
  authLoading,
  authUser,
  loginUsername,
  loginPassword,
  pendingCurrentPassword,
  rememberUsername,
  autoLogin,
  loginMessage,
  isLoginSaving,
  accountUsername,
  accountAvatarUrl,
  accountCurrentPassword,
  accountNewPassword,
  accountConfirmPassword,
  accountMessage,
  avatarMessage,
  isAccountSaving,
  isAvatarSaving,
  loadCurrentUser,
  signIn,
  signOut,
  saveAvatar,
  saveAccount,
  changePassword
} = useAuth();

let addAssistantNotice: (message: string) => void = () => {};
let reloadCategoriesFromAssistant: () => Promise<void> = async () => {};

const {
  bookmarks,
  searchInput,
  selectedCategory,
  showArchived,
  showAddBookmarkModal,
  settingsBookmarkUrl,
  settingsBookmarkTitle,
  settingsBookmarkCategory,
  settingsBookmarkFaviconUrl,
  settingsBookmarkShowOnHome,
  settingsMessage,
  isSettingsSaving,
  editingBookmarkId,
  editBookmarkData,
  failedIconIds,
  visibleBookmarks,
  markIconFailed,
  loadBookmarks,
  resetBookmarks,
  addBookmarkFromSettings,
  togglePinned,
  toggleArchived,
  removeBookmark,
  startEditingBookmark,
  saveEditedBookmark,
  search,
  toggleArchivedView
} = useBookmarks({
  loadAllBookmarks: () => isSettingsPage.value,
  onAssistantNotice(message) {
    addAssistantNotice(message);
  }
});

const {
  assistantInput,
  assistantOpen,
  assistantModel,
  assistantEffort,
  assistantEffortOptions,
  modelSelectOpen,
  effortSelectOpen,
  assistantHistoryOpen,
  assistantHistoryManage,
  activeConversationId,
  selectedConversationIds,
  historySearchInput,
  assistantMessages,
  assistantAttachments,
  isAssistantLoading,
  activeConversation,
  filteredAssistantConversations,
  addAssistantNotice: appendAssistantNotice,
  toggleModelSelect,
  toggleEffortSelect,
  closeDropdowns,
  loadAssistantConversations,
  openAssistantConversation,
  startNewAssistantConversation,
  toggleAssistantHistory,
  toggleConversationSelected,
  removeSelectedConversations,
  renameAssistantConversation,
  removeAssistantConversation,
  attachAssistantFiles,
  removeAssistantAttachment,
  askAssistant,
  stopAssistant,
  resetAssistantSession,
  toggleReasoningCollapsed
} = useAssistant({
  loadBookmarks,
  loadCategories: () => reloadCategoriesFromAssistant(),
  getActiveCategory: () => selectedCategory.value
});

addAssistantNotice = appendAssistantNotice;

const {
  aiSettingsMessage,
  isAiSettingsSaving,
  showAiModelModal,
  editingAiModel,
  aiModelFormData,
  aiSettingsForm,
  editingProviderId,
  showApiKey,
  revealedApiKeys,
  revealingApiKeyProviderIds,
  testStatus,
  testMessage,
  showDeleteConfirmModal,
  testingModelId,
  modelTestResults,
  lastSavedTime,
  activeAiProvider,
  availableModels,
  isApiKeyRevealed,
  toggleRevealApiKey,
  copyApiKeyValue,
  testProviderConnection,
  selectAiProvider,
  onModelDragStart,
  onModelDragEnter,
  onModelDragEnd,
  testModel,
  loadAiSettings,
  resetAiSettingsSession,
  addAiProvider,
  removeAiProvider,
  cancelDeleteProvider,
  confirmDeleteProvider,
  openAddAiModelModal,
  openEditAiModelModal,
  saveAiModelModal,
  removeAiModel,
  saveAiSettings,
  reorderProviders
} = useAiSettings({
  assistantModel,
  showToast
});

const {
  categories,
  editingCategoryNames,
  newCategoryName,
  loadCategories,
  addCategory,
  saveCategory,
  removeCategory,
  reorderCategories
} = useCategories({
  selectedCategory,
  loadBookmarks
});

reloadCategoriesFromAssistant = loadCategories;

async function initializeAppData() {
  await loadCategories();
  // 其余数据互不依赖，并行加载且各自兜底：书签加载失败不应连带跳过 AI 配置与历史。
  await Promise.allSettled([
    syncBookmarksFromRoute(),
    loadAiSettings(),
    loadAssistantConversations({ openFirst: true })
  ]);
}

async function syncBookmarksFromRoute() {
  if (!authUser.value) {
    return;
  }

  if (isLibraryPage.value) return;
  if (isSettingsPage.value) {
    await loadBookmarks({ all: true });
    return;
  }

  if (route.name === "category") {
    const slug = typeof route.params.slug === "string" ? route.params.slug : "";
    const category = categories.value.find((item) => item.slug === slug);
    if (!category) {
      if (categories.value.length > 0) {
        selectedCategory.value = HOME_CATEGORY;
        await router.replace("/");
      }
      return;
    }
    selectedCategory.value = category.name;
  } else {
    selectedCategory.value = HOME_CATEGORY;
  }

  await loadBookmarks();
}

function openSettings() {
  router.push("/settings");
}

function closeSettings() {
  router.push("/");
}

function toggleVault() {
  if (route.name === "vault") {
    router.push("/");
  } else {
    router.push("/vault");
  }
}

function toggleAgentRules() {
  if (route.name === "rules") {
    router.push("/");
  } else {
    router.push("/rules");
  }
}

function handleToggleArchived() {
  if (isLibraryPage.value) {
    toggleArchivedView();
    router.push("/");
  } else {
    toggleArchivedView();
  }
}

function openGuide() {
  window.open("https://github.com/leinatorX/linka", "_blank");
}

function clearModelTestResult(modelId: string) {
  delete modelTestResults.value[modelId];
}

async function handleLogin() {
  const user = await signIn();
  // 仍使用初始口令时先进入强制改密流程，暂不拉取业务数据。
  if (user && !user.mustChangePassword) {
    await initializeAppData();
  }
}

async function handleForcePasswordChange(payload: { currentPassword: string; newPassword: string }) {
  const changed = await changePassword(payload);
  if (changed) {
    await initializeAppData();
  }
}

watch(authUser, (user, previous) => {
  if (!user && previous) void lockVaultSession();
});

/** 清理属于上一个登录会话的本地敏感状态：保险箱、助手草稿与附件、已揭示的密钥、书签列表与弹窗。 */
function clearLocalSessionState() {
  void lockVaultSession();
  resetAssistantSession();
  resetBookmarks();
  // 已揭示的密钥与在途的揭示请求一并作废，防止登出后明文密钥再回到内存。
  resetAiSettingsSession();
  assistantOpen.value = false;
  settingsTab.value = "account";
}

async function handleLogout() {
  // 先清本地登录态并作废在途请求（不等待网络），再清理其余本地状态。
  const serverSignedOut = await signOut();
  clearLocalSessionState();
  await router.push("/");
  if (!serverSignedOut) {
    showToast(t("auth.logoutFailed"));
  }
}

/** 服务端返回登录失效（401 + UNAUTHENTICATED）时由请求层广播，这里统一处理。 */
function handleSessionExpired() {
  if (!authUser.value) return;
  void signOut();
  clearLocalSessionState();
  void router.push("/");
  showToast(t("auth.sessionExpired"));
}

onMounted(async () => {
  // 全局监听同步注册：不能放在 await 之后，否则初始化期间卸载会漏掉清理。
  document.addEventListener("click", closeDropdowns);
  window.addEventListener(UNAUTHENTICATED_EVENT, handleSessionExpired);
  await loadCurrentUser();
  if (authUser.value && !authUser.value.mustChangePassword) {
    await initializeAppData();
  }
});

watch(
  [
    () => route.name,
    () => route.params.slug,
    () => categories.value.map((category) => `${category.slug}:${category.name}`).join("|")
  ],
  () => {
    syncBookmarksFromRoute();
  }
);

onUnmounted(() => {
  document.removeEventListener("click", closeDropdowns);
  window.removeEventListener(UNAUTHENTICATED_EVENT, handleSessionExpired);
});
</script>

<template>
  <div v-if="authLoading" class="auth-loading">
    <img src="/logo.svg" alt="" />
    <span>{{ t("auth.checkingStatus") }}</span>
  </div>

  <LoginPage
    v-else-if="!authUser"
    v-model:username="loginUsername"
    v-model:password="loginPassword"
    v-model:remember-username="rememberUsername"
    v-model:auto-login="autoLogin"
    :message="loginMessage"
    :is-saving="isLoginSaving"
    @submit="handleLogin"
  />

  <ForcePasswordChange
    v-else-if="authUser.mustChangePassword"
    :username="authUser.username"
    :message="accountMessage"
    :is-saving="isAccountSaving"
    :initial-current-password="pendingCurrentPassword"
    @submit="handleForcePasswordChange"
    @logout="signOut"
  />

  <div v-else class="app-container">
    <AppTopbar
      v-model:search-input="searchInput"
      :show-archived="showArchived"
      :is-library-page="isLibraryPage"
      :is-settings-page="isSettingsPage"
      :current-user="authUser"
      :theme="theme"
      :categories="categories"
      :selected-category="selectedCategory"
      @change-theme="applyTheme"
      @search="search"
      @toggle-archived="handleToggleArchived"
      @toggle-toolbox="showToolbox = !showToolbox"
      @open-vault="toggleVault"
      @open-agent-rules="toggleAgentRules"
      @open-settings="openSettings"
    />

    <main class="app-shell" :class="{ 'settings-route': isSettingsPage, 'library-route': isLibraryPage }">
      <RouterView v-if="isLibraryPage" @show-toast="showToast" />
      <BookmarkLibrary
        v-else-if="!isSettingsPage"
        :bookmarks="visibleBookmarks"
        :categories="categories"
        :selected-category="selectedCategory"
        :show-archived="showArchived"
        :failed-icon-ids="failedIconIds"
        @toggle-pinned="togglePinned"
        @toggle-archived="toggleArchived"
        @remove-bookmark="removeBookmark"
        @mark-icon-failed="markIconFailed"
        @edit-bookmark="startEditingBookmark"
      />

      <SettingsPage v-else v-model:settings-tab="settingsTab" @open-guide="openGuide" @close-settings="closeSettings">
        <GeneralSettings
          v-if="settingsTab === 'general'"
          :ai-settings-form="aiSettingsForm"
          :is-ai-settings-saving="isAiSettingsSaving"
          @save-ai-settings="saveAiSettings"
        />

        <CategorySettings
          v-else-if="settingsTab === 'categories'"
          v-model:new-category-name="newCategoryName"
          :categories="categories"
          :editing-category-names="editingCategoryNames"
          @add-category="addCategory"
          @save-category="saveCategory"
          @remove-category="removeCategory"
          @reorder-categories="reorderCategories"
        />

        <AiProviderSettings
          v-else-if="settingsTab === 'ai'"
          v-model:show-api-key="showApiKey"
          :ai-settings-form="aiSettingsForm"
          :active-ai-provider="activeAiProvider"
          :editing-provider-id="editingProviderId"
          :is-ai-settings-saving="isAiSettingsSaving"
          :revealed-api-keys="revealedApiKeys"
          :revealing-api-key-provider-ids="revealingApiKeyProviderIds"
          :testing-model-id="testingModelId"
          :model-test-results="modelTestResults"
          :test-status="testStatus"
          :test-message="testMessage"
          :last-saved-time="lastSavedTime"
          :is-api-key-revealed="isApiKeyRevealed"
          @select-ai-provider="selectAiProvider"
          @add-ai-provider="addAiProvider"
          @remove-ai-provider="removeAiProvider"
          @toggle-reveal-api-key="toggleRevealApiKey"
          @copy-api-key-value="copyApiKeyValue"
          @test-provider-connection="testProviderConnection"
          @open-add-ai-model-modal="openAddAiModelModal"
          @open-edit-ai-model-modal="openEditAiModelModal"
          @remove-ai-model="removeAiModel"
          @model-drag-start="onModelDragStart"
          @model-drag-enter="onModelDragEnter"
          @model-drag-end="onModelDragEnd"
          @test-model="testModel"
          @clear-model-test-result="clearModelTestResult"
          @load-ai-settings="loadAiSettings"
          @save-ai-settings="saveAiSettings"
          @reorder-providers="reorderProviders"
        />

        <AccountSettings
          v-else-if="settingsTab === 'account'"
          v-model:username="accountUsername"
          v-model:avatar-url="accountAvatarUrl"
          v-model:current-password="accountCurrentPassword"
          v-model:new-password="accountNewPassword"
          v-model:confirm-password="accountConfirmPassword"
          :user="authUser"
          :message="accountMessage"
          :avatar-message="avatarMessage"
          :is-saving="isAccountSaving"
          :is-avatar-saving="isAvatarSaving"
          @save-avatar="saveAvatar"
          @save="saveAccount"
          @logout="handleLogout"
        />

        <BookmarkSettings
          v-else
          :bookmarks="bookmarks"
          @show-add-bookmark="showAddBookmarkModal = true"
          @start-editing-bookmark="startEditingBookmark"
          @remove-bookmark="removeBookmark"
        />
      </SettingsPage>
    </main>

    <AssistantPanel
      v-model:assistant-open="assistantOpen"
      v-model:assistant-history-open="assistantHistoryOpen"
      v-model:assistant-history-manage="assistantHistoryManage"
      v-model:history-search-input="historySearchInput"
      v-model:assistant-input="assistantInput"
      v-model:assistant-model="assistantModel"
      v-model:assistant-effort="assistantEffort"
      v-model:model-select-open="modelSelectOpen"
      v-model:effort-select-open="effortSelectOpen"
      :is-settings-page="isSettingsPage"
      :active-conversation="activeConversation"
      :filtered-conversations="filteredAssistantConversations"
      :active-conversation-id="activeConversationId"
      :selected-conversation-ids="selectedConversationIds"
      :assistant-messages="assistantMessages"
      :assistant-attachments="assistantAttachments"
      :is-assistant-loading="isAssistantLoading"
      :assistant-effort-options="assistantEffortOptions"
      :available-models="availableModels"
      @ask-assistant="askAssistant"
      @toggle-assistant-history="toggleAssistantHistory"
      @start-new-assistant-conversation="startNewAssistantConversation"
      @toggle-conversation-selected="toggleConversationSelected"
      @open-assistant-conversation="openAssistantConversation"
      @remove-selected-conversations="removeSelectedConversations"
      @rename-assistant-conversation="renameAssistantConversation"
      @remove-assistant-conversation="removeAssistantConversation"
      @attach-assistant-files="attachAssistantFiles"
      @remove-assistant-attachment="removeAssistantAttachment"
      @toggle-model-select="toggleModelSelect"
      @toggle-effort-select="toggleEffortSelect"
      @toggle-reasoning-collapsed="toggleReasoningCollapsed"
      @stop-assistant="stopAssistant"
    />
  </div>

  <AddBookmarkModal
    v-model:visible="showAddBookmarkModal"
    v-model:url="settingsBookmarkUrl"
    v-model:title="settingsBookmarkTitle"
    v-model:category="settingsBookmarkCategory"
    v-model:favicon-url="settingsBookmarkFaviconUrl"
    v-model:show-on-home="settingsBookmarkShowOnHome"
    :categories="categories"
    :is-saving="isSettingsSaving"
    :message="settingsMessage"
    @submit="addBookmarkFromSettings"
  />

  <EditBookmarkModal
    v-model:editing-bookmark-id="editingBookmarkId"
    :categories="categories"
    :edit-data="editBookmarkData"
    @submit="saveEditedBookmark"
  />

  <AiModelModal
    v-model:visible="showAiModelModal"
    :editing-ai-model="editingAiModel"
    :active-provider="activeAiProvider"
    :form-data="aiModelFormData"
    @save="saveAiModelModal"
  />

  <DeleteProviderModal
    v-model:visible="showDeleteConfirmModal"
    @confirm="confirmDeleteProvider"
    @cancel="cancelDeleteProvider"
  />

  <ToolboxContainer :is-open="showToolbox" @close="showToolbox = false" />

  <ToastContainer :toasts="toasts" />
</template>
