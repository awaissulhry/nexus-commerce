import { floorFaceKey } from '@nexus/factory-domain/threads/chat/floor-bridge'
import { defineDesignScreen } from '../../design/design-screen'
import { startDraft, type ComposerContext } from '../../record-thread/composer/model'
import type { CardMessage } from '../../record-thread/card/model'
import { demoHead } from '../../record-thread/head/fixtures'
import type { PortalThreadMessage } from '../../record-thread/partner/model'
import type { RecordThreadModel } from '../../record-thread/RecordThread'
import { BRAND_BETA } from '../../testing/two-brands'
import { DESIGN_CHAT_API } from '../design-api'
import type { ChatPanelApi, ChatPeople } from '../index'
import type { ConversationRow, Face } from '../model'
import { DEMO_PEOPLE, officeFace } from '../profile/fixtures'
import { insideFloor, pickedFloorOf, type Bridge, type FloorPick, type FloorRoom } from './model'
import type { FloorInsideModel } from './view/FloorInside'
import type { NewBridgeModel } from './view/NewBridgeWindow'
import { BridgeCase, type BridgeCaseModel } from './view/BridgeCase'

/**
 * SCR-006-bridge — THE CHAT WITH THE FLOOR (session 5 of the Owner round 2026-12-17, N23 N24; pictures office-bridge-new, office-bridge,
 * portal-bridge, portal-bridge-phone): the new-chat window, the chat on the office's door (the floor person's real name, "shown as", a
 * paper that waits with "Show to the brand") and on the customer's (the shown name alone), its floor people in the info, the rooms the
 * floor reads in the office's list. Made-up data only: the customer is Brand Beta; the people are invented.
 */

const DAY = '2027-01-12'
const at = (time: string) => `${DAY}T${time}:00.000Z`
const id = (n: number) => `0190f0e2-7070-7000-8000-${String(n).padStart(12, '0')}`
const SITE = { id: id(900), code: 'A1', name: 'Demo plant A1' }
const GROUP = id(1)
const ORDER = { id: id(2), number: BRAND_BETA.numbers.order, subject: 'Knee sliders 2027' }
const PARTY = { id: id(3), name: BRAND_BETA.tradeName }
const NAME = 'Knee sliders 2027 — floor'

export const TILDE: FloorPick = { workerId: id(11), name: 'Tilde Demo', team: 'Team Tilde', department: 'Molding', site: SITE, leads: true, suggestedName: 'Team leader · Molding' }
export const LENA: FloorPick = { workerId: id(12), name: 'Lena Demo', team: 'Team Lena', department: 'Sewing', site: SITE, leads: true, suggestedName: 'Team leader · Sewing' }
/** A floor person who leads no team: "a representative" (the wish N23). */
export const NORA: FloorPick = { workerId: id(13), name: 'Nora Demo', team: 'Team Lena', department: 'Sewing', site: SITE, leads: false, suggestedName: 'Floor · Sewing' }
/** A company's whole floor: the leaders first, then the others; long enough for the list's search. */
const WHOLE_FLOOR: readonly FloorPick[] = [TILDE, LENA, ...['Aldo', 'Berit', 'Carlo', 'Dina', 'Emil', 'Frida', 'Gino'].map((first, n) => ({ ...NORA, workerId: id(80 + n), name: `${first} Demo`, team: n % 2 === 0 ? 'Team Tilde' : 'Team Lena' })), NORA]

export const BRIDGE: Bridge = {
  groupId: GROUP,
  partyId: PARTY.id,
  companyId: id(4),
  salesOrderId: ORDER.id,
  openedAt: at('08:30'),
  floorPeople: [{ memberId: id(21), workerId: TILDE.workerId, name: TILDE.name, shownName: TILDE.suggestedName, site: SITE, addedAt: at('08:30'), endedAt: null }],
}

/** The floor person as a face: the shown name alone, never the real one (the server's floorMemberFace). */
const floorFace: Face = { key: floorFaceKey(id(21)), userId: null, name: TILDE.suggestedName, side: 'FACTORY', role: { en: 'Factory floor', it: 'Reparto' }, company: null, letters: 'TM', tone: 'slate', hidden: false, you: false }

const inChat = (face: Face, more: { readonly madeIt?: boolean; readonly you?: boolean } = {}): ChatPeople['people'][number] => ({ ...face, you: more.you ?? false, madeIt: more.madeIt ?? false, mentionable: true, mayTakeOut: false })
const peopleOf = (people: ChatPeople['people'], orderRef: string, addPeople: boolean): ChatPeople => ({ kind: 'GROUP', people: [...people, inChat(floorFace)], everybody: false, may: { addPeople }, floorChat: { orderRef } })

