/**
 * Round 36 — two rules of every answer to a buyer, for a tool that belongs to the ads team and whose file is closed here.
 *
 * `create-meta-message` writes to a person on Instagram or Messenger. It asks for the rights of an ad campaign and knows nothing of
 * Messages. The one door every tool runs through (call-tool.ts) asks for it, at the dry run and once more right before it runs:
 *
 *   the switch   "Answers from Nexus go out" (Messages › Settings) must be on for that channel, as for answer-buyer and for a person on the
 *                page. Off: refused in the same words, nothing waits. Handing a conversation over to another inbox writes nothing: it goes on.
 *   the right    messages.send, beside what the tool itself asks for: without it the tool is not offered, not run and not approved.
 */
import { FEATURES } from '@nexus/shared/permissions'
import type { MessageRoute } from '@nexus/shared/messages'
import type { ToolPermission } from './tool-types.js'

/**
 * Rights the door asks for beside AgentTool.requires. `send-customer-message` stands here and not in its own `requires`, because a test of the
 * ads team holds the rights of `create-meta-message` against them.
 */
const ALSO_NEEDS: Readonly<Record<string, readonly ToolPermission[]>> = { 'create-meta-message': [FEATURES.messagesSend], 'send-customer-message': [FEATURES.messagesSend] }
export const alsoNeeds = (toolName: string | undefined): readonly ToolPermission[] => (toolName && Object.prototype.hasOwnProperty.call(ALSO_NEEDS, toolName) ? ALSO_NEEDS[toolName] : [])

const ROUTES: Readonly<Record<string, MessageRoute>> = { instagram: 'INSTAGRAM', messenger: 'MESSENGER' }
/** The way a call writes to a person on: null = it writes to nobody; undefined = the call does not say. */
const WRITES_ON: Readonly<Record<string, (args: Record<string, unknown>) => MessageRoute | null | undefined>> = {
  'create-meta-message': (args) => (args.action === 'handover' ? null : ROUTES[String(args.platform)]),
}

/** Why this call may not write to a person now, or null. Asked of the database each time: a switch can go off between the yes and the run. */
export async function messageDoorRefusal(toolName: string, args: Record<string, unknown>): Promise<string | null> {
  if (!Object.prototype.hasOwnProperty.call(WRITES_ON, toolName)) return null
  const route = WRITES_ON[toolName](args)
  if (route === null) return null
  if (route === undefined) return 'Name the channel (platform messenger or instagram): Nexus sends nothing on a way it does not know.'
  // Loaded when it is needed: the chats' own services stand behind them, and every tool loads this file.
  const [{ readRouteState }, { offWords }, { SWITCH_PLACE }] = await Promise.all([import('../messages/message-ways.js'), import('../messages/message-route.js'), import('./tools/buyer-answer-kit.js')])
  const state = await readRouteState(route)
  if (state.open) return null
  return `${offWords(route, state).replace('You can switch them on in Messages › Settings', `An owner can switch them on in ${SWITCH_PLACE}`)} To leave words for a person, call save-answer-draft with the chatId of buyer-chats.`
}
