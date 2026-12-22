import { createElement, type ReactElement } from 'react'
import { defineDesignScreen } from '../../design/design-screen'
import { BRAND_BETA } from '../../testing/two-brands'
import { DEMO_COMPANIES } from '../../../shell/design-data'
import type { ChatInfoAnswer, PersonAnswer } from '../index'
import type { ConversationRow, Face } from '../model'
import type { MediaItem, PersonRow } from './model'
import { ChatInfoView, type ChatInfoModel } from './view/ChatInfo'
import type { MediaTabsModel } from './view/MediaTabs'
import { PeopleFacesView, type PeopleFacesModel } from './view/PeopleFaces'
import type { PeopleListModel } from './view/PeopleList'
import { PersonProfileView, type PersonProfileModel } from './view/PersonProfile'

/**
 * SCR-006-profile — owr-s1-6 steps 6.2–6.4: the chat INFO (people, Add people, take out, the picture edit, photos · files · voice), a
 * PERSON's profile ("chats with this person", "The factory") and the band's PEOPLE faces, in both doors (prototype chat.js:38,
 * :146-181; look rows r16–r23 of LF2/look/S1.md). Made-up data only: the customer is Brand Beta (the reader of the two-brand wall), the
 * factory the design's demo company; the people are the prototype's invented names. Nothing of Brand Alpha appears.
 */

const FACTORY = DEMO_COMPANIES[0]?.name ?? 'Officina Demo S.r.l.'
const CUSTOMER = BRAND_BETA.tradeName
const id = (n: number) => `0190f0e2-6060-7000-8000-${String(n).padStart(12, '0')}`
const role = (en: string, it: string) => ({ en, it })

/** The invented people of the design (the prototype's names), as the server's faces. */
const face = (n: number, name: string, side: Face['side'], r: { en: string; it: string }, company: string | null, letters: string, more: Partial<Face> = {}): Face => ({
  key: `u:${id(n)}`,
  userId: id(n),
  name,
  side,
  role: r,
  company,
  letters,
  tone: 'blue',
  hidden: false,
  you: false,
  ...more,
})
export const DEMO_PEOPLE = {
  bianca: face(1, 'Bianca Brand', 'CUSTOMER', role('Buyer', 'Acquisti'), CUSTOMER, 'BB'),
  dario: face(2, 'Dario Designer', 'CUSTOMER', role('Designer', 'Designer'), CUSTOMER, 'DR'),
  fiona: face(3, 'Fiona Finance', 'CUSTOMER', role('Finance', 'Amministrazione'), CUSTOMER, 'FF'),
  rico: face(4, 'Rico Race-manager', 'CUSTOMER', role('Team manager', 'Team manager'), CUSTOMER, 'RR'),
  sam: face(5, 'Sam Sales', 'FACTORY', role('Sales', 'Vendite'), FACTORY, 'SS'),
  dina: face(6, 'Dina Designer', 'FACTORY', role('Designer', 'Designer'), FACTORY, 'DD'),
  sara: face(7, 'Sara Sales', 'FACTORY', role('Sales', 'Vendite'), FACTORY, 'SA'),
  otto: face(8, 'Otto Owner', 'FACTORY', role('Owner', 'Titolare'), FACTORY, 'OW'),
} as const

/** On the office the factory's own people carry no company (the sub says "Factory office"). */
export const officeFace = (one: Face): Face => (one.side === 'FACTORY' ? { ...one, company: null } : one)
/** A factory person NOT given to the brand, as the portal reads them (C1): no id, no name. */
export const HIDDEN: Face = { key: 'factory:1', userId: null, name: null, side: 'FACTORY', role: null, company: FACTORY, letters: 'F', tone: 'slate', hidden: true, you: false }
const you = (one: Face): Face => ({ ...one, you: true })
const row = (one: Face, more: Partial<PersonRow> = {}): PersonRow => ({ ...one, madeIt: false, mentionable: !one.hidden, mayTakeOut: false, ...more })

