/**
 * Messages — may a model be asked now? The switch of this area (NEXUS_ENABLE_MESSAGE_AI, off: every call costs money), the
 * switch for all AI, and a key. Its own small file, so that reading a chat can say the reason without loading the rest.
 */
import { envEnabled } from '../../utils/env-flag.js'
import { getProviderForFeature } from '../ai/model-resolver.service.js'
import { isAiKillSwitchOn } from '../ai/providers/index.js'
import type { LLMProvider } from '../ai/providers/types.js'

export const MESSAGE_AI_SWITCH = 'NEXUS_ENABLE_MESSAGE_AI'
export type MessageAiFeature = 'message-translate' | 'message-draft' | 'message-size'

export async function readyAi(feature: MessageAiFeature): Promise<{ provider: LLMProvider } | { problem: string }> {
  if (!envEnabled(MESSAGE_AI_SWITCH)) return { problem: 'The AI for messages is switched off on this server.' }
  if (isAiKillSwitchOn()) return { problem: 'All AI is switched off on this server.' }
  const provider = await getProviderForFeature(feature)
  // The button says "Claude": another firm's model must not answer under that name when the key is missing.
  if (feature === 'message-draft' && provider?.name !== 'anthropic') return { problem: 'There is no key for Claude on this server.' }
  return provider ? { provider } : { problem: 'There is no AI key on this server.' }
}
/** Why this cannot be done now, in one sentence for the grey button; null = it can. */
export async function aiProblem(feature: MessageAiFeature): Promise<string | null> {
  const answer = await readyAi(feature)
  return 'problem' in answer ? answer.problem : null
}
