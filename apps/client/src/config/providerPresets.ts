import type { AiApiFormat, AiModelConfig } from "../types";

export type ProviderPresetGroup = "common" | "custom";

export interface ProviderPresetModel {
  id: string;
  name: string;
  maxTokens: number;
  supportsVision: boolean;
}

export interface ProviderPreset {
  /** 预设唯一 ID；常用服务商直接用作默认实例 ID，自定义协议支持重复创建多实例 */
  presetId: string;
  /** 品牌图标标识（对应 /provider-icons/<brandId>.svg） */
  brandId: string;
  /** 所属分组 */
  group: ProviderPresetGroup;
  /** 默认展示名称 */
  name: string;
  /** 简短描述 */
  desc: string;
  /** 协议格式 */
  apiFormat: AiApiFormat;
  /** 官方/推荐 Base URL */
  baseUrl: string;
  /** 预置常用模型 */
  models: ProviderPresetModel[];
}

// 展示顺序即目录弹窗中的卡片顺序
export const PROVIDER_PRESETS: ProviderPreset[] = [
  // 常用服务商
  {
    presetId: "deepseek",
    brandId: "deepseek",
    group: "common",
    name: "DeepSeek",
    desc: "DeepSeek 官方开放平台",
    apiFormat: "openai",
    baseUrl: "https://api.deepseek.com",
    models: [
      { id: "deepseek-chat", name: "deepseek-chat", maxTokens: 8192, supportsVision: false },
      { id: "deepseek-reasoner", name: "deepseek-reasoner", maxTokens: 8192, supportsVision: false }
    ]
  },
  {
    presetId: "minimax",
    brandId: "minimax",
    group: "common",
    name: "MiniMax",
    desc: "MiniMax 国内开放平台",
    apiFormat: "openai",
    baseUrl: "https://api.minimaxi.com/v1",
    models: [
      { id: "MiniMax-M2.5", name: "MiniMax-M2.5", maxTokens: 8192, supportsVision: false },
      { id: "MiniMax-M2.5-highspeed", name: "MiniMax-M2.5-highspeed", maxTokens: 8192, supportsVision: false }
    ]
  },
  {
    presetId: "minimax-global",
    brandId: "minimax",
    group: "common",
    name: "MiniMax Global",
    desc: "MiniMax 国际版端点",
    apiFormat: "openai",
    baseUrl: "https://api.minimax.io/v1",
    models: [
      { id: "MiniMax-M2.5", name: "MiniMax-M2.5", maxTokens: 8192, supportsVision: false },
      { id: "MiniMax-M2.5-highspeed", name: "MiniMax-M2.5-highspeed", maxTokens: 8192, supportsVision: false }
    ]
  },
  {
    presetId: "openai",
    brandId: "openai",
    group: "common",
    name: "OpenAI",
    desc: "GPT 系列官方 API",
    apiFormat: "openai",
    baseUrl: "https://api.openai.com/v1",
    models: [
      { id: "gpt-4.1-mini", name: "gpt-4.1-mini", maxTokens: 8192, supportsVision: true },
      { id: "gpt-4.1", name: "gpt-4.1", maxTokens: 8192, supportsVision: true }
    ]
  },
  {
    presetId: "anthropic",
    brandId: "anthropic",
    group: "common",
    name: "Anthropic",
    desc: "Claude 系列官方 API",
    apiFormat: "anthropic",
    baseUrl: "https://api.anthropic.com",
    models: [
      { id: "claude-sonnet-4-5", name: "claude-sonnet-4-5", maxTokens: 8192, supportsVision: true },
      { id: "claude-haiku-4-5", name: "claude-haiku-4-5", maxTokens: 8192, supportsVision: true }
    ]
  },
  {
    presetId: "zhipu",
    brandId: "zhipu",
    group: "common",
    name: "智谱 GLM",
    desc: "智谱开放平台 BigModel",
    apiFormat: "openai",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    models: [
      { id: "glm-4.5", name: "glm-4.5", maxTokens: 8192, supportsVision: false },
      { id: "glm-4.5-air", name: "glm-4.5-air", maxTokens: 8192, supportsVision: false }
    ]
  },
  {
    presetId: "moonshot",
    brandId: "moonshot",
    group: "common",
    name: "Moonshot Kimi",
    desc: "月之暗面开放平台",
    apiFormat: "openai",
    baseUrl: "https://api.moonshot.cn/v1",
    models: [{ id: "kimi-k2-0711-preview", name: "kimi-k2-0711-preview", maxTokens: 8192, supportsVision: false }]
  },
  {
    presetId: "qwen",
    brandId: "qwen",
    group: "common",
    name: "通义千问",
    desc: "阿里云百炼 OpenAI 兼容模式",
    apiFormat: "openai",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    models: [
      { id: "qwen-plus", name: "qwen-plus", maxTokens: 8192, supportsVision: false },
      { id: "qwen-max", name: "qwen-max", maxTokens: 8192, supportsVision: false }
    ]
  },
  {
    presetId: "doubao",
    brandId: "doubao",
    group: "common",
    name: "火山方舟豆包",
    desc: "字节跳动火山引擎方舟平台",
    apiFormat: "openai",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    models: [
      { id: "doubao-1-5-pro-32k-250115", name: "doubao-1-5-pro-32k-250115", maxTokens: 8192, supportsVision: false }
    ]
  },
  {
    presetId: "gemini",
    brandId: "gemini",
    group: "common",
    name: "Google Gemini",
    desc: "Gemini OpenAI 兼容端点",
    apiFormat: "openai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    models: [
      { id: "gemini-2.5-flash", name: "gemini-2.5-flash", maxTokens: 8192, supportsVision: true },
      { id: "gemini-2.5-pro", name: "gemini-2.5-pro", maxTokens: 8192, supportsVision: true }
    ]
  },
  {
    presetId: "grok",
    brandId: "grok",
    group: "common",
    name: "xAI Grok",
    desc: "xAI 官方开放平台",
    apiFormat: "openai",
    baseUrl: "https://api.x.ai/v1",
    models: [
      { id: "grok-3-mini", name: "grok-3-mini", maxTokens: 8192, supportsVision: false },
      { id: "grok-3", name: "grok-3", maxTokens: 8192, supportsVision: true }
    ]
  },
  {
    presetId: "xiaomimimo",
    brandId: "xiaomimimo",
    group: "common",
    name: "小米 MiMo",
    desc: "小米 MiMo 开放平台",
    apiFormat: "openai",
    baseUrl: "https://api.xiaomimimo.com/v1",
    models: [{ id: "mimo-v2-flash", name: "mimo-v2-flash", maxTokens: 8192, supportsVision: false }]
  },
  // 自定义兼容协议
  {
    presetId: "custom-openai",
    brandId: "openai",
    group: "custom",
    name: "自定义 OpenAI 兼容",
    desc: "接入任意兼容 /v1/chat/completions 的中转或私有服务",
    apiFormat: "openai",
    baseUrl: "https://api.openai.com/v1",
    models: []
  },
  {
    presetId: "custom-anthropic",
    brandId: "anthropic",
    group: "custom",
    name: "自定义 Anthropic 兼容",
    desc: "接入任意兼容 /v1/messages 的中转或私有服务",
    apiFormat: "anthropic",
    baseUrl: "https://api.anthropic.com",
    models: []
  }
];

export const PROVIDER_PRESET_GROUP_ORDER: ProviderPresetGroup[] = ["common", "custom"];

export function findProviderPreset(presetId: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((item) => item.presetId === presetId);
}

export function buildPresetModels(preset: ProviderPreset): AiModelConfig[] {
  return preset.models.map((item) => ({
    id: item.id,
    name: item.name,
    maxTokens: item.maxTokens,
    enabled: true,
    supportsVision: item.supportsVision
  }));
}