const OFFICE_PEOPLE = peopleOf([inChat(DEMO_PEOPLE.bianca), inChat(officeFace(DEMO_PEOPLE.sam), { you: true, madeIt: true })], ORDER.number, true)
const PORTAL_PEOPLE = peopleOf([inChat(DEMO_PEOPLE.bianca, { you: true }), inChat(DEMO_PEOPLE.sam)], BRAND_BETA.customerRef, false)

const ROOM_LAST: NonNullable<FloorRoom['last']> = { messageId: id(31), at: at('09:10'), authorKind: 'WORKER', authorName: 'Tilde Demo', authorHidden: false, excerpt: 'Which thread for the red panel?', floorKind: 'QUESTION', erased: false }
export const ROOMS: readonly FloorRoom[] = [
  { kind: 'EVERYBODY', recordType: 'FloorRoom', recordId: id(41), site: SITE, team: null, last: { ...ROOM_LAST, messageId: id(32), authorKind: 'USER', authorName: 'Sam Sales', excerpt: 'The line stops at 15:00 today.', floorKind: null }, lastAt: at('08:45'), unread: 0, mayWrite: true },
  { kind: 'TEAM', recordType: 'TeamRoom', recordId: id(42), site: SITE, team: { id: id(51), name: 'Team Tilde' }, last: ROOM_LAST, lastAt: at('09:10'), unread: 2, mayWrite: true },
  { kind: 'TEAM', recordType: 'TeamRoom', recordId: null, site: SITE, team: { id: id(52), name: 'Team Lena' }, last: null, lastAt: null, unread: 0, mayWrite: true },
]

const refuse = () => Promise.reject(new Error('design case: no API'))
const portOf = (door: 'office' | 'portal', people: ChatPeople, bridge: Bridge | null): ChatPanelApi => ({
  ...DESIGN_CHAT_API,
  door,
  people: () => Promise.resolve(people),
  ...(door === 'office'
    ? { floor: { pickList: refuse, open: refuse, read: () => (bridge ? Promise.resolve(bridge) : refuse()), add: refuse, takeOut: refuse, setStatus: refuse, showFile: refuse, hideFile: refuse, rooms: () => Promise.resolve({ rooms: [...ROOMS] }), openRoom: refuse, questions: refuse } }
    : {}),
})

const rowOf = (more: Partial<ConversationRow> = {}): ConversationRow => ({
  key: { recordType: 'ChatGroup', recordId: GROUP },
  threadId: id(61),
  companyId: BRIDGE.companyId,
  party: PARTY,
  kind: 'GROUP',
  title: { ref: null, customerSeq: null, subject: null, groupName: NAME, customerName: PARTY.name, companyName: null },
  picture: { kind: 'GROUP', tone: 'violet', icon: 'factory', photoFileId: null },
  life: null,
  memberCount: 3,
  last: { messageId: id(71), at: at('10:30'), author: { name: DEMO_PEOPLE.bianca.name, you: false, hidden: false }, kind: 'TEXT', excerpt: 'Perfect, go on. Here is the size list.', fileName: null },
  unread: 0,
  ...more,
})

// ── the office's conversation (picture office-bridge) ────────────────────────────────────────────────────────────────────────────
const card = (n: number, time: string, over: Partial<CardMessage>): CardMessage => ({ id: id(100 + n), kind: 'ours', channel: 'APP', author: null, authorKind: 'USER', at: at(time), body: '', mentions: [], files: [], ...over })
const bianca = { kind: 'theirs', channel: 'PORTAL', author: DEMO_PEOPLE.bianca.name, authorKind: 'PARTY', senderKey: 'PARTY:bianca', authorFaceKey: DEMO_PEOPLE.bianca.key } as const
const tilde = { author: TILDE.suggestedName, authorKind: 'WORKER', senderKey: 'WORKER:tilde', authorFaceKey: floorFace.key } as const

