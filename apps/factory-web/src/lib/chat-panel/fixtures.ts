import { defineDesignScreen } from '../design/design-screen'
import { DESIGN_CHAT_API } from './design-api'
import type { ConversationRow, ListState } from './model'
import type { ChatPanelApi } from './index'
import { DEMO_FACTS } from './profile/fixtures'
import { PanelCase, type PanelCaseModel } from './view/PanelCase'

export { DESIGN_CHAT_API } from './design-api'

/**
 * SCR-006-panel — THE ONE CHAT PANEL (owr-s1-4; design § 5d, § 5e, § 5t; prototype chat.js `chatDock`): the list (office: newest first;
 * portal: General first, always), the Show tabs, rows with pictures / previews / times / counts, "No message yet", the states (reading,
 * failed, empty), one chat (a stand-in conversation under the panel's ONE head row), the floor door (bigger targets, no tabs, no close).
 * Made-up data: Brand Alpha, Seed Racing, the design kit's people; never a real customer. Light / dark and 375 / 1440 from the frame.
 */

const NOW = Date.now()
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString()
const title = (over: Partial<ConversationRow['title']>): ConversationRow['title'] => ({ ref: null, customerSeq: null, subject: null, groupName: null, customerName: null, companyName: null, ...over })

export const OFFICE_ROWS: readonly ConversationRow[] = [
  { key: { recordType: 'SalesOrder', recordId: 'so-0104' }, threadId: 't1', companyId: 'c1', party: { id: 'p1', name: 'Seed Racing' }, kind: 'ORDER', title: title({ ref: 'SEED-SO-0104', subject: 'Team suits 2027', customerName: 'Seed Racing' }), picture: { kind: 'ORDER', recordType: 'SalesOrder', recordId: 'so-0104', fileId: null }, life: { life: 'IN_PRODUCTION', note: null }, memberCount: null, last: { messageId: 'm1', at: at(12), author: { name: 'Bianca Brand', you: false, hidden: false }, kind: 'PHOTO', excerpt: null, fileName: null }, unread: 2, mentioned: false },
  { key: { recordType: 'SalesOrder', recordId: 'so-0107' }, threadId: 't2', companyId: 'c1', party: { id: 'p1', name: 'Seed Racing' }, kind: 'ORDER', title: title({ ref: 'SEED-SO-0107', subject: 'Race suits 2027', customerName: 'Seed Racing' }), picture: { kind: 'ORDER', recordType: 'SalesOrder', recordId: 'so-0107', fileId: null }, life: { life: 'CONFIRMED', note: null }, memberCount: null, last: { messageId: 'm2', at: at(40), author: { name: 'Sam Sales', you: true, hidden: false }, kind: 'TEXT', excerpt: 'The leather arrives on Monday.', fileName: null }, unread: 0, mentioned: false },
  { key: { recordType: 'ChatGroup', recordId: 'g-t2' }, threadId: 't3', companyId: 'c1', party: { id: 'p1', name: 'Seed Racing' }, kind: 'GROUP', title: title({ groupName: 'Leather samples for 2027', customerName: 'Seed Racing' }), picture: { kind: 'GROUP', tone: 'orange', icon: 'layers', photoFileId: null }, life: null, memberCount: 4, last: { messageId: 'm3', at: at(60 * 26), author: { name: 'Dario Designer', you: false, hidden: false }, kind: 'VOICE', excerpt: null, fileName: null }, unread: 0, mentioned: true },
  { key: { recordType: 'Party', recordId: 'p1' }, threadId: 't4', companyId: 'c1', party: { id: 'p1', name: 'Seed Racing' }, kind: 'GENERAL', title: title({ customerName: 'Seed Racing' }), picture: { kind: 'GENERAL', letters: 'S' }, life: null, memberCount: null, last: { messageId: 'm4', at: at(60 * 50), author: { name: null, you: false, hidden: false }, kind: 'SYSTEM', excerpt: 'Bianca added Sam', fileName: null }, unread: 0, mentioned: false },
  { key: { recordType: 'SalesOrder', recordId: 'so-0101' }, threadId: null, companyId: 'c1', party: { id: 'p2', name: 'Brand Alpha' }, kind: 'ORDER', title: title({ ref: 'SEED-SO-0101', subject: null, customerName: 'Brand Alpha' }), picture: { kind: 'ORDER', recordType: 'SalesOrder', recordId: 'so-0101', fileId: null }, life: { life: 'CONFIRMED', note: null }, memberCount: null, last: null, unread: 0, mentioned: false },
]

