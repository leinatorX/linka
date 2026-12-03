import { computed, ref } from "vue";
import {
  createAssistantConversation,
  deleteAssistantConversation,
  deleteAssistantConversations,
  getAssistantConversation,
  listAssistantConversations,
  streamAssistantMessage,
  updateAssistantConversationTitle
} from "../api";
import type { AssistantAttachment, AssistantAttachmentKind, AssistantConversation, Bookmark } from "../types";

export interface AssistantUiMessage {
  role: "user" | "assistant";
  text: string;
  attachments?: AssistantAttachment[];
  reasoning?: string;
  reasoningCollapsed?: boolean;
  results?: Bookmark[];
  streaming?: boolean;
  statusText?: string;
  confirmationRequest?: string;
}

interface UseAssistantOptions {
  loadBookmarks: () => Promise<void>;
  loadCategories?: () => Promise<void>;
  getActiveCategory?: () => string;
}

const maxAttachmentCount = 4;
const maxAttachmentSize = 8 * 1024 * 1024;
const maxAttachmentTotalSize = 24 * 1024 * 1024;

function getAttachmentKind(mimeType: string): AssistantAttachmentKind {
  if (mimeType.startsWith("image/")) {
    return "image";
  }
  if (mimeType.startsWith("video/")) {
    return "video";
  }
  return "file";
}

