import type { ModelProbeRes } from '../../../../protocol/api/itself.ts'

export type ProviderRegion = 'global' | 'cn' | 'local'
export type ProviderAuth = 'bearer' | 'x-api-key'

export type ProviderPreset = {
  id: string
  label: string
  region: ProviderRegion
  endpointName: string
  base_url: string
  auth: ProviderAuth
  key_ref: string
  docsUrl: string | null
  defaultModel: string
  lightModel: string
  fallbackSuggestions: string[]
  models: string[]
}

/** Curated 20+ Global, China, and Local LLM provider presets for the Add Provider wizard. */
export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'anthropic',
    label: 'Anthropic',
    region: 'global',
    endpointName: 'anthropic',
    base_url: 'https://api.anthropic.com',
    auth: 'x-api-key',
    key_ref: 'ANTHROPIC_API_KEY',
    docsUrl: 'https://console.anthropic.com/settings/keys',
    defaultModel: 'claude-sonnet-4-5',
    lightModel: 'claude-haiku-4-5',
    fallbackSuggestions: ['openrouter', 'openai'],
    models: ['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5'],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    region: 'global',
    endpointName: 'openai',
    base_url: 'https://api.openai.com/v1',
    auth: 'bearer',
    key_ref: 'OPENAI_API_KEY',
    docsUrl: 'https://platform.openai.com/api-keys',
    defaultModel: 'gpt-5',
    lightModel: 'gpt-5-mini',
    fallbackSuggestions: ['openrouter', 'anthropic'],
    models: ['gpt-5', 'gpt-5-mini', 'o3', 'gpt-4.1', 'gpt-4.1-mini'],
  },
  {
    id: 'google-gemini',
    label: 'Google Gemini',
    region: 'global',
    endpointName: 'gemini',
    base_url: 'https://generativelanguage.googleapis.com/v1beta/openai',
    auth: 'bearer',
    key_ref: 'GEMINI_API_KEY',
    docsUrl: 'https://aistudio.google.com/apikey',
    defaultModel: 'gemini-2.5-pro',
    lightModel: 'gemini-2.5-flash',
    fallbackSuggestions: ['openrouter', 'openai'],
    models: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'],
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    region: 'global',
    endpointName: 'openrouter',
    base_url: 'https://openrouter.ai/api/v1',
    auth: 'bearer',
    key_ref: 'OPENROUTER_API_KEY',
    docsUrl: 'https://openrouter.ai/keys',
    defaultModel: 'anthropic/claude-sonnet-4.5',
    lightModel: 'google/gemini-2.5-flash',
    fallbackSuggestions: ['anthropic', 'openai'],
    models: [
      'anthropic/claude-sonnet-4.5',
      'anthropic/claude-opus-4.1',
      'openai/gpt-5',
      'google/gemini-2.5-pro',
      'google/gemini-2.5-flash',
      'deepseek/deepseek-chat-v3-0324',
    ],
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    region: 'cn',
    endpointName: 'deepseek',
    base_url: 'https://api.deepseek.com/v1',
    auth: 'bearer',
    key_ref: 'DEEPSEEK_API_KEY',
    docsUrl: 'https://platform.deepseek.com/api_keys',
    defaultModel: 'deepseek-chat',
    lightModel: 'deepseek-chat',
    fallbackSuggestions: ['siliconflow', 'openrouter'],
    models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  {
    id: 'moonshot-kimi',
    label: 'Kimi (Moonshot)',
    region: 'cn',
    endpointName: 'moonshot',
    base_url: 'https://api.moonshot.cn/v1',
    auth: 'bearer',
    key_ref: 'MOONSHOT_API_KEY',
    docsUrl: 'https://platform.moonshot.cn/console/api-keys',
    defaultModel: 'kimi-k2-0905-preview',
    lightModel: 'moonshot-v1-8k',
    fallbackSuggestions: ['deepseek', 'siliconflow'],
    models: ['kimi-k2-0905-preview', 'kimi-k2-thinking', 'moonshot-v1-32k', 'moonshot-v1-8k'],
  },
  {
    id: 'minimax',
    label: 'MiniMax',
    region: 'cn',
    endpointName: 'minimax',
    base_url: 'https://api.minimaxi.com/v1',
    auth: 'bearer',
    key_ref: 'MINIMAX_API_KEY',
    docsUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    defaultModel: 'MiniMax-M1',
    lightModel: 'MiniMax-Text-01',
    fallbackSuggestions: ['deepseek', 'glm'],
    models: ['MiniMax-M1', 'MiniMax-Text-01'],
  },
  {
    id: 'zhipu-glm',
    label: 'GLM (智谱)',
    region: 'cn',
    endpointName: 'glm',
    base_url: 'https://open.bigmodel.cn/api/paas/v4',
    auth: 'bearer',
    key_ref: 'ZHIPU_API_KEY',
    docsUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    defaultModel: 'glm-4.5',
    lightModel: 'glm-4.5-air',
    fallbackSuggestions: ['deepseek', 'qwen'],
    models: ['glm-4.5', 'glm-4.5-air', 'glm-4.5-flash'],
  },
  {
    id: 'qwen-dashscope',
    label: 'Qwen (阿里云百炼 / DashScope)',
    region: 'cn',
    endpointName: 'dashscope',
    base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    auth: 'bearer',
    key_ref: 'DASHSCOPE_API_KEY',
    docsUrl: 'https://bailian.console.aliyun.com/?apiKey=1',
    defaultModel: 'qwen3-max',
    lightModel: 'qwen-turbo-latest',
    fallbackSuggestions: ['deepseek', 'siliconflow'],
    models: ['qwen3-max', 'qwen3-coder-plus', 'qwen-plus-latest', 'qwen-turbo-latest'],
  },
  {
    id: 'siliconflow',
    label: 'SiliconFlow (硅基流动)',
    region: 'cn',
    endpointName: 'siliconflow',
    base_url: 'https://api.siliconflow.cn/v1',
    auth: 'bearer',
    key_ref: 'SILICONFLOW_API_KEY',
    docsUrl: 'https://cloud.siliconflow.cn/account/ak',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
    lightModel: 'Qwen/Qwen2.5-7B-Instruct',
    fallbackSuggestions: ['deepseek', 'qwen-dashscope'],
    models: ['deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-R1', 'Qwen/Qwen3-32B'],
  },
  {
    id: 'volcengine-ark',
    label: '火山引擎方舟 (Volcengine Ark)',
    region: 'cn',
    endpointName: 'volcengine',
    base_url: 'https://ark.cn-beijing.volces.com/api/v3',
    auth: 'bearer',
    key_ref: 'ARK_API_KEY',
    docsUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    defaultModel: 'doubao-seed-1-6-250615',
    lightModel: 'doubao-seed-1-6-flash-250615',
    fallbackSuggestions: ['deepseek', 'qwen-dashscope'],
    models: ['doubao-seed-1-6-250615', 'doubao-seed-1-6-thinking-250615', 'doubao-seed-1-6-flash-250615'],
  },
  {
    id: 'groq',
    label: 'Groq',
    region: 'global',
    endpointName: 'groq',
    base_url: 'https://api.groq.com/openai/v1',
    auth: 'bearer',
    key_ref: 'GROQ_API_KEY',
    docsUrl: 'https://console.groq.com/keys',
    defaultModel: 'llama-3.3-70b-versatile',
    lightModel: 'llama-3.1-8b-instant',
    fallbackSuggestions: ['openrouter', 'together'],
    models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'qwen-qwq-32b'],
  },
  {
    id: 'together',
    label: 'Together AI',
    region: 'global',
    endpointName: 'together',
    base_url: 'https://api.together.xyz/v1',
    auth: 'bearer',
    key_ref: 'TOGETHER_API_KEY',
    docsUrl: 'https://api.together.xyz/settings/api-keys',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
    lightModel: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    fallbackSuggestions: ['openrouter', 'fireworks'],
    models: ['deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-R1', 'meta-llama/Llama-3.3-70B-Instruct-Turbo'],
  },
  {
    id: 'fireworks',
    label: 'Fireworks AI',
    region: 'global',
    endpointName: 'fireworks',
    base_url: 'https://api.fireworks.ai/inference/v1',
    auth: 'bearer',
    key_ref: 'FIREWORKS_API_KEY',
    docsUrl: 'https://fireworks.ai/account/api-keys',
    defaultModel: 'accounts/fireworks/models/deepseek-v3',
    lightModel: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
    fallbackSuggestions: ['openrouter', 'together'],
    models: [
      'accounts/fireworks/models/deepseek-v3',
      'accounts/fireworks/models/deepseek-r1',
      'accounts/fireworks/models/llama-v3p3-70b-instruct',
    ],
  },
  {
    id: 'xai',
    label: 'xAI (Grok)',
    region: 'global',
    endpointName: 'xai',
    base_url: 'https://api.x.ai/v1',
    auth: 'bearer',
    key_ref: 'XAI_API_KEY',
    docsUrl: 'https://console.x.ai/',
    defaultModel: 'grok-3',
    lightModel: 'grok-3-mini',
    fallbackSuggestions: ['openrouter', 'openai'],
    models: ['grok-3', 'grok-3-mini', 'grok-3-fast'],
  },
  {
    id: 'perplexity',
    label: 'Perplexity',
    region: 'global',
    endpointName: 'perplexity',
    base_url: 'https://api.perplexity.ai',
    auth: 'bearer',
    key_ref: 'PERPLEXITY_API_KEY',
    docsUrl: 'https://www.perplexity.ai/settings/api',
    defaultModel: 'sonar-pro',
    lightModel: 'sonar',
    fallbackSuggestions: ['openrouter', 'openai'],
    models: ['sonar-pro', 'sonar-reasoning-pro', 'sonar'],
  },
  {
    id: 'mistral',
    label: 'Mistral AI',
    region: 'global',
    endpointName: 'mistral',
    base_url: 'https://api.mistral.ai/v1',
    auth: 'bearer',
    key_ref: 'MISTRAL_API_KEY',
    docsUrl: 'https://console.mistral.ai/api-keys/',
    defaultModel: 'mistral-large-latest',
    lightModel: 'mistral-small-latest',
    fallbackSuggestions: ['openrouter', 'openai'],
    models: ['mistral-large-latest', 'codestral-latest', 'mistral-small-latest'],
  },
  {
    id: 'ollama',
    label: 'Ollama (本地)',
    region: 'local',
    endpointName: 'ollama',
    base_url: 'http://127.0.0.1:11434/v1',
    auth: 'bearer',
    key_ref: 'OLLAMA_API_KEY',
    docsUrl: 'https://ollama.com/library',
    defaultModel: 'qwen3:14b',
    lightModel: 'qwen3:8b',
    fallbackSuggestions: ['lmstudio', 'deepseek'],
    models: ['qwen3:14b', 'qwen3:8b', 'deepseek-r1:14b', 'llama3.3:70b'],
  },
  {
    id: 'lmstudio',
    label: 'LM Studio (本地)',
    region: 'local',
    endpointName: 'lmstudio',
    base_url: 'http://127.0.0.1:1234/v1',
    auth: 'bearer',
    key_ref: 'LMSTUDIO_API_KEY',
    docsUrl: 'https://lmstudio.ai/docs/app/api',
    defaultModel: 'local-model',
    lightModel: 'local-model',
    fallbackSuggestions: ['ollama'],
    models: [],
  },
  {
    id: 'custom',
    label: '自定义兼容端点',
    region: 'global',
    endpointName: 'custom',
    base_url: 'https://',
    auth: 'bearer',
    key_ref: 'CUSTOM_LLM_API_KEY',
    docsUrl: null,
    defaultModel: '',
    lightModel: '',
    fallbackSuggestions: [],
    models: [],
  },
]

export function findProviderPreset(idOrEndpoint: string): ProviderPreset | undefined {
  const q = idOrEndpoint.trim().toLowerCase()
  if (!q) return undefined
  return (
    PROVIDER_PRESETS.find((p) => p.id === q || p.endpointName === q) ??
    PROVIDER_PRESETS.find((p) => q.includes(p.id) && p.id !== 'custom')
  )
}

export type CachedProbeEntry = {
  res: ModelProbeRes
  at: number
}

/** Module-level probe cache so discovered model catalogs persist across tab/pane switches. */
export const probeCache = new Map<string, CachedProbeEntry>()

export function getCachedProbe(endpointName: string): CachedProbeEntry | undefined {
  return probeCache.get(endpointName)
}

export function setCachedProbe(endpointName: string, res: ModelProbeRes, now = Date.now()): void {
  probeCache.set(endpointName, { res, at: now })
}

export function clearCachedProbe(endpointName?: string): void {
  if (endpointName === undefined) probeCache.clear()
  else probeCache.delete(endpointName)
}
