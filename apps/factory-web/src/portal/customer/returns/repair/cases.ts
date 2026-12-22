import type { DesignCase } from '../../../../lib/design/design-screen'
import { PREFIX, returnableRead } from '../design-data'
import type { ListCases } from '../list-cases'
import type { ReturnsCaseBuilder } from '../view/ReturnsCase'
import type { RepairItem, RepairsRead } from './api'
import { EMPTY_REPAIR_DRAFT, OTHER_GARMENT, repairStartProblems, type RepairDraft } from './model'
import type { RepairAskModel } from './RepairAsk'

/**
 * SCR-187's cases of B-W2b-342 (made-up data only): the page's "Your repairs" section (rows, a failed read, loading) and, behind
 * the band's ⋯, "Ask for a repair or alteration" (s4 N28: the garment from what we delivered or by its serial, a repair or an
 * alteration, what is wrong, the work wanted; its problems, refused, closing with typed work, sent). ../fixtures spreads them in.
 */

const id = (n: number) => `0190f0e2-1970-7000-8000-${String(n).padStart(12, '0')}`
const AT = '2026-11-10T09:30:00.000Z'

const row = (n: number, over: Partial<RepairItem>): RepairItem => ({
  id: id(3400 + n),
  number: `REP-2026-00${40 + n}`,
  kind: 'REPAIR',
  stage: 'AWAITING_GOODS',
  channel: 'PORTAL',
  opened: AT,
  open: true,
  next: { code: 'SEND_GARMENT', forYou: true },
  garment: { style: { code: 'JKT-DEMO-01', name: 'Giacca Demo Touring' }, colourway: { code: 'NER', name: 'Nero' }, size: '52', serial: 'SN-DEMO-000123' },
  estimate: null,
  ...over,
})

export function repairsRead(items?: RepairItem[]): RepairsRead {
  return {
    items: items ?? [
      row(1, {}),
      row(2, { stage: 'ESTIMATED', next: { code: 'ANSWER_ESTIMATE', forYou: true }, estimate: { revision: 1, status: 'SENT' }, channel: 'LINK' }),
      row(3, { kind: 'ALTERATION', stage: 'IN_REPAIR', next: { code: 'WE_REPAIR', forYou: false }, estimate: { revision: 1, status: 'ACCEPTED' }, garment: { style: { code: 'PNT-DEMO-02', name: 'Pantalone Demo Touring' }, colourway: null, size: '50', serial: null } }),
      row(4, { stage: 'SHIPPED', open: false, next: { code: 'DONE', forYou: false } }),
    ],
    mayRequest: true,
    seesPrices: true,
    asOf: AT,
  }
}

/** "Ask for a repair or alteration" over the page. */
const askCaseOf = (list: ListCases) => (draft: Partial<RepairDraft>, over: Partial<RepairAskModel> = {}, tried = false): ReturnsCaseBuilder => {
  const read = over.read === undefined ? returnableRead() : over.read
  const full: RepairDraft = { ...EMPTY_REPAIR_DRAFT, ...draft }
  return list.page(undefined, undefined, undefined, { state: 'ready', draft: full, problems: tried ? repairStartProblems(full, read) : {}, held: null, busy: false, problem: null, discard: false, sent: null, ...over, read })
}

const REPAIR: Partial<RepairDraft> = {
  repairKind: 'REPAIR',
  repairItem: 'line-1|52',
  repairSerial: 'SN-DEMO-000123',
  problem: 'Dopo una scivolata la cucitura della spalla sinistra si è aperta e la protezione si sposta.',
  workWanted: 'Ricucire la spalla e controllare la protezione.',
}
const ALTERATION: Partial<RepairDraft> = { repairKind: 'ALTERATION', repairItem: OTHER_GARMENT, repairSerial: 'SN-DEMO-000456', workWanted: 'Allungare le maniche di 2 cm.' }

export function repairListCases(list: ListCases): DesignCase<ReturnsCaseBuilder>[] {
  const askCase = askCaseOf(list)
  return [
    { id: 'w2b-342-repairs', label: 'B-W2b-342 · Your repairs (under the sheet)', model: list.page(() => ({ repairs: { state: 'ready', read: repairsRead() } })), note: 'The customer’s repair and alteration requests, newest first: number, where it stands, the next step (“Your move:” when it is theirs), the garment, the day it was asked; a row opens the repair (SCR-358).' },
    { id: 'w2b-342-repairs-loading', label: 'B-W2b-342 · Your repairs · loading', model: list.page(() => ({ repairs: { state: 'loading', read: null } })) },
    { id: 'w2b-342-repairs-failed', label: 'B-W2b-342 · Your repairs · not read', model: list.page(() => ({ repairs: { state: 'error', read: null } })), note: 'A failed read says so with Try again (never drawn as none).' },
    { id: 'repair-ask', label: 'Ask for a repair or alteration (the band’s ⋯): a repair', model: askCase(REPAIR), note: 'ONE small window: the garment from what we delivered (or another one by its serial), a repair or an alteration, what is wrong (needed for a repair), the work wanted; no payment data: an estimate comes first. At least two photos of the damage are added on the repair’s page once it is sent.' },
    { id: 'repair-ask-alteration', label: 'Ask for a repair › an alteration of another garment', model: askCase(ALTERATION), note: 'Another garment needs its serial; an alteration needs the work wanted.' },
    { id: 'repair-ask-problems', label: 'Ask for a repair › Send with problems', model: askCase({ repairItem: OTHER_GARMENT }, {}, true), note: 'Each at its field (the serial of another garment, what is wrong).' },
    { id: 'repair-ask-loading', label: 'Ask for a repair › reading what we delivered', model: askCase({}, { state: 'loading', read: null, held: 'held.reading' }), note: 'Send is held and says so.' },
    { id: 'repair-ask-error', label: 'Ask for a repair › what we delivered could not be read', model: askCase({}, { state: 'error', read: null, held: 'start.readFailed' }) },
    { id: 'repair-ask-sending', label: 'Ask for a repair › sending', model: askCase(REPAIR, { busy: true, held: 'held.busy' }) },
    { id: 'repair-ask-refused', label: 'Ask for a repair › refused (the garment is with us already)', model: askCase(REPAIR, { problem: 'refusal.open' }) },
    { id: 'repair-ask-discard', label: 'Ask for a repair › close with typed work', model: askCase(REPAIR, { discard: true }), note: '“Discard what you typed?” — Stay / Discard.' },
    { id: 'repair-ask-sent', label: 'Ask for a repair › sent', model: askCase(REPAIR, { sent: { number: 'REP-2026-0045', answerBy: '2026-11-14', href: `${PREFIX}/returns/repairs/x?tab=request` } }), note: 'The number (copy), when we answer, add photos of the damage, send the garment with a DDT, Open the repair.' },
  ]
}
