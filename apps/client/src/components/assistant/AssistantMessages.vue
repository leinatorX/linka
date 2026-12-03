<script setup lang="ts">
import { Check, ChevronDown, FileText, Link, SquareTerminal, Tag, Video, X } from "@lucide/vue";
import type { Directive } from "vue";
import { useI18n } from "vue-i18n";
import type { AssistantUiMessage } from "../../composables/useAssistant";
import { renderAssistantMarkdownToElement } from "../../utils/markdown";
import { toSafeHttpUrl, toSafeInlineImageSrc } from "../../utils/safeUrl";
import { parseRichTextSegments, type RichTextSegment } from "./assistantRichText";
import type { SlashCommandItem } from "./AssistantPanel.vue";

const props = defineProps<{
  assistantMessages: AssistantUiMessage[];
  slashCommands: SlashCommandItem[];
  isAssistantLoading: boolean;
}>();
const emit = defineEmits<{
  toggleReasoningCollapsed: [index: number];
  confirmAction: [action: string, index: number];
  cancelAction: [index: number];
  previewImage: [url: string];
}>();
const { t } = useI18n();

// 使用原生 setHTML() + 按需 DOMPurify 回退指令安全渲染 Markdown，替代 v-html
const vSafeMarkdown: Directive<HTMLElement, string> = {
  mounted(el, binding) {
    void renderAssistantMarkdownToElement(el, binding.value ?? "");
  },
  updated(el, binding) {
    if (binding.value !== binding.oldValue) {
      void renderAssistantMarkdownToElement(el, binding.value ?? "");
    }
  }
};

function formatFileSize(size: number) {
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}
function segments(text: string): RichTextSegment[] {
  return parseRichTextSegments(text, props.slashCommands);
}
</script>

<template>
  <div class="message-list">
    <div v-if="assistantMessages.length === 0" class="assistant-welcome">
      <h3>{{ t("assistant.welcome") }}</h3>
    </div>
    <div v-for="(message, index) in assistantMessages" :key="index" class="message" :class="message.role">
      <div class="message-content">
        <div v-if="message.reasoning" class="message-reasoning" :class="{ collapsed: message.reasoningCollapsed }">
          <button class="message-reasoning-toggle" type="button" @click="emit('toggleReasoningCollapsed', index)">
            <span>{{ message.streaming ? t("assistant.thinking") : t("assistant.thoughtDone") }}</span>
            <ChevronDown :size="14" />
          </button>
          <p v-if="!message.reasoningCollapsed">
            {{ message.reasoning }}<span v-if="message.streaming && !message.text" class="stream-cursor"></span>
          </p>
        </div>
        <div
          v-if="message.role === 'assistant' && message.streaming && !message.text && !message.reasoning"
          class="assistant-waiting"
          :class="{ 'has-status': Boolean(message.statusText) }"
          :aria-label="t('assistant.processingAria')"
        >
          <div v-if="message.statusText" class="assistant-status-text">
            <span class="status-pulse-dot"></span><span>{{ message.statusText }}</span>
          </div>
          <template v-else>
            <span class="assistant-waiting-dot"></span><span class="assistant-waiting-dot"></span
            ><span class="assistant-waiting-dot"></span>
          </template>
        </div>
        <!-- 通过 v-safe-markdown 使用原生 setHTML() 或按需 DOMPurify 安全写入，彻底移除 v-html -->
        <div
          v-else-if="message.role === 'assistant' && (message.text || !message.reasoning)"
          v-safe-markdown="message.text"
          class="markdown-body"
        ></div>
        <p v-else-if="message.text || !message.reasoning">
          <template v-for="(seg, i) in segments(message.text)" :key="i">
            <span v-if="seg.type === 'command'" class="user-slash-command"
              ><SquareTerminal :size="16" />{{ seg.name!.substring(1) }}</span
            >
            <span
              v-else-if="seg.type === 'bookmark' || seg.type === 'category'"
              class="user-slash-command mention-badge"
            >
              <Link v-if="seg.type === 'bookmark'" :size="16" /><Tag v-else :size="16" />{{ seg.name }}
            </span>
            <template v-else>{{ seg.text }}</template>
          </template>
          <span v-if="message.streaming" class="stream-cursor"></span>
        </p>
        <div v-if="message.attachments?.length" class="attachment-list message-attachment-list">
          <div
            v-for="attachment in message.attachments"
            :key="attachment.id"
            class="attachment-chip readonly"
            :class="{ image: attachment.kind === 'image' }"
          >
            <!-- 历史消息里的附件地址来自接口数据，只渲染内嵌位图或 http(s) 图片 -->
            <img
              v-if="attachment.kind === 'image' && toSafeInlineImageSrc(attachment.dataUrl)"
              :src="toSafeInlineImageSrc(attachment.dataUrl)"
              :alt="attachment.name"
              class="previewable-image"
              @click="emit('previewImage', toSafeInlineImageSrc(attachment.dataUrl))"
            />
            <div v-else class="attachment-icon">
              <Video v-if="attachment.kind === 'video'" :size="16" /><FileText v-else :size="16" />
            </div>
            <div v-if="attachment.kind !== 'image'" class="attachment-meta">
              <strong>{{ attachment.name }}</strong
              ><span>{{ formatFileSize(attachment.size) }}</span>
            </div>
          </div>
        </div>
        <div v-if="message.results?.length" class="result-list">
          <a
            v-for="result in message.results"
            :key="result.id"
            :href="toSafeHttpUrl(result.url)"
            target="_blank"
            rel="noopener noreferrer"
            >{{ result.title }}<span>{{ result.category }}</span></a
          >
        </div>
        <div v-if="message.confirmationRequest" class="confirmation-card">
          <button
            class="btn-primary"
            :disabled="isAssistantLoading"
            @click="emit('confirmAction', message.confirmationRequest, index)"
          >
            <Check :size="16" />{{ message.confirmationRequest }}
          </button>
          <button class="btn-secondary" :disabled="isAssistantLoading" @click="emit('cancelAction', index)">
            <X :size="16" />{{ t("assistant.cancel") }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