const GROUP_ID = id(100)
const ORDER_ID = id(200)
const title = (more: Partial<ChatInfoAnswer['title']>): ChatInfoAnswer['title'] => ({ ref: null, customerSeq: null, subject: null, groupName: null, customerName: null, companyName: null, ...more })
const may = (more: Partial<ChatInfoAnswer['may']> = {}): ChatInfoAnswer['may'] => ({ rename: false, picture: false, delete: false, addPeople: false, openOrder: false, ...more })

const groupInfo = (door: 'office' | 'portal', more: Partial<ChatInfoAnswer> = {}): ChatInfoAnswer => ({
  kind: 'GROUP',
  title: title({ groupName: 'Leather samples for 2027', customerName: door === 'office' ? CUSTOMER : null }),
  picture: { kind: 'GROUP', tone: 'orange', icon: 'layers', photoFileId: null },
  life: null,
  memberCount: 4,
  counts: { photos: 0, files: 1, voice: 1 },
  madeBy: DEMO_PEOPLE.bianca,
  problem: null,
  may: may(),
  ...more,
})
const orderInfo = (door: 'office' | 'portal', more: Partial<ChatInfoAnswer> = {}): ChatInfoAnswer => ({
  kind: 'ORDER',
  title: title(door === 'office' ? { ref: BRAND_BETA.numbers.order, subject: 'Race suits 2027', customerName: CUSTOMER } : { customerSeq: 14, subject: 'Race suits 2027' }),
  picture: { kind: 'ORDER', recordType: 'SalesOrder', recordId: ORDER_ID, fileId: null },
  life: { life: 'CONFIRMED', note: null },
  memberCount: null,
  counts: { photos: 1, files: 2, voice: 1 },
  madeBy: null,
  problem: door === 'office' ? false : null,
  may: may({ addPeople: true, openOrder: true }),
  ...more,
})
const generalInfo = (door: 'office' | 'portal'): ChatInfoAnswer => ({
  kind: 'GENERAL',
  title: title(door === 'office' ? { customerName: CUSTOMER } : { companyName: FACTORY }),
  picture: { kind: 'GENERAL', letters: door === 'office' ? 'B' : 'O' },
  life: null,
  memberCount: null,
  counts: { photos: 0, files: 0, voice: 0 },
  madeBy: null,
  problem: null,
  may: may(),
})

const media = (door: 'office' | 'portal', more: Partial<MediaTabsModel> = {}): MediaTabsModel => ({
  door,
  tab: 'PHOTO',
  counts: { photos: 0, files: 1, voice: 1 },
  state: 'ready',
  items: [],
  more: false,
  loadingMore: false,
  thumbs: {},
  today: '2026-11-30',
  ...more,
})
const file = (n: number, author: Face, name: string, contentType: string, at: string, locked?: 'PRICED'): MediaItem => ({
  messageId: id(300 + n),
  at,
  author,
  file: { id: id(400 + n), kind: contentType.startsWith('audio/') ? 'AUDIO' : contentType.startsWith('image/') ? 'PHOTO' : 'DOCUMENT', originalName: name, contentType, sizeBytes: 1_200_000, status: 'AVAILABLE', ...(locked ? { locked } : {}) },
})

const people = (door: 'office' | 'portal', list: readonly PersonRow[], more: Partial<PeopleListModel> = {}): PeopleListModel => ({
  door,
  kind: 'GROUP',
  state: 'ready',
  people: list,
  everybody: false,
  mayAdd: false,
  addOpen: false,
  candidates: null,
  busy: null,
  justAdded: null,
  problem: false,
  peopleByCustomerHref: null,
  ...more,
})

