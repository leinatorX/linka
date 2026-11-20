import type {
  AgentRule,
  AgentRulePayload,
  AiProviderConfig,
  AiSettings,
  AiSettingsPayload,
  AssistantAttachment,
  AssistantConversation,
  AssistantMessage,
  AssistantResponse,
  AuthUser,
  Bookmark,
  Category,
  VaultItemDetail,
  VaultItemSummary
} from "./types";

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const headers = new Headers(options?.headers);
  if (options?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(url, {
    ...options,
    headers
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: "请求失败" }));
    throw new Error(error.message ?? "请求失败");
  }

  return response.json() as Promise<T>;
}

export function listBookmarks(params: URLSearchParams): Promise<{ bookmarks: Bookmark[] }> {
  return request(`/api/bookmarks?${params.toString()}`);
}

export function getAuthStatus(): Promise<{ authenticated: boolean; user: AuthUser | null }> {
  return request("/api/auth/me");
}

export function loginUser(payload: {
  username: string;
  password: string;
  rememberSession: boolean;
}): Promise<{ user: AuthUser }> {
  return request("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export function logoutUser(): Promise<{ status: string }> {
  return request("/api/auth/logout", {
    method: "POST"
  });
}

export function updateAuthProfile(payload: {
  username: string;
  currentPassword: string;
  newPassword?: string;
}): Promise<{ user: AuthUser }> {
  return request("/api/auth/profile", {
    method: "PUT",
    body: JSON.stringify(payload)
  });
}

export function updateAuthAvatar(avatarUrl: string): Promise<{ user: AuthUser }> {
  return request("/api/auth/avatar", {
    method: "PUT",
    body: JSON.stringify({ avatarUrl })
  });
}

export function createBookmark(payload: {
  url: string;
  title?: string;
  category?: string;
  faviconUrl?: string;
  showOnHome?: boolean;
  source?: string;
}): Promise<{ status: string; bookmark: Bookmark }> {
  return request("/api/bookmarks", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export function updateBookmark(
  id: string,
  payload: Partial<
    Pick<Bookmark, "pinned" | "showOnHome" | "archived" | "title" | "summary" | "category" | "url" | "faviconUrl">
  >
): Promise<{ bookmark: Bookmark }> {
  return request(`/api/bookmarks/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload)
  });
}

export function deleteBookmark(id: string): Promise<{ status: string }> {
  return request(`/api/bookmarks/${id}`, {
    method: "DELETE"
  });
}

export function listCategories(): Promise<{ categories: Category[] }> {
  return request("/api/categories");
}

export function createCategory(name: string): Promise<{ category: Category }> {
  return request("/api/categories", {
    method: "POST",
    body: JSON.stringify({ name })
  });
}

export function updateCategory(id: string, name: string): Promise<{ category: Category }> {
  return request(`/api/categories/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ name })
  });
}

export function deleteCategory(id: string): Promise<{ status: string }> {
  return request(`/api/categories/${id}`, {
    method: "DELETE"
  });
}

export function reorderCategories(orderedIds: string[]): Promise<{ categories: Category[] }> {
  return request("/api/categories/reorder", {
    method: "POST",
    body: JSON.stringify({ orderedIds })
  });
}

export function sendAssistantMessage(
  message: string,
  activeCategory?: string,
  attachments?: AssistantAttachment[]
): Promise<AssistantResponse> {
  return request("/api/assistant/chat", {
    method: "POST",
    body: JSON.stringify({ message, activeCategory, attachments })
  });
}

export function listAssistantConversations(): Promise<{ conversations: AssistantConversation[] }> {
  return request("/api/assistant/conversations");
}

export function createAssistantConversation(title?: string): Promise<{ conversation: AssistantConversation }> {
  return request("/api/assistant/conversations", {
    method: "POST",
    body: JSON.stringify({ title })
  });
}

export function getAssistantConversation(
  id: string
): Promise<{ conversation: AssistantConversation; messages: AssistantMessage[] }> {
  return request(`/api/assistant/conversations/${id}`);
}

