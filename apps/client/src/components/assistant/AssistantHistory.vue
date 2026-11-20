<script setup lang="ts">
import { Check, Pencil, Search, Trash2, X } from "@lucide/vue";
import { ref } from "vue";
import { useI18n } from "vue-i18n";
import ConfirmDialog from "../common/ConfirmDialog.vue";
import type { AssistantConversation } from "../../types";

defineProps<{
  filteredConversations: AssistantConversation[];
  activeConversationId: string | null;
  selectedConversationIds: Set<string>;
}>();
const historySearchInput = defineModel<string>("historySearchInput", { required: true });
const assistantHistoryManage = defineModel<boolean>("assistantHistoryManage", { required: true });
const emit = defineEmits<{
  toggleConversationSelected: [conversationId: string];
  openAssistantConversation: [conversationId: string];
  removeSelectedConversations: [];
  renameAssistantConversation: [conversationId: string, title: string];
  removeAssistantConversation: [conversationId: string];
}>();
const { t } = useI18n();
const editingConversationId = defineModel<string | null>("editingConversationId", { required: true });
const editingConversationTitle = defineModel<string>("editingConversationTitle", { required: true });
function openHistoryConversation(conversationId: string) {
  if (assistantHistoryManage.value || editingConversationId.value) return;
  emit("openAssistantConversation", conversationId);
}
function startEditingConversation(conversation: AssistantConversation) {
  editingConversationId.value = conversation.id;
  editingConversationTitle.value = conversation.title;
}
function cancelEditingConversation() {
  editingConversationId.value = null;
  editingConversationTitle.value = "";
}
function saveEditingConversation() {
  if (!editingConversationId.value) return;
  const title = editingConversationTitle.value.replace(/\s+/g, " ").trim();
  if (!title) return;
  emit("renameAssistantConversation", editingConversationId.value, title);
  cancelEditingConversation();
}
const pendingDeleteConversation = ref<AssistantConversation | null>(null);
function removeHistoryConversation(conversation: AssistantConversation) {
  pendingDeleteConversation.value = conversation;
}
function handleConfirmDeleteConversation() {
  if (pendingDeleteConversation.value) {
    emit("removeAssistantConversation", pendingDeleteConversation.value.id);
  }
  pendingDeleteConversation.value = null;
}
function handleCancelDeleteConversation() {
  pendingDeleteConversation.value = null;
}
</script>
<template>
  <div class="assistant-history-page">
    <div class="history-search">
      <Search :size="16" />
      <input v-model="historySearchInput" :placeholder="t('assistant.searchHistory')" />
    </div>
    <div class="history-actions">
      <span>{{ t("assistant.history") }}</span>
      <button class="mini-button" @click="assistantHistoryManage = !assistantHistoryManage">
        {{ assistantHistoryManage ? t("assistant.done") : t("assistant.manage") }}
      </button>
    </div>
    <div class="history-list">
      <div
        v-for="conversation in filteredConversations"
        :key="conversation.id"
        class="history-item"
        :class="{ active: activeConversationId === conversation.id }"
        role="button"
        tabindex="0"
        @click="openHistoryConversation(conversation.id)"
        @keydown.enter.prevent="openHistoryConversation(conversation.id)"
      >
        <input
          v-if="assistantHistoryManage"
          type="checkbox"
          :checked="selectedConversationIds.has(conversation.id)"
          @click.stop="$emit('toggleConversationSelected', conversation.id)"
        />
        <div class="history-item-main">
          <form
            v-if="editingConversationId === conversation.id"
            class="history-title-edit"
            @submit.prevent.stop="saveEditingConversation"
          >
            <input
              v-model="editingConversationTitle"
              maxlength="80"
              autofocus
              @click.stop
              @keydown.enter.prevent.stop="saveEditingConversation"
              @keydown.esc.prevent.stop="cancelEditingConversation"
            />
            <button type="submit" class="history-icon-btn" title="保存标题" @click.stop>
              <Check :size="15" />
            </button>
            <button type="button" class="history-icon-btn" title="取消修改" @click.stop="cancelEditingConversation">
              <X :size="15" />
            </button>
          </form>
          <template v-else>
            <strong>{{ conversation.title }}</strong>
            <span>{{ new Date(conversation.updatedAt).toLocaleString() }}</span>
          </template>
        </div>
        <div v-if="!assistantHistoryManage && editingConversationId !== conversation.id" class="history-item-actions">
          <button
            type="button"
            class="history-icon-btn"
            title="修改标题"
            @click.stop="startEditingConversation(conversation)"
          >
            <Pencil :size="15" />
          </button>
          <button
            type="button"
            class="history-icon-btn danger"
            title="删除历史记录"
            @click.stop="removeHistoryConversation(conversation)"
          >
            <Trash2 :size="15" />
          </button>
        </div>
      </div>
      <div v-if="filteredConversations.length === 0" class="history-empty">
        {{ t("assistant.emptyHistory") }}
      </div>
    </div>
    <div v-if="assistantHistoryManage" class="history-manage-bar">
      <span>{{ t("assistant.selected") }}{{ selectedConversationIds.size }}{{ t("assistant.items") }}</span>
      <button
        class="mini-button danger"
        :disabled="selectedConversationIds.size === 0"
        @click="$emit('removeSelectedConversations')"
      >
        {{ t("assistant.batchDelete") }}
      </button>
    </div>
    <ConfirmDialog
      :visible="Boolean(pendingDeleteConversation)"
      :title="t('common.confirmDelete')"
      :message="pendingDeleteConversation ? `删除历史记录“${pendingDeleteConversation.title}”？` : ''"
      :confirm-text="t('common.delete')"
      @confirm="handleConfirmDeleteConversation"
      @cancel="handleCancelDeleteConversation"
    />
  </div>
</template>