export const OFFICE_CARDS: readonly CardMessage[] = [
  card(1, '09:41', { ...bianca, body: 'Hello! Can you send a photo of the logo on the knee slider before you mould all 40?' }),
  card(2, '09:44', { author: 'Sam Sales', senderKey: 'USER:sam', mine: true, body: 'Team leader, can you do it today?' }),
  card(3, '10:20', { ...tilde, floorKind: 'UPDATE', body: 'First piece, logo is on the left side.' }),
  card(4, '10:21', { ...tilde, floorKind: 'QUESTION', body: 'Is the left side right for you?' }),
  card(5, '10:30', { ...bianca, body: 'Perfect, go on. Here is the size list.', files: [{ id: id(201), name: 'sizes-knee-slider.pdf', sizeBytes: 84_000, contentType: 'application/pdf', status: 'AVAILABLE', waits: 'floor', mayShow: true }] }),
  card(6, '10:42', { ...tilde, floorKind: 'UPDATE', files: [{ id: id(202), name: 'mould-check.pdf', sizeBytes: 120_000, contentType: 'application/pdf', status: 'AVAILABLE', waits: 'brand', mayShow: true }] }),
]

const CONTEXT: ComposerContext = { recordType: 'ChatGroup', recordId: GROUP, recordLabel: NAME, party: { name: PARTY.name }, can: { post: true, email: false, manage: false }, people: [], portal: true }
const thread: RecordThreadModel = {
  title: NAME,
  feed: {
    state: 'ready',
    messages: OFFICE_CARDS,
    events: [],
    context: { partyName: PARTY.name, canReadFiles: true, canReply: false, replyWays: { note: true, email: false, portal: true } },
    more: false,
    older: 'idle',
    now: at('11:00'),
  },
  composer: {
    context: CONTEXT,
    draft: startDraft(CONTEXT, { chat: true }),
    notes: [],
    sending: false,
    files: [],
    recordFiles: [],
    canUpload: true,
    canShare: true,
    canPick: false,
    to: [],
    cc: [],
    subject: '',
    contacts: [],
  },
}
const head = demoHead({ record: NAME, party: { name: PARTY.name, role: 'customer' }, answers: null, counts: {}, width: null, chatDoor: 'close', canManage: true, projects: [] })

// ── the customer's conversation (pictures portal-bridge) ─────────────────────────────────────────────────────────────────────────
const said = (n: number, time: string, over: Partial<PortalThreadMessage>): PortalThreadMessage => ({ id: id(300 + n), side: 'company', channel: 'portal', author: { name: null, mine: false }, body: '', attachments: [], at: at(time), ...over })
const leader = { author: { name: TILDE.suggestedName, mine: false }, authorFaceKey: floorFace.key } as const
export const PORTAL_MESSAGES: readonly PortalThreadMessage[] = [
  said(1, '09:41', { side: 'partner', author: { name: DEMO_PEOPLE.bianca.name ?? '', mine: true }, body: 'Hello! Can you send a photo of the logo on the knee slider before you mould all 40?' }),
  said(2, '09:44', { author: { name: 'Sam Sales', mine: false }, authorFaceKey: DEMO_PEOPLE.sam.key, body: 'Team leader, can you do it today?' }),
  said(3, '10:20', { ...leader, floorKind: 'UPDATE', body: 'First piece, logo is on the left side.' }),
  said(4, '10:21', { ...leader, floorKind: 'QUESTION', body: 'Is the left side right for you?' }),
  said(5, '10:30', { side: 'partner', author: { name: DEMO_PEOPLE.bianca.name ?? '', mine: true }, body: 'Perfect, go on. Here is the size list.', attachments: [{ id: id(201), name: 'sizes-knee-slider.pdf', sizeBytes: 84_000, contentType: 'application/pdf', href: '#' }] }),
  said(6, '10:42', { ...leader, floorKind: 'UPDATE', fileWaits: true }),
]
const column: Extract<BridgeCaseModel, { kind: 'portal' }>['column'] = {
  kind: 'record',
  state: 'ready',
  title: NAME,
  recordName: NAME,
  companyName: DEMO_PEOPLE.sam.company ?? '',
  messages: PORTAL_MESSAGES,
  composer: { value: '', busy: false, held: null },
  now: at('11:00'),
}

