import { randomUUID } from "node:crypto";
import { db, toAssistantConversation, toAssistantMessage } from "../db.js";
import type { AssistantConversationRecord, AssistantMessageRecord } from "../db.js";
import type { AssistantAttachment } from "./ai.js";

const selectConversations = db.prepare(
  "SELECT * FROM assistant_conversations WHERE user_id = ? ORDER BY updated_at DESC"
);
const selectConversationById = db.prepare("SELECT * FROM assistant_conversations WHERE id = ? AND user_id = ?");
const selectMessagesByConversationId = db.prepare(
  "SELECT * FROM assistant_messages WHERE conversation_id = ? ORDER BY created_at ASC"
);
const insertConversation = db.prepare(`
  INSERT INTO assistant_conversations (id, user_id, title, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?)
`);
const updateConversation = db.prepare(
  "UPDATE assistant_conversations SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?"
);
const touchConversation = db.prepare("UPDATE assistant_conversations SET updated_at = ? WHERE id = ? AND user_id = ?");
const deleteConversationRecord = db.prepare("DELETE FROM assistant_conversations WHERE id = ? AND user_id = ?");
const deleteMessagesByConversationId = db.prepare("DELETE FROM assistant_messages WHERE conversation_id = ?");
const insertMessage = db.prepare(`
  INSERT INTO assistant_messages (id, conversation_id, role, content, created_at)
  VALUES (?, ?, ?, ?, ?)
`);

interface StoredAssistantMessageContent {
  type: "linka_assistant_message";
  version: 1;
  text: string;
  attachments?: AssistantAttachment[];
}

function createTitle(message: string) {
  const normalized = message.replace(/\s+/g, " ").trim();
  return normalized.slice(0, 28) || "新对话";
}

function encodeMessageContent(content: string, attachments: AssistantAttachment[] = []) {
  if (!attachments.length) {
    return content;
  }

  return JSON.stringify({
    type: "linka_assistant_message",
    version: 1,
    text: content,
    attachments
  } satisfies StoredAssistantMessageContent);
}

function decodeMessageContent(content: string) {
  try {
    const parsed = JSON.parse(content) as Partial<StoredAssistantMessageContent>;
    if (parsed.type === "linka_assistant_message" && typeof parsed.text === "string") {
      return {
        text: parsed.text,
        attachments: Array.isArray(parsed.attachments) ? parsed.attachments : []
      };
    }
  } catch {
    // 旧历史记录是纯文本，直接按文本返回。
  }

  return {
    text: content,
    attachments: []
  };
}

function toAssistantUiMessage(record: AssistantMessageRecord) {
  const message = toAssistantMessage(record);
  const decoded = decodeMessageContent(message.content);

  return {
    ...message,
    content: decoded.text,
    attachments: decoded.attachments
  };
}

export function listAssistantConversations(userId: string) {
  return (selectConversations.all(userId) as AssistantConversationRecord[]).map(toAssistantConversation);
}

export function createAssistantConversation(userId: string, title = "新对话") {
  const now = new Date().toISOString();
  const id = randomUUID();
  insertConversation.run(id, userId, title, now, now);
  return toAssistantConversation(selectConversationById.get(id, userId) as AssistantConversationRecord);
}

export function getAssistantConversation(id: string, userId: string) {
  const conversation = selectConversationById.get(id, userId) as AssistantConversationRecord | undefined;
  if (!conversation) {
    return null;
  }

  return {
    conversation: toAssistantConversation(conversation),
    messages: (selectMessagesByConversationId.all(id) as AssistantMessageRecord[]).map(toAssistantUiMessage)
  };
}

export function ensureAssistantConversation(userId: string, conversationId: string | undefined, firstMessage: string) {
  if (conversationId) {
    const existing = selectConversationById.get(conversationId, userId) as AssistantConversationRecord | undefined;
    if (existing) {
      return toAssistantConversation(existing);
    }
  }

  return createAssistantConversation(userId, createTitle(firstMessage));
}

export function updateAssistantConversationAutoTitle(
  userId: string,
  conversationId: string,
  firstMessage: string,
  title: string
) {
  const normalizedTitle = title.replace(/\s+/g, " ").trim();
  if (!normalizedTitle) {
    return null;
  }

  const conversation = selectConversationById.get(conversationId, userId) as AssistantConversationRecord | undefined;
  if (!conversation) {
    return null;
  }

  const fallbackTitle = createTitle(firstMessage);
  if (conversation.title !== "新对话" && conversation.title !== fallbackTitle) {
    return toAssistantConversation(conversation);
  }

  if (conversation.title === normalizedTitle) {
    return toAssistantConversation(conversation);
  }

  const now = new Date().toISOString();
  updateConversation.run(normalizedTitle, now, conversationId, userId);
  return toAssistantConversation(selectConversationById.get(conversationId, userId) as AssistantConversationRecord);
}

export function updateAssistantConversationTitle(userId: string, conversationId: string, title: string) {
  const normalizedTitle = title.replace(/\s+/g, " ").trim();
  if (!normalizedTitle) {
    return null;
  }

  const conversation = selectConversationById.get(conversationId, userId) as AssistantConversationRecord | undefined;
  if (!conversation) {
    return null;
  }

  const now = new Date().toISOString();
  updateConversation.run(normalizedTitle, now, conversationId, userId);
  return toAssistantConversation(selectConversationById.get(conversationId, userId) as AssistantConversationRecord);
}

export function addAssistantMessage(
  userId: string,
  conversationId: string,
  role: "user" | "assistant",
  content: string,
  attachments: AssistantAttachment[] = []
) {
  // 会话可能已被删除：这时不再写入消息，避免产生孤儿记录或外键报错中断整个流式响应。
  const existingConversation = selectConversationById.get(conversationId, userId) as
    AssistantConversationRecord | undefined;
  if (!existingConversation) {
    return null;
  }

  const now = new Date().toISOString();
  const id = randomUUID();
  insertMessage.run(id, conversationId, role, encodeMessageContent(content, attachments), now);
  touchConversation.run(now, conversationId, userId);

  if (role === "user") {
    const conversation = selectConversationById.get(conversationId, userId) as AssistantConversationRecord | undefined;
    if (conversation?.title === "新对话") {
      updateConversation.run(createTitle(content), now, conversationId, userId);
    }
  }

  return toAssistantUiMessage(selectMessagesByConversationId.all(conversationId).at(-1) as AssistantMessageRecord);
}

export function buildConversationContext(userId: string, conversationId: string, limit = 12) {
  if (!selectConversationById.get(conversationId, userId)) return [];
  const messages = (selectMessagesByConversationId.all(conversationId) as AssistantMessageRecord[]).slice(-limit);
  return messages.map((message) => ({
    role: message.role,
    content: decodeMessageContent(message.content).text
  }));
}

export function deleteAssistantConversations(userId: string, ids: string[]) {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  let deletedCount = 0;
  const transaction = db.transaction((conversationIds: string[]) => {
    for (const id of conversationIds) {
      if (deleteConversationRecord.run(id, userId).changes > 0) {
        deleteMessagesByConversationId.run(id);
        deletedCount += 1;
      }
    }
  });

  transaction(uniqueIds);
  // 返回实际删除数量：请求里的 id 可能包含已不存在的会话。
  return deletedCount;
}
