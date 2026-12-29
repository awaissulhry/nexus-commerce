import { createElement } from 'react'
import type { ProblemAnswer } from '@nexus/factory-domain/quality/problems/rules'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import { STEP_UP_CLOSED } from '../_shared/hooks'
import { PROBLEM_TABS } from '../_tabs/ProblemTabs'
import type { Problem, ProblemDetail, ProblemList, Stopped, Told } from './api'
import { NEW_PROBLEM, NO_DRAFT, type ProblemsModel } from './model'
import { ProblemsView } from './view/ProblemsView'

/** Problems with made-up goods: each list, every place a problem can stand, and the window "New problem". */

const NOW = '2026-12-22T09:30:00.000Z'
const QUINN = { id: 'u-quinn', name: 'Quinn Quality' }
const MARIO = { id: 'u-mario', name: 'Mario Production' }

const problem = (id: string, over: Partial<Problem>): Problem => ({
  id,
  number: `SEED-NCR-${id}`,
  companyId: 'c',
  siteId: 's',
  stage: 'OPEN',
  tab: 'TO_DECIDE',
  title: 'The logo is on the wrong arm',
  description: null,
  critical: false,
  what: 'Seed suit · 48',
  styleId: null,
  quantity: '1.0000',
  uom: 'PCS',
  workOrder: { id: 'w1', number: 'SEED-WO-0001' },
  basket: { id: 'b1', code: 'SEED-BN-0405' },
  customer: 'Seed Moto Club',
  supplier: null,
  foundAt: 'IN_LINE',
  since: '2026-12-22T06:35:00.000Z',
  toldBy: 'Petra Printer',
  workerHidden: false,
  owner: QUINN,
  mine: true,
  photos: [],
  stopped: true,
  answered: null,
  closedAt: null,
  ...over,
})

const LOGO = problem('1', {})
const LEATHER = problem('2', { title: 'Red leather is darker than agreed', what: 'Seed leather · SEED-LOT-0031', quantity: '14.0000', basket: null, workOrder: null, customer: null, supplier: 'Seed Tannery', foundAt: 'INCOMING', since: '2026-12-21T10:00:00.000Z', toldBy: null, workerHidden: true, owner: null, mine: false, stopped: false })
const answered = (answer: ProblemAnswer, over: Partial<NonNullable<Problem['answered']>> = {}): Problem['answered'] => ({ answer, words: 'Take the logo off, put it on the left arm.', by: QUINN.name, mine: true, at: '2026-12-22T08:10:00.000Z', waitsForYes: false, done: true, ...over })
const BURNT = problem('3', { title: 'Burnt panel', critical: true, answered: answered('SCRAP', { words: 'Scrap it.', waitsForYes: true, done: false }) })
const MENDED = problem('4', { stage: 'DECIDED', tab: 'WORK', stopped: false, answered: answered('REPAIR') })
const CLOSED = problem('5', { stage: 'CLOSED', tab: 'DONE', stopped: false, answered: answered('REPAIR'), closedAt: '2026-12-22T09:00:00.000Z' })
const NONE = problem('6', { stage: 'CANCELLED', tab: 'DONE', stopped: false, title: 'A spot that was only dust', closedAt: '2026-12-21T09:00:00.000Z' })

const list = (problems: readonly Problem[]): ProblemList => ({ problems: [...problems], more: false, counts: { toDecide: 3, work: 1 }, may: { raise: true } })
const STEPS = [
  { id: 'o1', name: 'Cut', department: 'Cutting', proposed: false },
  { id: 'o2', name: 'Print the logo', department: 'Patch & print', proposed: false },
  { id: 'o3', name: 'Join the arms', department: 'Stitching', proposed: true },
]
const detail = (one: Problem, over: Partial<ProblemDetail> = {}): ProblemDetail => ({
  problem: one,
  answers: [
    { answer: 'REPAIR', may: true, held: one.workOrder ? null : 'NOT_IN_WORK', ask: [] },
    { answer: 'MAKE_AGAIN', may: false, held: one.workOrder ? null : 'NOT_IN_WORK', ask: [MARIO] },
    { answer: 'AS_IS', may: true, held: one.critical ? 'CRITICAL' : null, ask: [] },
    { answer: 'SCRAP', may: true, held: one.workOrder ? null : 'NOT_IN_WORK', ask: [] },
  ],
  steps: one.workOrder ? STEPS : [],
  yes: one.answered?.waitsForYes ? { may: false, who: [MARIO] } : null,
  mayCarry: false,
  mayTakeBack: one.answered?.waitsForYes === true,
  mayClose: one.tab === 'WORK',
  closes: true,
  closers: [QUINN],
  openAction: false,
  ...over,
})
const nobodys = (one: Problem) => detail(one, { answers: detail(one).answers.map((answer) => ({ ...answer, may: false, ask: [QUINN, MARIO] })), closes: false })