const info = (door: 'office' | 'portal', answer: ChatInfoAnswer, list: PeopleListModel, more: Partial<ChatInfoModel> = {}): ChatInfoModel => ({
  door,
  state: 'ready',
  errorKey: null,
  info: answer,
  photoUrl: null,
  rename: { open: false, value: '', busy: false },
  picEditOpen: false,
  picBusy: false,
  notice: null,
  people: list,
  media: media(door, { counts: answer.counts }),
  doors: { search: true, openOrder: true, photo: true },
  ...more,
})

// The group "Leather samples for 2027": Bianca made it; Dario, Sam and Dina are in.
const groupPortal = [row(you(DEMO_PEOPLE.bianca), { madeIt: true }), row(DEMO_PEOPLE.dario, { mayTakeOut: true }), row(DEMO_PEOPLE.sam, { mayTakeOut: true }), row(DEMO_PEOPLE.dina, { mayTakeOut: true })]
const groupOffice = [row(DEMO_PEOPLE.bianca, { madeIt: true }), row(DEMO_PEOPLE.dario, { mayTakeOut: true }), row(officeFace(DEMO_PEOPLE.sam), { mayTakeOut: true }), row(officeFace(DEMO_PEOPLE.dina), { mayTakeOut: true })]
const orderPortal = [row(you(DEMO_PEOPLE.bianca), { mayTakeOut: true }), row(DEMO_PEOPLE.dario, { mayTakeOut: true }), row(DEMO_PEOPLE.sam, { mayTakeOut: true }), row(DEMO_PEOPLE.dina, { mayTakeOut: true })]
const orderOffice = [row(DEMO_PEOPLE.bianca, { mayTakeOut: true }), row(DEMO_PEOPLE.dario, { mayTakeOut: true }), row(officeFace(DEMO_PEOPLE.sam), { mayTakeOut: true }), row(officeFace(DEMO_PEOPLE.dina), { mayTakeOut: true })]

const chatRow = (key: ConversationRow['key'], kind: ConversationRow['kind'], t: ConversationRow['title'], picture: ConversationRow['picture'], more: Partial<ConversationRow> = {}): ConversationRow => ({
  key,
  threadId: null,
  kind,
  title: t,
  picture,
  life: null,
  memberCount: null,
  last: null,
  unread: 0,
  mentioned: false,
  ...more,
})
const personChats = (door: 'office' | 'portal'): ConversationRow[] => [
  chatRow({ recordType: 'Party', recordId: id(500) }, 'GENERAL', title(door === 'office' ? { customerName: CUSTOMER } : { companyName: FACTORY }), { kind: 'GENERAL', letters: 'O' }),
  chatRow({ recordType: 'SalesOrder', recordId: ORDER_ID }, 'ORDER', orderInfo(door).title, orderInfo(door).picture, { life: { life: 'CONFIRMED', note: null } }),
  chatRow({ recordType: 'ChatGroup', recordId: GROUP_ID }, 'GROUP', groupInfo(door).title, groupInfo(door).picture, { memberCount: 4 }),
  chatRow({ recordType: 'SalesOrder', recordId: id(201) }, 'ORDER', door === 'office' ? title({ ref: BRAND_BETA.numbers.quote, subject: 'Team suit — rider 19', customerName: CUSTOMER }) : title({ customerSeq: 13, subject: 'Team suit — rider 19' }), { kind: 'ORDER', recordType: 'SalesOrder', recordId: id(201), fileId: null }, { life: { life: 'IN_PRODUCTION', note: null } }),
  chatRow({ recordType: 'ChatGroup', recordId: id(101) }, 'GROUP', title({ groupName: 'New model 2028 — airbag suit', customerName: door === 'office' ? CUSTOMER : null }), { kind: 'GROUP', tone: 'violet', icon: 'flag', photoFileId: null }, { memberCount: 3 }),
]
const person = (door: 'office' | 'portal', answer: PersonAnswer | null, more: Partial<PersonProfileModel> = {}): PersonProfileModel => ({ door, state: answer ? 'ready' : 'loading', errorKey: null, answer, canFind: true, ...more })