// ── the window (picture office-bridge-new) and the info's floor part ─────────────────────────────────────────────────────────────
const PICK: readonly Face[] = [DEMO_PEOPLE.bianca, DEMO_PEOPLE.dario, { ...officeFace(DEMO_PEOPLE.sam), you: true }, officeFace(DEMO_PEOPLE.dina), officeFace(DEMO_PEOPLE.sara)]
const windowOf = (more: Partial<NewBridgeModel> = {}): NewBridgeModel => ({
  start: { party: PARTY, order: ORDER },
  customers: [],
  party: PARTY,
  about: 'order',
  name: NAME,
  pick: PICK,
  picks: [DEMO_PEOPLE.bianca.userId ?? ''],
  me: DEMO_PEOPLE.sam.name,
  floorPick: [TILDE, LENA],
  floor: [pickedFloorOf(TILDE)],
  held: null,
  busy: false,
  refusal: null,
  ...more,
})
const CUSTOMERS = [PARTY, { id: id(5), name: 'Demo Riders Club' }]
const insideOf = (more: Partial<FloorInsideModel> = {}): FloorInsideModel => ({ people: insideFloor(BRIDGE), mayChange: true, addOpen: false, pick: null, picked: [], held: null, busy: null, refusal: null, ...more })

const office = { kind: 'office', chat: rowOf(), api: portOf('office', OFFICE_PEOPLE, BRIDGE), thread, head, width: 520 } as const
const portal = { kind: 'portal', chat: rowOf({ party: undefined, companyId: undefined }), api: portOf('portal', PORTAL_PEOPLE, null), column } as const

export const designScreen = defineDesignScreen<BridgeCaseModel>({
  screen: 'SCR-006-bridge',
  title: 'The chat with the floor (office, portal)',
  view: BridgeCase,
  part: true,
  cases: [
    { id: 'new-order', label: 'Chat with the floor, from an order', model: { kind: 'window', window: windowOf() }, note: 'Picture office-bridge-new: About (this order · all orders), the name, the customer’s people, the office, the floor people with the name the customer reads.' },
    { id: 'new-panel', label: 'From the chat panel: the Customer select first', model: { kind: 'window', window: windowOf({ start: { party: null, order: null }, customers: CUSTOMERS, about: 'all', name: 'All orders — floor', floor: [], picks: [], held: 'new.floorNeeded' }) } },
    { id: 'new-reading', label: 'Reading the people', model: { kind: 'window', window: windowOf({ pick: null, floorPick: null, picks: [], floor: [], held: 'new.floorNeeded' }) } },
    { id: 'new-failed', label: 'The people could not be read; a refusal', model: { kind: 'window', window: windowOf({ pick: 'failed', floorPick: 'failed', picks: [], floor: [], held: 'new.floorNeeded', refusal: 'refused.other' }) } },
    { id: 'new-everyone', label: 'The whole floor: leaders first, then the others; a person who leads no team', model: { kind: 'window', window: windowOf({ floorPick: WHOLE_FLOOR, floor: [pickedFloorOf(TILDE), pickedFloorOf(NORA)] }) } },
    { id: 'new-no-floor', label: 'A company without floor people', model: { kind: 'window', window: windowOf({ floorPick: [], floor: [], held: 'new.floorNeeded' }) } },
    { id: 'office', label: 'Office · the chat', model: office, note: 'Picture office-bridge: "In it:", the banner, "shown as", Update / Question, "Show to the floor", "Close the chat".' },
    { id: 'office-closed', label: 'Office · closed: "Open again"', model: { ...office, head: { ...head, chatDoor: 'open', closed: { by: 'Sam Sales', at: at('11:00') } }, thread: { ...thread, composer: { ...thread.composer, context: { ...thread.composer.context, closed: { by: 'Sam Sales', at: at('11:00') } } } } } },
    { id: 'office-phone', label: 'Office · 375 px wide ("Close the chat" is its icon)', model: { ...office, width: 375 } },
    { id: 'portal', label: 'Portal · the chat', model: { ...portal, width: 520, phone: false }, note: 'Picture portal-bridge: only the shown name; "A file waits for the office."' },
    { id: 'portal-phone', label: 'Portal · a phone', model: { ...portal, width: 390, phone: true } },
    { id: 'inside', label: 'The info · its floor people (office)', model: { kind: 'inside', inside: insideOf() } },
    { id: 'inside-add', label: 'The info · adding a floor person', model: { kind: 'inside', inside: insideOf({ addOpen: true, pick: [TILDE, LENA], picked: [pickedFloorOf(LENA)] }) } },
    { id: 'inside-empty', label: 'The info · nobody of the floor', model: { kind: 'inside', inside: insideOf({ people: [], mayChange: false }) } },
    { id: 'rooms', label: 'Office · Groups: the rooms the floor reads', model: { kind: 'list', rows: [rowOf()], api: portOf('office', OFFICE_PEOPLE, BRIDGE), tab: 'GROUPS', width: 440 } },
  ],
})
