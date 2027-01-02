import { FILTER_NAMESPACES } from '../../../../../list-frame/filters/ListFilterBar'
import { MODE_NAMESPACES } from '../../../../../list-frame/w2b/words'
import { CHAT_BRIDGE_NS } from '../../../../../lib/chat-panel/bridge/model'
import { LAST_MESSAGE_NS } from '../../../../../lib/last-message-cell/view/LastMessageCell'
import { DRAFT_NS } from '../../../../../lib/order-draft/words'
import { NAMESPACES as INCOMING_NAMESPACES } from '../../../inquiries/model'
import { NAMESPACE as SHEET_NS } from '../../../orders/list/sheet/model'
import { DRAFTS_NAMESPACES } from '../drafts/view/CustomerDraftsList'
import { BEFORE_ORDER_NS } from './view/BeforeOrderBand'

/**
 * The word lists of the Quotes & incoming tab, by who draws with them. Each list on the tab brings its own (`WithMessages` in its view); the tab must know
 * them too: until they are here the list takes no room at all, and then it pushes what stands under it (tab-words.vitest.test.ts holds them whole).
 */
const FRAME = ['lists', ...MODE_NAMESPACES, ...FILTER_NAMESPACES]
export const INCOMING_LIST_WORDS: readonly string[] = [...INCOMING_NAMESPACES, LAST_MESSAGE_NS, SHEET_NS, CHAT_BRIDGE_NS, ...FRAME]
export const QUOTES_LIST_WORDS: readonly string[] = ['sales', LAST_MESSAGE_NS, SHEET_NS, ...FRAME]
/** All of them, with the tab's own (its band, the heads of its sections). */
export const QUOTES_TAB_WORDS: readonly string[] = [...new Set(['parties', BEFORE_ORDER_NS, DRAFT_NS, SHEET_NS, ...INCOMING_LIST_WORDS, ...QUOTES_LIST_WORDS, ...DRAFTS_NAMESPACES])]