export const PORTAL_ROWS: readonly ConversationRow[] = [
  { key: { recordType: 'SalesOrder', recordId: 'so-0107' }, threadId: 't2', kind: 'ORDER', title: title({ customerSeq: 14, subject: 'Race suits 2027' }), picture: { kind: 'ORDER', recordType: 'SalesOrder', recordId: 'so-0107', fileId: null }, life: { life: 'CONFIRMED', note: null }, memberCount: null, last: { messageId: 'm5', at: at(5), author: { name: 'Dina Designer', you: false, hidden: false }, kind: 'FILE', excerpt: null, fileName: 'size-chart.xlsx' }, unread: 1, mentioned: true },
  { key: { recordType: 'Party', recordId: 'p1' }, threadId: 't4', kind: 'GENERAL', title: title({ companyName: 'Seed Factory A' }), picture: { kind: 'GENERAL', letters: 'S' }, life: null, memberCount: null, last: { messageId: 'm6', at: at(60 * 25), author: { name: null, you: false, hidden: true }, kind: 'TEXT', excerpt: 'Your samples left today.', fileName: null }, unread: 1, mentioned: false },
  { key: { recordType: 'ChatGroup', recordId: 'g-t2' }, threadId: 't3', kind: 'GROUP', title: title({ groupName: 'Leather samples for 2027' }), picture: { kind: 'GROUP', tone: 'orange', icon: 'layers', photoFileId: null }, life: null, memberCount: 4, last: { messageId: 'm7', at: at(60 * 26), author: { name: 'Bianca Brand', you: true, hidden: false }, kind: 'DELETED', excerpt: null, fileName: null }, unread: 0, mentioned: false },
  { key: { recordType: 'PortalOrderRequest', recordId: 'rq-1' }, threadId: null, kind: 'ORDER', title: title({ customerSeq: null, subject: null }), picture: { kind: 'ORDER', recordType: 'PortalOrderRequest', recordId: 'rq-1', fileId: null }, life: { life: 'DRAFT', note: null }, memberCount: null, last: null, unread: 0, mentioned: false },
]

const ready = (rows: readonly ConversationRow[]): ListState => ({ state: 'ready', rows, nextCursor: null })
const base = { tab: 'ALL', unreadMessages: 0, width: 400, layout: 'beside', api: DESIGN_CHAT_API } as const

/** The facts beside the chat are read, from made-up answers. */
const BIG_API: ChatPanelApi = { ...DESIGN_CHAT_API, info: async () => DEMO_FACTS.info, people: async () => DEMO_FACTS.people, media: async () => DEMO_FACTS.media }

export const designScreen = defineDesignScreen<PanelCaseModel>({
  screen: 'SCR-006-panel',
  title: 'Chat panel · the ONE chat panel (office, portal, floor door)',
  view: PanelCase,
  part: true,
  cases: [
    { id: 'office-list', label: 'Office · the list (newest first)', model: { ...base, door: 'office', view: { kind: 'list' }, list: ready(OFFICE_ROWS), unreadMessages: 2 }, note: 'Otto / Sam: "Chats" · × (New group comes with owr-s1-6); Show All · Unread 2 · Orders · Groups; an empty order says "No message yet".' },
    { id: 'portal-list', label: 'Portal · the list (General first, always)', model: { ...base, door: 'portal', view: { kind: 'list' }, list: ready(PORTAL_ROWS), unreadMessages: 2 }, note: 'Bianca: General first; "The factory" for an author not given to the brand (C1); a draft order with no subject "Your order" (FR-12: the ONE order title rule), "No message yet" (C5).' },
    { id: 'portal-unread', label: 'Portal · Unread', model: { ...base, door: 'portal', view: { kind: 'list' }, tab: 'UNREAD', list: ready(PORTAL_ROWS), unreadMessages: 2 } },
    { id: 'office-groups', label: 'Office · Groups (General + groups)', model: { ...base, door: 'office', view: { kind: 'list' }, tab: 'GROUPS', list: ready(OFFICE_ROWS) } },
    { id: 'reading', label: 'Reading your chats…', model: { ...base, door: 'office', view: { kind: 'list' }, list: { state: 'loading' } } },
    { id: 'failed', label: 'The chats could not be read', model: { ...base, door: 'portal', view: { kind: 'list' }, list: { state: 'error' } } },
    { id: 'empty', label: 'No chat here', model: { ...base, door: 'office', view: { kind: 'list' }, tab: 'UNREAD', list: ready([]) } },
    { id: 'office-chat', label: 'Office · one chat (the head ONE row)', model: { ...base, door: 'office', view: { kind: 'chat', chat: { type: 'SalesOrder', id: 'so-0107', label: 'SEED-SO-0107' } }, list: ready(OFFICE_ROWS) }, note: 'Back · picture + "SEED-SO-0107 · Race suits 2027" / "Seed Racing · Confirmed" · the thread\'s tools · Open the order · close.' },
    { id: 'big', label: 'Office · big: the list, the chat and its facts side by side', model: { ...base, api: BIG_API, layout: 'big', door: 'office', view: { kind: 'chat', chat: { type: 'SalesOrder', id: 'so-0107', label: 'SEED-SO-0107' } }, list: ready(OFFICE_ROWS) }, note: 'From 1180 px; Small puts it beside the page again. The chat has no Back, no close and no ⓘ: the list and the facts stand beside it.' },
    { id: 'big-empty', label: 'Office · big, no chat picked yet', model: { ...base, layout: 'big', door: 'office', view: { kind: 'list' }, list: ready(OFFICE_ROWS) } },
    { id: 'narrow', label: 'Office · 320 px', model: { ...base, door: 'office', view: { kind: 'list' }, list: ready(OFFICE_ROWS), width: 320 } },
    { id: 'wide', label: 'Office · 760 px', model: { ...base, door: 'office', view: { kind: 'list' }, list: ready(OFFICE_ROWS), width: 760 } },
    { id: 'floor-list', label: 'Floor door · bigger targets, no tabs, no close', model: { ...base, door: 'floor', view: { kind: 'list' }, list: ready(PORTAL_ROWS) } },
  ],
})