/** An office order chat's facts as the server answers them (the panel's big design case): made-up people, two pictures. */
export const DEMO_FACTS = {
  info: orderInfo('office', { may: may({ openOrder: true, addPeople: true }) }),
  people: { kind: 'ORDER' as const, people: [...orderOffice], everybody: false, may: { addPeople: true } },
  media: { items: [file(41, DEMO_PEOPLE.bianca, 'back_logo_v3.png', 'image/png', '2026-12-08T09:00:00Z'), file(42, DEMO_PEOPLE.sam, 'front.png', 'image/png', '2026-12-07T09:00:00Z')], nextCursor: null },
}

export type ProfileCase = { readonly kind: 'info'; readonly model: ChatInfoModel } | { readonly kind: 'person'; readonly model: PersonProfileModel } | { readonly kind: 'faces'; readonly model: PeopleFacesModel }

function ProfileDesign({ model }: { readonly model: ProfileCase }): ReactElement {
  if (model.kind === 'faces') return createElement('div', { style: { padding: 16 } }, createElement(PeopleFacesView, { model: model.model }))
  const body = model.kind === 'info' ? createElement(ChatInfoView, { model: model.model }) : createElement(PersonProfileView, { model: model.model })
  // As in the panel: 400 px wide, the view's own height.
  return createElement('div', { style: { inlineSize: 'min(400px, 100%)', blockSize: 760, border: '1px solid var(--nds-border-subtle)' } }, body)
}

const portalAdd = people('portal', orderPortal, { kind: 'ORDER', mayAdd: true, addOpen: true, candidates: [DEMO_PEOPLE.fiona, DEMO_PEOPLE.rico, DEMO_PEOPLE.sara] })
const officeAdd = people('office', orderOffice, { kind: 'ORDER', mayAdd: true, addOpen: true, candidates: [DEMO_PEOPLE.fiona, DEMO_PEOPLE.rico, officeFace(DEMO_PEOPLE.sara)], peopleByCustomerHref: '/w/DEMO/people/by-customer' })