const hold = (id: string, over: Partial<Stopped['holds'][number]>): Stopped['holds'][number] => ({ id, version: 1, kind: 'PLAIN', siteId: 's', what: 'SEED-WO-0002', goods: null, workOrder: { id: 'w2', number: 'SEED-WO-0002' }, customer: 'Seed Moto Club', reasonCode: 'CAPACITY', reason: 'Capacity', words: null, since: '2026-12-22T07:00:00.000Z', owner: MARIO.name, problem: null, mayLetGo: true, ...over })
const STOPPED: Stopped = {
  holds: [
    hold('h1', { kind: 'QUALITY', what: 'SEED-BN-0405', goods: '1 basket', workOrder: null, customer: null, reason: 'Quality check', words: 'The logo is on the wrong arm', owner: QUINN.name, problem: { id: '1', number: 'SEED-NCR-1' } }),
    hold('h2', {}),
    hold('h3', { kind: 'QUALITY', what: 'SEED-LOT-0044', workOrder: null, customer: null, reason: 'Missing certificate', owner: QUINN.name }),
    hold('h4', { kind: 'QUALITY', what: 'SEED-LOT-0045', workOrder: null, customer: null, reason: 'Supplier check', owner: null, mayLetGo: false }),
    hold('h5', { kind: 'CUSTOMER', what: 'SEED-WO-0007', reason: 'The customer asked to wait', words: null }),
  ],
  more: false,
  sees: { quality: true, plain: true },
  at: NOW,
}
const TOLD: Told = {
  told: [
    { id: 't1', siteId: 's', kind: 'WRONG', words: 'The lamp over bench 4 is broken', voiceFileId: null, at: '2026-12-22T07:20:00.000Z', name: 'Stan Stitcher', away: null, mayPutAway: true },
    { id: 't2', siteId: 's', kind: 'IDEA', words: 'Put the glue nearer to the bench', voiceFileId: 'f1', at: '2026-12-21T14:00:00.000Z', name: null, away: null, mayPutAway: true },
    { id: 't3', siteId: 's', kind: 'THANKS', words: null, voiceFileId: null, at: '2026-12-21T09:00:00.000Z', name: null, away: { at: '2026-12-21T11:00:00.000Z', by: QUINN.name }, mayPutAway: true },
  ],
  more: false,
}

const model = (over: Partial<ProblemsModel> = {}): ProblemsModel => ({
  tab: 'decide',
  tabs: PROBLEM_TABS,
  prefix: '/w/SEED-A',
  now: NOW,
  list: list([LOGO, BURNT, LEATHER]),
  going: [MENDED],
  show: 'all',
  detail: null,
  photos: null,
  pickedId: null,
  draft: NO_DRAFT,
  stopped: null,
  told: null,
  awayToo: false,
  problem: null,
  busyId: null,
  raise: null,
  raiseBusy: false,
  raisePlants: [],
  raiseProblem: null,
  mayStop: true,
  mayRaise: true,
  stepUp: STEP_UP_CLOSED,
  ...over,
})
const opened = (one: ProblemDetail, over: Partial<ProblemsModel> = {}) => model({ detail: one, pickedId: one.problem.id, ...over })

const Still = ({ model: still }: { readonly model: ProblemsModel }) => createElement(ProblemsView, { model: still, onAction: () => undefined })

export const designScreen = defineDesignScreen<ProblemsModel>({
  screen: 'SCR-144-decide',
  title: 'Problems: one answer',
  view: Still,
  cases: [
    { id: 'answer', label: 'One answer picked', model: opened(detail(LOGO), { draft: { answer: 'REPAIR', stepId: null, words: 'Take the logo off, put it on the left arm.' } }) },
    { id: 'list', label: 'Nothing picked yet', model: model() },
    { id: 'material', label: 'Material of a supplier', model: opened(detail(LEATHER)) },
    { id: 'reader', label: 'Who may only read: whom to ask', model: opened(nobodys(LOGO)) },
    { id: 'waits', label: 'Waits for the yes of another person', model: opened(detail(BURNT)) },
    { id: 'yes', label: 'The second person', model: opened(detail(BURNT, { yes: { may: true, who: [] } })) },
    { id: 'carry', label: 'It has its yes: the work is not made yet', model: opened(detail(problem('7', { answered: answered('MAKE_AGAIN', { done: false }) }), { mayCarry: true })) },
    { id: 'close', label: 'The work is made: close it', model: opened(detail(MENDED)) },
    { id: 'task', label: 'Somebody still has a task', model: opened(detail(LOGO, { openAction: true })) },
    { id: 'done', label: 'Done', model: opened(detail(CLOSED), { tab: 'done', list: list([CLOSED, NONE]), going: null }) },
    { id: 'hold', label: 'On hold', model: model({ tab: 'hold', list: null, going: null, stopped: STOPPED }) },
    { id: 'floor', label: 'From the floor', model: model({ tab: 'floor', list: null, going: null, told: TOLD, awayToo: true }) },
    { id: 'empty', label: 'No problem waits', model: model({ list: { ...list([]), counts: { toDecide: 0, work: 0 } }, going: [] }) },
    { id: 'empty-hold', label: 'Nothing stands still', model: model({ tab: 'hold', list: null, going: null, stopped: { ...STOPPED, holds: [] } }) },
    { id: 'reading', label: 'Reading', model: model({ list: null, going: null }) },
    { id: 'failed', label: 'Could not be read', model: model({ list: null, going: null, problem: 'problem.read' }) },
    { id: 'new', label: 'New problem', model: model({ raise: { ...NEW_PROBLEM, title: 'A stain on the sleeve', code: 'SEED-BN-0405', stop: true } }) },
    { id: 'new-code', label: 'New problem: a wrong code', model: model({ raise: { ...NEW_PROBLEM, title: 'A stain on the sleeve', code: 'SEED-XX' }, raiseProblem: 'problem.code' }) },
  ],
})