function createClientId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  return `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("读取附件失败"));
    reader.readAsDataURL(file);
  });
}

export function useAssistant(options: UseAssistantOptions) {
  const assistantInput = ref("");
  const assistantOpen = ref(false);
  const assistantModel = ref("");
  const assistantEffort = ref("默认");
  const assistantEffortOptions = ["关闭", "默认", "低", "中", "高", "最大"];
  const modelSelectOpen = ref(false);
  const effortSelectOpen = ref(false);
  const assistantConversations = ref<AssistantConversation[]>([]);
  const activeConversationId = ref<string | null>(null);
  const assistantHistoryOpen = ref(false);
  const assistantHistoryManage = ref(false);
  const selectedConversationIds = ref<Set<string>>(new Set());
  const historySearchInput = ref("");
  // 留空：空状态由 AssistantPanel 中的欢迎页承担，避免在对话流中混入占位气泡。
  const assistantMessages = ref<AssistantUiMessage[]>([]);
  const assistantAttachments = ref<AssistantAttachment[]>([]);
  const isAssistantLoading = ref(false);
  let currentAbortController: AbortController | null = null;
  // 会话版本：切换会话、新建会话或退出登录时递增，旧的流式回调据此失效。
  let conversationVersion = 0;
  // 附件读取是异步的，串行处理才能让每次配额计算都基于上一批的最终结果。
  let attachQueue: Promise<void> = Promise.resolve();

  const activeConversation = computed(() =>
    assistantConversations.value.find((conversation) => conversation.id === activeConversationId.value)
  );
  const filteredAssistantConversations = computed(() => {
    const keyword = historySearchInput.value.trim().toLowerCase();
    if (!keyword) {
      return assistantConversations.value;
    }

    return assistantConversations.value.filter((conversation) => conversation.title.toLowerCase().includes(keyword));
  });

  function addAssistantNotice(message: string) {
    assistantMessages.value.unshift({
      role: "assistant",
      text: message
    });
  }

  function toggleModelSelect(event: Event) {
    event.stopPropagation();
    modelSelectOpen.value = !modelSelectOpen.value;
    effortSelectOpen.value = false;
  }

  function toggleEffortSelect(event: Event) {
    event.stopPropagation();
    effortSelectOpen.value = !effortSelectOpen.value;
    modelSelectOpen.value = false;
  }

  function closeDropdowns() {
    modelSelectOpen.value = false;
    effortSelectOpen.value = false;
  }

  async function loadAssistantConversations(optionsArg: { openFirst?: boolean } = {}) {
    const result = await listAssistantConversations();
    assistantConversations.value = result.conversations;

    if (optionsArg.openFirst && !activeConversationId.value && result.conversations.length) {
      await openAssistantConversation(result.conversations[0].id);
    }
  }

  async function openAssistantConversation(conversationId: string) {
    const version = ++conversationVersion;
    // 切换会话时中止仍在生成的回复，避免旧会话的流继续写入新会话的消息列表。
    stopAssistant();
    const result = await getAssistantConversation(conversationId);
    if (version !== conversationVersion) return;
    activeConversationId.value = result.conversation.id;
    assistantHistoryOpen.value = false;
    assistantHistoryManage.value = false;
    // 空会话同样交给欢迎页展示，不写入占位气泡。
    // 不用 toReversed()：缺少该方法的浏览器会让历史加载整体失败。
    assistantMessages.value = result.messages
      .slice()
      .reverse()
      .map((message) => ({
        role: message.role,
        text: message.content,
        attachments: message.attachments
      }));
  }

  async function startNewAssistantConversation() {
    const version = ++conversationVersion;
    stopAssistant();
    // 新会话不继承上一个会话的草稿附件，避免把附件误发到另一个会话。
    assistantAttachments.value = [];
    const result = await createAssistantConversation();
    if (version !== conversationVersion) return;
    activeConversationId.value = result.conversation.id;
    assistantConversations.value = [result.conversation, ...assistantConversations.value];
    assistantHistoryOpen.value = false;
    assistantHistoryManage.value = false;
    // 新建会话的欢迎页交给 AssistantPanel 渲染，这里保持消息列表为空。
    assistantMessages.value = [];
    assistantOpen.value = true;
  }

  /** 退出登录或登录失效时调用：中止生成并清空所有会话相关的本地状态。 */
  function resetAssistantSession() {
    conversationVersion++;
    stopAssistant();
    isAssistantLoading.value = false;
    assistantConversations.value = [];
    activeConversationId.value = null;
    assistantMessages.value = [];
    assistantAttachments.value = [];
    assistantInput.value = "";
    assistantHistoryOpen.value = false;
    assistantHistoryManage.value = false;
    selectedConversationIds.value = new Set();
    historySearchInput.value = "";
    assistantOpen.value = false;
  }

  function toggleAssistantHistory() {
    assistantHistoryOpen.value = !assistantHistoryOpen.value;
    assistantHistoryManage.value = false;
    selectedConversationIds.value = new Set();
    historySearchInput.value = "";
  }

  function toggleConversationSelected(conversationId: string) {
    const next = new Set(selectedConversationIds.value);
    if (next.has(conversationId)) {
      next.delete(conversationId);
    } else {
      next.add(conversationId);
    }
    selectedConversationIds.value = next;
  }

  async function removeSelectedConversations() {
    const ids = [...selectedConversationIds.value];
    if (!ids.length) {
      return;
    }

    await deleteAssistantConversations(ids);
    selectedConversationIds.value = new Set();
    await loadAssistantConversations();

    if (activeConversationId.value && ids.includes(activeConversationId.value)) {
      activeConversationId.value = null;
      assistantMessages.value = [
        {
          role: "assistant",
          text: "历史记录已删除，可以开始新的对话。"
        }
      ];
    }
  }

  async function renameAssistantConversation(conversationId: string, title: string) {
    const normalizedTitle = title.replace(/\s+/g, " ").trim();
    if (!normalizedTitle) {
      addAssistantNotice("历史记录标题不能为空。");
      return;
    }

    try {
      const result = await updateAssistantConversationTitle(conversationId, normalizedTitle);
      assistantConversations.value = assistantConversations.value.map((conversation) =>
        conversation.id === conversationId ? result.conversation : conversation
      );
    } catch (error) {
      addAssistantNotice(error instanceof Error ? error.message : "历史记录标题修改失败。");
    }
  }

  async function removeAssistantConversation(conversationId: string) {
    try {
      await deleteAssistantConversation(conversationId);
      assistantConversations.value = assistantConversations.value.filter(
        (conversation) => conversation.id !== conversationId
      );
      const nextSelectedConversationIds = new Set(selectedConversationIds.value);
      nextSelectedConversationIds.delete(conversationId);
      selectedConversationIds.value = nextSelectedConversationIds;

      if (activeConversationId.value === conversationId) {
        activeConversationId.value = null;
        assistantMessages.value = [
          {
            role: "assistant",
            text: "历史记录已删除，可以开始新的对话。"
          }
        ];
      }
    } catch (error) {
      addAssistantNotice(error instanceof Error ? error.message : "历史记录删除失败。");
    }
  }

  async function attachAssistantFiles(files: FileList | File[]) {
    const nextFiles = Array.from(files);
    if (!nextFiles.length) {
      return;
    }

    // 串行执行：并发选取多批文件时，每批都会基于上一批的最终结果计算剩余配额。
    attachQueue = attachQueue.then(async () => {
      const currentSize = assistantAttachments.value.reduce((sum, item) => sum + item.size, 0);
      let acceptedSize = currentSize;
      const remainingSlots = maxAttachmentCount - assistantAttachments.value.length;
      const acceptedFiles = nextFiles.slice(0, Math.max(0, remainingSlots)).filter((file) => {
        if (file.size > maxAttachmentSize || acceptedSize + file.size > maxAttachmentTotalSize) {
          return false;
        }
        acceptedSize += file.size;
        return true;
      });

      if (!acceptedFiles.length) {
        addAssistantNotice(
          `附件数量或体积超过限制：最多 ${maxAttachmentCount} 个文件，单个不超过 ${maxAttachmentSize / 1024 / 1024}MB，总计不超过 ${maxAttachmentTotalSize / 1024 / 1024}MB。`
        );
        return;
      }

      let attachments: AssistantAttachment[];
      try {
        attachments = await Promise.all(
          acceptedFiles.map(async (file) => ({
            id: createClientId(),
            name: file.name || "未命名附件",
            mimeType: file.type || "application/octet-stream",
            size: file.size,
            dataUrl: await readFileAsDataUrl(file),
            kind: getAttachmentKind(file.type || "")
          }))
        );
      } catch {
        addAssistantNotice("附件读取失败，请重新选择文件。");
        return;
      }

      assistantAttachments.value = [...assistantAttachments.value, ...attachments];

      if (acceptedFiles.length < nextFiles.length) {
        addAssistantNotice("部分附件因为数量或体积限制没有添加。");
      }
    });
    await attachQueue;
  }

  function removeAssistantAttachment(attachmentId: string) {
    assistantAttachments.value = assistantAttachments.value.filter((item) => item.id !== attachmentId);
  }

  async function askAssistant() {
    const message = assistantInput.value.trim();
    if (!message && assistantAttachments.value.length === 0) {
      return;
    }

    if (isAssistantLoading.value) {
      return;
    }

    const attachments = [...assistantAttachments.value];
    assistantMessages.value.unshift({ role: "user", text: message || "请分析这些附件。", attachments });
    // 始终通过这个稳定引用更新流式消息，不依赖"列表首条"的位置假设。
    const streamingMessage: AssistantUiMessage = {
      role: "assistant",
      text: "",
      reasoningCollapsed: false,
      streaming: true
    };
    assistantMessages.value.unshift(streamingMessage);
    assistantInput.value = "";
    assistantAttachments.value = [];
    assistantOpen.value = true;
    isAssistantLoading.value = true;
    const version = conversationVersion;

    try {
      currentAbortController = new AbortController();
      await streamAssistantMessage(
        {
          conversationId: activeConversationId.value ?? undefined,
          message: message || "请分析这些附件。",
          activeCategory: options.getActiveCategory?.(),
          attachments,
          model: assistantModel.value || undefined,
          effort: assistantEffort.value
        },
        {
          onMeta(data) {
            // 只有用户没有切换会话时才更新活动会话，避免把别的会话顶成当前会话。
            if (version === conversationVersion) {
              activeConversationId.value = data.conversation.id;
            }
            assistantConversations.value = [
              data.conversation,
              ...assistantConversations.value.filter((conversation) => conversation.id !== data.conversation.id)
            ];
          },
          onStatus(data) {
            streamingMessage.statusText = data.text;
          },
          onReasoning(data) {
            streamingMessage.reasoningCollapsed = false;
            streamingMessage.reasoning = `${streamingMessage.reasoning ?? ""}${data.text}`;
          },
          onDelta(data) {
            streamingMessage.statusText = undefined;
            streamingMessage.text += data.text;
          },
          onDone(response) {
            streamingMessage.streaming = false;
            streamingMessage.statusText = undefined;
            streamingMessage.reasoningCollapsed = Boolean(streamingMessage.reasoning);
            streamingMessage.text = response.message || streamingMessage.text;
            streamingMessage.results = response.results ?? (response.bookmark ? [response.bookmark] : undefined);
            streamingMessage.confirmationRequest = response.action;
            if (response.conversation) {
              assistantConversations.value = [
                response.conversation,
                ...assistantConversations.value.filter((conversation) => conversation.id !== response.conversation?.id)
              ];
            }
            if (response.type === "bookmark_saved" || response.changed) {
              options.loadBookmarks();
            }
            if (response.categoriesChanged) {
              options.loadCategories?.();
            }
          },
          onError(messageText) {
            streamingMessage.streaming = false;
            streamingMessage.statusText = undefined;
            streamingMessage.reasoningCollapsed = Boolean(streamingMessage.reasoning);
            streamingMessage.text = messageText;
          }
        },
        { signal: currentAbortController.signal }
      );
      if (version === conversationVersion) {
        isAssistantLoading.value = false;
        void loadAssistantConversations();
      }
    } catch (error: any) {
      if (error.name === "AbortError") {
        streamingMessage.text += " [已终止]";
      } else {
        Object.assign(streamingMessage, {
          role: "assistant",
          text: error instanceof Error ? error.message : "助手暂时不可用"
        });
      }
    } finally {
      currentAbortController = null;
      streamingMessage.streaming = false;
      streamingMessage.reasoningCollapsed = Boolean(streamingMessage.reasoning);
      if (version === conversationVersion) {
        isAssistantLoading.value = false;
      }
    }
  }

  function toggleReasoningCollapsed(index: number) {
    if (assistantMessages.value[index]) {
      assistantMessages.value[index].reasoningCollapsed = !assistantMessages.value[index].reasoningCollapsed;
    }
  }

  function stopAssistant() {
    if (currentAbortController) {
      currentAbortController.abort();
      currentAbortController = null;
    }
    // 会话版本已变时旧流的 finally 不会再负责复位，这里直接清掉加载态。
    isAssistantLoading.value = false;
  }

  return {
    assistantInput,
    assistantOpen,
    assistantModel,
    assistantEffort,
    assistantEffortOptions,
    modelSelectOpen,
    effortSelectOpen,
    assistantConversations,
    activeConversationId,
    assistantHistoryOpen,
    assistantHistoryManage,
    selectedConversationIds,
    historySearchInput,
    assistantMessages,
    assistantAttachments,
    isAssistantLoading,
    activeConversation,
    filteredAssistantConversations,
    addAssistantNotice,
    toggleModelSelect,
    toggleEffortSelect,
    closeDropdowns,
    loadAssistantConversations,
    openAssistantConversation,
    startNewAssistantConversation,
    resetAssistantSession,
    toggleAssistantHistory,
    toggleConversationSelected,
    removeSelectedConversations,
    renameAssistantConversation,
    removeAssistantConversation,
    attachAssistantFiles,
    removeAssistantAttachment,
    askAssistant,
    stopAssistant,
    toggleReasoningCollapsed
  };
}