export function updateAssistantConversationTitle(
  id: string,
  title: string
): Promise<{ conversation: AssistantConversation }> {
  return request(`/api/assistant/conversations/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ title })
  });
}

export function deleteAssistantConversation(id: string): Promise<{ deleted: number }> {
  return request(`/api/assistant/conversations/${id}`, {
    method: "DELETE"
  });
}

export function deleteAssistantConversations(ids: string[]): Promise<{ deleted: number }> {
  return request("/api/assistant/conversations/delete", {
    method: "POST",
    body: JSON.stringify({ ids })
  });
}

export async function streamAssistantMessage(
  payload: {
    conversationId?: string;
    message: string;
    activeCategory?: string;
    attachments?: AssistantAttachment[];
    model?: string;
    effort?: string;
  },
  handlers: {
    onMeta?: (data: { conversation: AssistantConversation }) => void;
    onStatus?: (data: { text: string }) => void;
    onReasoning?: (data: { text: string }) => void;
    onDelta?: (data: { text: string }) => void;
    onDone?: (data: AssistantResponse & { conversation?: AssistantConversation }) => void;
    onError?: (message: string) => void;
  },
  options?: { signal?: AbortSignal }
) {
  const response = await fetch("/api/assistant/chat/stream", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload),
    signal: options?.signal
  });

  if (!response.ok || !response.body) {
    const error = await response.json().catch(() => ({ message: "助手暂时不可用" }));
    throw new Error(error.message ?? "助手暂时不可用");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  function consumeEvent(rawEvent: string) {
    const eventName = rawEvent
      .split("\n")
      .find((line) => line.startsWith("event:"))
      ?.slice(6)
      .trim();
    const dataText = rawEvent
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .join("\n");

    if (!eventName || !dataText) {
      return;
    }

    const data = JSON.parse(dataText);

    if (eventName === "meta") {
      handlers.onMeta?.(data);
    } else if (eventName === "status") {
      handlers.onStatus?.(data);
    } else if (eventName === "reasoning") {
      handlers.onReasoning?.(data);
    } else if (eventName === "delta") {
      handlers.onDelta?.(data);
    } else if (eventName === "done") {
      handlers.onDone?.(data);
      return true;
    } else if (eventName === "error") {
      handlers.onError?.(data.message ?? "助手暂时不可用");
      return true;
    }

    return false;
  }

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop() ?? "";

    for (const event of events) {
      if (consumeEvent(event)) {
        return;
      }
    }
  }

  if (buffer.trim()) {
    consumeEvent(buffer);
  }
}

export function getAiSettings(): Promise<{ settings: AiSettings }> {
  return request("/api/settings/ai");
}

export function saveAiSettings(payload: AiSettingsPayload): Promise<{ settings: AiSettings }> {
  return request("/api/settings/ai", {
    method: "PUT",
    body: JSON.stringify(payload)
  });
}

export function testAiConnection(payload: {
  provider: {
    id: string;
    name: string;
    apiFormat: "openai" | "anthropic";
    baseUrl: string;
    apiKey?: string;
    temperature: number;
  };
  model: {
    id: string;
    name: string;
    maxTokens: number;
  };
}): Promise<{ success: boolean; response: string }> {
  return request("/api/settings/ai/test", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export function revealApiKey(providerId: string): Promise<{ providerId: string; apiKey: string }> {
  return request("/api/settings/ai/reveal", {
    method: "POST",
    body: JSON.stringify({ providerId })
  });
}

export function getWeatherSettings(): Promise<{ settings: any }> {
  return request("/api/settings/weather");
}

export function saveWeatherSettings(payload: any): Promise<{ settings: any }> {
  return request("/api/settings/weather", {
    method: "PUT",
    body: JSON.stringify(payload)
  });
}

export function getCurrentWeather(): Promise<any> {
  return request("/api/weather");
}

export function getSearchSettings(): Promise<{ settings: any }> {
  return request("/api/settings/search");
}

export function saveSearchSettings(payload: any): Promise<{ settings: any }> {
  return request("/api/settings/search", {
    method: "PUT",
    body: JSON.stringify(payload)
  });
}

export function reorderAiProviders(
  orderedIds: string[]
): Promise<{ settings: { aiLanguage: string; activeProviderId: string; providers: AiProviderConfig[] } }> {
  return request("/api/settings/ai/reorder", {
    method: "POST",
    body: JSON.stringify({ orderedIds })
  });
}

export async function streamGenericChatMessage(
  payload: { messages: { role: "system" | "user" | "assistant"; content: string }[]; model?: string },
  handlers: {
    onReasoning?: (data: { text: string }) => void;
    onDelta?: (data: { text: string }) => void;
    onDone?: () => void;
    onError?: (message: string) => void;
  },
  options?: { signal?: AbortSignal }
) {
  const response = await fetch("/api/ai/chat/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: options?.signal
  });

  if (!response.ok || !response.body) {
    const error = await response.json().catch(() => ({ message: "Request failed" }));
    throw new Error(error.message ?? "Request failed");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  function consumeEvent(rawEvent: string) {
    const eventName = rawEvent
      .split("\n")
      .find((line) => line.startsWith("event:"))
      ?.slice(6)
      .trim();
    const dataLine = rawEvent.split("\n").find((line) => line.startsWith("data:"));
    if (!dataLine) return;

    try {
      const data = JSON.parse(dataLine.slice(5).trim());
      if (eventName === "reasoning") {
        handlers.onReasoning?.(data);
      } else if (eventName === "delta") {
        handlers.onDelta?.(data);
      } else if (eventName === "error") {
        handlers.onError?.(data.message);
      } else if (eventName === "done") {
        handlers.onDone?.();
      }
    } catch {
      // ignore
    }
  }

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split("\n\n");
      buffer = parts.pop() ?? "";

      for (const part of parts) {
        if (part.trim()) consumeEvent(part);
      }
    }
  } catch (error: any) {
    if (error.name === "AbortError") throw error;
    handlers.onError?.(error.message);
  }
}

export function getVaultStatus(vaultToken?: string): Promise<{ isInitialized: boolean; isUnlocked: boolean }> {
  return request("/api/vault/status", {
    headers: vaultToken ? { "x-vault-token": vaultToken } : {}
  });
}

export interface VaultSetupMaterial {
  salt: string;
  verifier: string;
  wrappedDataKey: { encryptedPayload: string; iv: string; authTag: string };
}

export interface VaultStatus {
  isInitialized: boolean;
  isUnlocked: boolean;
  salt?: string;
  verifier?: string;
  wrappedDataKey?: VaultSetupMaterial["wrappedDataKey"];
}

export function getVaultMaterial(vaultToken?: string): Promise<VaultStatus> {
  return request("/api/vault/status", {
    headers: vaultToken ? { "x-vault-token": vaultToken } : {}
  });
}

export function setupVault(material: VaultSetupMaterial): Promise<{ vaultToken: string }> {
  return request("/api/vault/setup", {
    method: "POST",
    body: JSON.stringify(material)
  });
}

export function unlockVault(): Promise<{ vaultToken: string }> {
  return request("/api/vault/unlock", {
    method: "POST",
    body: JSON.stringify({})
  });
}

export function migrateVault(
  vaultToken: string,
  material: Pick<VaultSetupMaterial, "verifier" | "wrappedDataKey">
): Promise<{ success: boolean }> {
  return request("/api/vault/migrate", {
    method: "POST",
    headers: { "x-vault-token": vaultToken },
    body: JSON.stringify(material)
  });
}

export function lockVault(vaultToken?: string): Promise<{ success: boolean }> {
  return request("/api/vault/lock", {
    method: "POST",
    headers: vaultToken ? { "x-vault-token": vaultToken } : {}
  });
}

export function resetVault(password: string): Promise<{ success: boolean }> {
  return request("/api/vault/reset", {
    method: "POST",
    body: JSON.stringify({ password })
  });
}

export function listVaultItems(
  vaultToken: string,
  search?: string,
  category?: string
): Promise<{ items: VaultItemSummary[] }> {
  const params = new URLSearchParams();
  if (search) params.set("search", search);
  if (category) params.set("category", category);
  return request(`/api/vault/items?${params.toString()}`, {
    headers: { "x-vault-token": vaultToken }
  });
}

export function getVaultItemDetail(vaultToken: string, id: string): Promise<{ item: VaultItemDetail }> {
  return request(`/api/vault/items/${id}`, {
    headers: { "x-vault-token": vaultToken }
  });
}

export function createVaultItem(vaultToken: string, payload: any): Promise<{ item: VaultItemDetail }> {
  return request("/api/vault/items", {
    method: "POST",
    headers: { "x-vault-token": vaultToken },
    body: JSON.stringify(payload)
  });
}

export function updateVaultItem(vaultToken: string, id: string, payload: any): Promise<{ item: VaultItemDetail }> {
  return request(`/api/vault/items/${id}`, {
    method: "PUT",
    headers: { "x-vault-token": vaultToken },
    body: JSON.stringify(payload)
  });
}

export function deleteVaultItem(vaultToken: string, id: string): Promise<{ success: boolean }> {
  return request(`/api/vault/items/${id}`, {
    method: "DELETE",
    headers: { "x-vault-token": vaultToken }
  });
}

export function getAgentRules(search?: string, category?: string, ruleType?: string): Promise<{ rules: AgentRule[] }> {
  const params = new URLSearchParams();
  if (search) params.set("search", search);
  if (category) params.set("category", category);
  if (ruleType) params.set("ruleType", ruleType);
  return request(`/api/agent-rules?${params.toString()}`);
}

export function getAgentRuleDetail(id: string): Promise<{ rule: AgentRule }> {
  return request(`/api/agent-rules/${id}`);
}

export function createAgentRule(payload: AgentRulePayload): Promise<{ rule: AgentRule }> {
  return request("/api/agent-rules", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export function updateAgentRule(id: string, payload: Partial<AgentRulePayload>): Promise<{ rule: AgentRule }> {
  return request(`/api/agent-rules/${id}`, {
    method: "PUT",
    body: JSON.stringify(payload)
  });
}

export function deleteAgentRule(id: string): Promise<{ success: boolean }> {
  return request(`/api/agent-rules/${id}`, {
    method: "DELETE"
  });
}
