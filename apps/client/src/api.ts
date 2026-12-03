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

/** 携带 HTTP 状态与业务错误码的请求异常，便于调用方区分登录失效、保险箱锁定等情形。 */
export class HttpError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
  }
}

/** 会话失效时广播的事件名，由根组件监听后统一清理本地登录态。 */
export const UNAUTHENTICATED_EVENT = "linka:unauthorized";

const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;

interface RequestOptions extends RequestInit {
  /** 覆盖默认超时；服务端耗时较长的接口（如新建书签要抓取并分类）可单独放宽。 */
  timeoutMs?: number;
}

async function request<T>(url: string, options?: RequestOptions): Promise<T> {
  const headers = new Headers(options?.headers);
  if (options?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, signal: callerSignal, ...init } = options ?? {};
  // 所有普通请求统一带超时，避免慢请求无限挂起（例如启动时的 /auth/me）。
  const timeout = AbortSignal.timeout(timeoutMs);
  const response = await fetch(url, {
    ...init,
    headers,
    signal: callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: "请求失败" }));
    // 登录态失效统一广播：由根组件清理本地状态并提示重新登录，各页面不必各自处理。
    if (
      response.status === 401 &&
      error.code === "UNAUTHENTICATED" &&
      !url.startsWith("/api/auth/") &&
      typeof window !== "undefined"
    ) {
      window.dispatchEvent(new CustomEvent(UNAUTHENTICATED_EVENT));
    }
    throw new HttpError(response.status, error.message ?? "请求失败", error.code);
  }

  if (response.status === 204) {
    return undefined as unknown as Promise<T>;
  }

  return response.json() as Promise<T>;
}

interface SseEvent {
  event: string;
  data: string;
}

/** 解析一个 SSE 事件块：按规范支持 LF / CRLF / CR 三种换行，多行 data 用换行拼接。 */
function parseSseBlock(rawBlock: string): SseEvent | null {
  let event = "";
  const dataLines: string[] = [];
  for (const line of rawBlock.split(/\r\n|\r|\n/)) {
    if (line.startsWith("event:")) {
      event = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.replace(/^data: ?/, ""));
    }
  }
  if (!event || !dataLines.length) {
    return null;
  }
  return { event, data: dataLines.join("\n") };
}

interface SseHandlers {
  /** 返回 true 表示该事件是终止事件，读取随即结束。 */
  onEvent: (event: string, data: any) => boolean;
  /** 读取结束时回调；terminated 为假表示没有收到终止事件就断了（截断或网络中断）。 */
  onEof: (terminated: boolean) => void;
}

/**
 * 读取 SSE 响应体直到终止事件或 EOF。
 * 结束后始终释放 reader，避免连接与内存悬挂。
 */
async function readSseStream(response: Response, handlers: SseHandlers) {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let terminated = false;

  const dispatch = (rawBlock: string) => {
    const parsed = parseSseBlock(rawBlock);
    if (!parsed) return false;
    let data: any;
    try {
      data = JSON.parse(parsed.data);
    } catch {
      return false;
    }
    return handlers.onEvent(parsed.event, data);
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r\n\r\n|\n\n|\r\r/);
      buffer = blocks.pop() ?? "";
      for (const block of blocks) {
        if (dispatch(block)) {
          terminated = true;
          return;
        }
      }
    }
    if (buffer.trim() && dispatch(buffer)) {
      terminated = true;
      return;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // 连接已断开时取消会抛错，忽略即可。
    }
    reader.releaseLock();
  }

  handlers.onEof(terminated);
}

export function listBookmarks(params: URLSearchParams): Promise<{ bookmarks: Bookmark[] }> {
  return request(`/api/bookmarks?${params.toString()}`);
}

export function getAuthStatus(signal?: AbortSignal): Promise<{ authenticated: boolean; user: AuthUser | null }> {
  return request("/api/auth/me", { signal });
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
    // 服务端要抓取网页并调用模型分类，耗时明显长于普通接口，单独放宽超时。
    timeoutMs: 120_000,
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
    throw new HttpError(response.status, error.message ?? "助手暂时不可用", error.code);
  }

  await readSseStream(response, {
    onEvent(eventName, data) {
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
    },
    onEof(terminated) {
      // 没有收到 done/error 就断开：按中断处理，不能把半截输出当成完整回复。
      if (!terminated) {
        handlers.onError?.("连接已中断，回复可能不完整，请重试。");
      }
    }
  });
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
    throw new HttpError(response.status, error.message ?? "Request failed", error.code);
  }

  await readSseStream(response, {
    onEvent(eventName, data) {
      if (eventName === "reasoning") {
        handlers.onReasoning?.(data);
      } else if (eventName === "delta") {
        handlers.onDelta?.(data);
      } else if (eventName === "error") {
        handlers.onError?.(data.message);
        return true;
      } else if (eventName === "done") {
        handlers.onDone?.();
        return true;
      }
      return false;
    },
    onEof(terminated) {
      if (!terminated) {
        handlers.onError?.("连接已中断，请重试。");
      }
    }
  });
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
  /** 由主密码确定性派生的解锁证明；服务端只保存它的摘要。 */
  proof: string;
}

export interface VaultStatus {
  isInitialized: boolean;
  isUnlocked: boolean;
  /** 旧保险箱尚未登记服务端校验值：首次解锁需要同时输入登录密码完成登记。 */
  needsProofRegistration?: boolean;
  salt?: string;
  /** 仅在需要登记时下发，供浏览器本地核对主密码。 */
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

/**
 * 用主密码证明解锁。旧保险箱首次登记时需附带登录密码完成再认证。
 * 服务端在需要登录密码时返回 409 + VAULT_REAUTH_REQUIRED。
 */
export function unlockVault(payload: { proof: string; loginPassword?: string }): Promise<{ vaultToken: string }> {
  return request("/api/vault/unlock", {
    method: "POST",
    body: JSON.stringify(payload)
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