export const designScreen = defineDesignScreen<ProfileCase>({
  screen: 'SCR-006-profile',
  title: 'Chat info, a person’s profile and the band’s People faces',
  view: ProfileDesign,
  cases: [
    {
      id: 'group-portal',
      label: 'Group info — the buyer (r16): the factory wrote, so no Delete',
      model: { kind: 'info', model: info('portal', groupInfo('portal', { may: may({ rename: true, picture: true, addPeople: true }) }), people('portal', groupPortal, { mayAdd: true }), { media: media('portal', { tab: 'PHOTO' }) }) },
      note: 'Camera and pencil (her own group); "4 people" + Add people; Your team / Factory flags; "made it" on Bianca, × on the others; tabs Photos 0 · Files 1 · Voice 1; "Nothing here yet."',
    },
    {
      id: 'group-office-owner',
      label: 'Group info — the owner (r17): Delete the group, Customer / Factory flags',
      model: { kind: 'info', model: info('office', groupInfo('office', { may: may({ rename: true, picture: true, delete: true, addPeople: true }) }), people('office', groupOffice, { mayAdd: true })) },
      note: 'Sub "Group · 4 people · Brand Beta"; factory people say "Factory office".',
    },
    {
      id: 'group-office-sales-own',
      label: 'Group info — sales on its own group (r18): pencil and camera, no bin; a photo tile',
      model: {
        kind: 'info',
        model: info('office', groupInfo('office', { may: may({ rename: true, picture: true, addPeople: true }), counts: { photos: 1, files: 0, voice: 0 }, picture: { kind: 'GROUP', tone: 'emerald', icon: 'msg', photoFileId: null } }), people('office', groupOffice, { mayAdd: true }), {
          media: media('office', { counts: { photos: 1, files: 0, voice: 0 }, items: [file(1, DEMO_PEOPLE.bianca, 'Sample.jpg', 'image/jpeg', '2026-11-30T07:20:00.000Z')] }),
        }),
      },
    },
    {
      id: 'group-picture-edit',
      label: 'The picture edit open: Colour · Picture · Or a photo',
      model: { kind: 'info', model: info('portal', groupInfo('portal', { may: may({ rename: true, picture: true }) }), people('portal', groupPortal), { picEditOpen: true }) },
      note: '8 swatches 30 (orange pressed), 8 icons 34 (layers pressed), "Load a photo…".',
    },
    {
      id: 'group-rename',
      label: 'The rename field open (Enter saves, Esc cancels)',
      model: { kind: 'info', model: info('office', groupInfo('office', { may: may({ rename: true, picture: true }) }), people('office', groupOffice), { rename: { open: true, value: 'Leather samples for 2027', busy: false } }) },
    },
    {
      id: 'group-reader-only',
      label: 'Group info — a reader with no right (the floor and the designers): no pencil, camera, bin or Add people',
      model: { kind: 'info', model: info('portal', groupInfo('portal'), people('portal', groupPortal.map((one) => ({ ...one, mayTakeOut: false })))) },
    },
    {
      id: 'order-portal-add',
      label: 'Order chat info — the buyer, Add people open (r22)',
      model: { kind: 'info', model: info('portal', orderInfo('portal'), portalAdd) },
      note: '"4 people on this order" + Close; the dashed box: Fiona, Rico (Your team), Sara (Factory), each + Add; the lock note; members with ×.',
    },
    {
      id: 'order-office-add',
      label: 'Order chat info — the owner, Add people open (r23): the note ends with People by customer; the problem line',
      model: { kind: 'info', model: info('office', orderInfo('office', { problem: true }), { ...officeAdd, problem: true }) },
    },
    {
      id: 'order-just-added',
      label: 'A person just added: the row says "added" in green',
      model: { kind: 'info', model: info('portal', orderInfo('portal'), people('portal', [...orderPortal, row(DEMO_PEOPLE.fiona, { mayTakeOut: true })], { kind: 'ORDER', mayAdd: true, justAdded: DEMO_PEOPLE.fiona.userId })) },
    },
    {
      id: 'order-nobody',
      label: 'An order with nobody yet (and the reader may add)',
      model: { kind: 'info', model: info('portal', orderInfo('portal'), people('portal', [], { kind: 'ORDER', mayAdd: true })) },
    },
    {
      id: 'order-all-here',
      label: 'The add box when everybody is in already',
      model: { kind: 'info', model: info('portal', orderInfo('portal'), people('portal', orderPortal, { kind: 'ORDER', mayAdd: true, addOpen: true, candidates: [] })) },
    },
    {
      id: 'order-files',
      label: 'The Files tab: rows newest first, a locked priced file named by its lock words',
      model: {
        kind: 'info',
        model: info('office', orderInfo('office'), people('office', orderOffice, { kind: 'ORDER' }), {
          media: media('office', {
            tab: 'FILE',
            counts: { photos: 1, files: 2, voice: 1 },
            items: [file(2, officeFace(DEMO_PEOPLE.sam), 'Leather-samples-2027.pdf', 'application/pdf', '2026-11-30T04:05:00.000Z'), file(3, DEMO_PEOPLE.bianca, 'Price list.xlsx', 'application/vnd.ms-excel', '2026-11-28T09:00:00.000Z', 'PRICED')],
            more: true,
          }),
        }),
      },
    },
    {
      id: 'order-voice',
      label: 'The Voice tab',
      model: { kind: 'info', model: info('portal', orderInfo('portal'), people('portal', orderPortal, { kind: 'ORDER' }), { media: media('portal', { tab: 'VOICE', counts: { photos: 1, files: 2, voice: 1 }, items: [file(4, DEMO_PEOPLE.sam, 'voice.webm', 'audio/webm', '2026-11-29T16:10:00.000Z')] }) }) },
    },
    {
      id: 'general-portal',
      label: 'General — the portal: everybody, no Add people, its note (C4)',
      model: { kind: 'info', model: info('portal', generalInfo('portal'), people('portal', [row(you(DEMO_PEOPLE.bianca)), row(DEMO_PEOPLE.dario), row(DEMO_PEOPLE.sam), row(HIDDEN)], { kind: 'GENERAL', everybody: true })) },
    },
    {
      id: 'general-office',
      label: 'General — the office',
      model: { kind: 'info', model: info('office', generalInfo('office'), people('office', [row(DEMO_PEOPLE.bianca), row(DEMO_PEOPLE.dario), row(officeFace(DEMO_PEOPLE.sam))], { kind: 'GENERAL', everybody: true })) },
    },
    { id: 'info-loading', label: 'Reading the chat info', model: { kind: 'info', model: { ...info('portal', groupInfo('portal'), people('portal', [])), state: 'loading', info: null } } },
    { id: 'info-not-found', label: 'Out of reach: "Chat not found."', model: { kind: 'info', model: { ...info('portal', groupInfo('portal'), people('portal', [])), state: 'error', info: null, errorKey: 'info.notFound' } } },
    { id: 'info-refused', label: 'A refusal under the acts (the maker stays)', model: { kind: 'info', model: info('portal', groupInfo('portal', { may: may({ rename: true, picture: true, addPeople: true }) }), people('portal', groupPortal, { mayAdd: true }), { notice: { key: 'info.refused.makerStays', bad: true } }) } },
    {
      id: 'person-portal-sam',
      label: 'Profile — the buyer opens Sam Sales (r19): All messages of Sam, 5 chats',
      model: { kind: 'person', model: person('portal', { face: DEMO_PEOPLE.sam, chats: personChats('portal'), mayFindMessages: true }) },
    },
    {
      id: 'person-portal-hidden',
      label: 'Profile — "The factory" (r20): no chats, no All messages, the lock note',
      model: { kind: 'person', model: person('portal', { face: HIDDEN, chats: [], mayFindMessages: false }) },
    },
    {
      id: 'person-office-bianca',
      label: 'Profile — the owner opens Bianca Brand (r21): the customer in each sub line',
      model: { kind: 'person', model: person('office', { face: DEMO_PEOPLE.bianca, chats: personChats('office'), mayFindMessages: true }) },
    },
    { id: 'person-you', label: 'Profile — yourself: "(you)"', model: { kind: 'person', model: person('portal', { face: you(DEMO_PEOPLE.bianca), chats: personChats('portal').slice(0, 1), mayFindMessages: true }) } },
    { id: 'person-none', label: 'Profile — no chat together yet', model: { kind: 'person', model: person('office', { face: officeFace(DEMO_PEOPLE.sara), chats: [], mayFindMessages: true }) } },
    { id: 'person-loading', label: 'Reading the profile', model: { kind: 'person', model: person('portal', null) } },
    { id: 'faces-four', label: 'Band faces: 4 people (r22, r23)', model: { kind: 'faces', model: { door: 'portal', state: 'ready', people: orderPortal, mayAdd: true } } },
    { id: 'faces-many', label: 'Band faces: 6 people, four faces shown', model: { kind: 'faces', model: { door: 'office', state: 'ready', people: [...orderOffice, row(DEMO_PEOPLE.fiona), row(officeFace(DEMO_PEOPLE.sara))], mayAdd: true } } },
    { id: 'faces-add', label: 'Band faces: nobody yet — "Add people"', model: { kind: 'faces', model: { door: 'portal', state: 'ready', people: [], mayAdd: true } } },
    { id: 'faces-hidden', label: 'Band faces on the portal with a factory person not given to the brand: "F" on slate', model: { kind: 'faces', model: { door: 'portal', state: 'ready', people: [row(you(DEMO_PEOPLE.bianca)), row(HIDDEN)], mayAdd: false } } },
  ],
})
