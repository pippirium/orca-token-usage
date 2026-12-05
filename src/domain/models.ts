import { fnv1a32 } from '../shared/hash'

const FAMILY_RULES: readonly { family: string; pattern: RegExp }[] = [
  { family: 'Claude', pattern: /claude|anthropic/i },
  { family: 'GPT', pattern: /gpt|openai|codex/i },
  { family: 'Gemini', pattern: /gemini|google/i },
  { family: 'Grok', pattern: /grok|xai/i },
  { family: 'DeepSeek', pattern: /deepseek/i },
  { family: 'Kimi', pattern: /kimi|moonshot/i },
  { family: 'Qwen', pattern: /qwen/i },
  { family: 'MiniMax', pattern: /minimax|\bm\d/i },
  { family: 'Llama', pattern: /llama|meta-llama/i },
  { family: 'Mistral', pattern: /mistral|mixtral|vibe/i }
]

export function modelFamily(modelId: string | null, provider: string | null): string {
  const text = `${provider ?? ''}/${modelId ?? ''}`
  for (const rule of FAMILY_RULES) {
    if (rule.pattern.test(text)) return rule.family
  }
  if (!modelId) return 'Unknown'
  const cleaned = modelId.split('/').filter(Boolean).at(-1) ?? modelId
  const head = cleaned.split(/[-_.:]/).find((part) => part.length > 1)
  return head ? head[0].toUpperCase() + head.slice(1) : 'Unknown'
}

export type ModelColorSlot = 'accent' | 'success' | 'warning' | 'danger' | 'neutral'
const slots: ModelColorSlot[] = ['accent', 'success', 'warning', 'danger', 'neutral']

export function familyColorSlot(family: string): ModelColorSlot {
  const numeric = parseInt(fnv1a32(family), 16)
  return slots[numeric % slots.length]
}
