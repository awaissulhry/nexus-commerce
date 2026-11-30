import type { ApiClient } from '../../../lib/api/client'
import { chatPanelApiOf } from '../../../lib/chat-panel/api'
import type { ChatPanelApi } from '../../../lib/chat-panel'

/**
 * owr-s1-4 step 4.3 — the office's chat port: the contract's `/chat/…` routes (S1-contract.md § 2–4) with the office's client, parsed by
 * the contract's zod shapes (lib/chat-panel/schemas.ts: `ConversationRow`, `Face`, `ChatTitle`, `ChatPicture`, `LastLine`; new fields
 * optional). One builder for both doors (lib/chat-panel/api.ts), so the office and the portal never parse a row two ways.
 */
export const officeChatApi = (client: ApiClient): ChatPanelApi => chatPanelApiOf(client, 'office')
