import { createElement } from 'react'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import { STEP_UP_CLOSED } from '../_shared/parts'
import { MACHINE_TABS } from '../_tabs/MachineTabs'
import type { Symptom } from '../_shared/api'
import type { Repair, Repairs } from './api'
import type { MachineChoice, RepairDialog, RepairsModel } from './view/model'
import { RepairsView } from './view/RepairsView'

/** Machines & safety with made-up machines: every state a repair can have, and each window. */

const kind = (labelEn: string, labelIt: string) => ({ code: labelEn.toUpperCase().replace(/ /g, '_'), labelIt, labelEn })
const machine = (assetNumber: string, en: string, it: string, status: NonNullable<Repair['machine']>['status'] = 'RUNNING') => ({ id: `m-${assetNumber}`, assetNumber, kind: kind(en, it), make: 'Seed Works', status })
const AT = '2026-12-22T09:30:00.000Z'

const repair = (id: string, over: Partial<Repair>): Repair => ({
  id,
  siteId: 'site-1',
  siteCode: 'SEED A1',
  machine: machine('SEED-OV-03', 'Overlock', 'Tagliacuci'),
  station: { code: 'ST-02', name: 'Bench 2' },
  line: { code: 'L1', name: 'Stitching' },
  workCentre: null,
  state: 'REPORTED',
  notSafe: false,
  standsSince: null,
  symptom: null,
  words: null,
  reportedAt: '2026-12-22T08:12:00.000Z',
  reportedBy: 'Stan Stitcher',
  workerHidden: false,
  otherReports: 0,
  photos: [],
  who: null,
  mine: false,
  since: null,
  waitsFor: null,
  done: null,
  job: null,
  requestId: `r-${id}`,
  callId: null,
  machinesThere: [],
  acts: ['GO', 'WORKS', 'WAIT'],
  ...over,
})

const LOCKED = repair('locked', { notSafe: true, machine: machine('SEED-OV-03', 'Overlock', 'Tagliacuci', 'DO_NOT_USE'), standsSince: '2026-12-22T08:12:00.000Z', symptom: kind('The thread breaks', 'Il filo si rompe'), words: 'And the needle guard is loose', photos: [{ fileId: 'f1' }] })
const GOING = repair('going', { state: 'GOING', machine: machine('SEED-PR-01', 'Press', 'Pressa', 'DOWN'), station: null, line: null, workCentre: { code: 'PR', name: 'Patch & print' }, symptom: kind('Does not get hot', 'Non si scalda'), reportedBy: 'Petra Printer', mine: true, since: '2026-12-22T08:55:00.000Z', acts: ['WORKS', 'WAIT', 'NOT_GOING'] })
const WAITS = repair('waits', { state: 'WAITS', machine: machine('SEED-CT-02', 'Cutter', 'Taglierina', 'DOWN'), station: null, line: null, workCentre: { code: 'CUT', name: 'Cutting' }, words: 'The blade is worn', reportedAt: '2026-12-21T14:00:00.000Z', reportedBy: null, workerHidden: true, waitsFor: { part: 'Blade 45 mm', asked: { status: 'CONVERTED', comesOn: '2026-12-24' } }, job: { id: 'job-2', number: 'MJ-2026-0014', version: 3, dueAt: null }, acts: ['PART_HERE', 'WORKS'] })
const CALLED = repair('called', { state: 'CALLED', machine: null, requestId: null, callId: 'call-1', words: null, reportedBy: 'Bench 4', station: { code: 'ST-04', name: 'Bench 4' }, reportedAt: '2026-12-22T09:21:00.000Z', machinesThere: [{ id: 'm-1', assetNumber: 'SEED-OV-05' }, { id: 'm-2', assetNumber: 'SEED-OV-06' }], acts: ['GO'] })
const WORKS = repair('works', { state: 'WORKS', machine: machine('SEED-OV-01', 'Overlock', 'Tagliacuci'), station: { code: 'ST-01', name: 'Bench 1' }, words: 'Oil on the cloth', reportedAt: '2026-12-21T10:00:00.000Z', who: 'Milo Maintenance', done: { at: '2026-12-21T10:40:00.000Z', words: 'New needle', minutes: 35, nothingFound: false }, job: { id: 'job-1', number: 'MJ-2026-0013', version: 5, dueAt: null }, acts: ['OPEN_AGAIN'] })
const HANDED = repair('handed', { ...WORKS, id: 'handed', machine: machine('SEED-FB-02', 'Folder', 'Piegatrice'), who: 'Tess Technician', done: { at: '2026-12-22T09:00:00.000Z', words: 'Nothing found, we watch it.', minutes: 12, nothingFound: true }, acts: ['CLOSE', 'OPEN_AGAIN'] })

const ROWS = [LOCKED, CALLED, GOING, WAITS, HANDED, WORKS]
const TILES: Repairs['tiles'] = { locked: 1, inWork: 2, nobodyGoes: 2, checksDue: 1, machinesWork: 14, machines: 17 }
const repairs = (rows: readonly Repair[], tiles: Partial<Repairs['tiles']> = {}, may: Repairs['may'] = { askToBuy: true, report: true }): Repairs => ({ asOf: AT, repairs: [...rows], more: false, tiles: { ...TILES, ...tiles }, may })

const model = (over: Partial<RepairsModel> = {}): RepairsModel => ({ all: repairs(ROWS), problem: null, prefix: '/w/SEED%20A', tabs: MACHINE_TABS, busyId: null, dialog: null, dialogBusy: false, dialogProblem: null, stepUp: STEP_UP_CLOSED, rules: true, ...over })

const choice = (assetNumber: string): MachineChoice => ({ id: `m-${assetNumber}`, assetNumber, companyId: 'c', siteId: 'site-1', station: { id: 's', code: 'ST-02', name: 'Bench 2' }, class: { id: 'class-1', code: 'OVERLOCK', labelIt: 'Tagliacuci', labelEn: 'Overlock', labelI18n: {}, icon: null } })
const FOUND = ['SEED-OV-01', 'SEED-OV-03', 'SEED-OV-05'].map(choice)
const symptom = (id: string, labelEn: string, labelIt: string, unsafe = false): Symptom => ({ id, code: id, classId: null, labelEn, labelIt, labelI18n: {}, icon: null, colour: null, unsafe, needsDetail: false, active: true })
const SYMPTOMS = [symptom('a', 'The thread breaks', 'Il filo si rompe'), symptom('b', 'It is loud', 'Fa rumore'), symptom('c', 'A guard is missing', 'Manca una protezione', true)]

const DIALOGS: readonly RepairDialog[] = [
  { kind: 'works', repair: GOING, found: 'REPAIRED', done: '', checked: '' },
  { kind: 'works', repair: LOCKED, found: 'REPAIRED', done: 'New needle guard', checked: '' },
  { kind: 'wait', repair: GOING, part: 'Heating wire' },
  { kind: 'which', repair: CALLED, query: 'OV', found: FOUND, machineId: 'm-SEED-OV-05' },
  { kind: 'report', query: 'OV', found: FOUND, machine: FOUND[1]!, symptoms: SYMPTOMS, symptomId: 'a', words: '', bad: 'STANDS', photo: null },
  { kind: 'report', query: '', found: FOUND, machine: null, symptoms: null, symptomId: null, words: '', bad: 'RUNS', photo: null },
]

const Still = ({ model: still }: { readonly model: RepairsModel }) => createElement(RepairsView, { model: still, onAction: () => undefined })

export const designScreen = defineDesignScreen<RepairsModel>({
  screen: 'SCR-148-repairs',
  title: 'Machines & safety: repairs',
  view: Still,
  cases: [
    { id: 'all', label: 'Every state a repair can have', model: model() },
    { id: 'leader', label: 'Who does not repair: no press, maintenance answers', model: model({ all: repairs(ROWS.map((row) => ({ ...row, mine: false, acts: [] })), {}, { askToBuy: true, report: true }), tabs: ['repairs', 'checks', 'machines', 'accidents'], rules: false }) },
    { id: 'empty', label: 'Nothing is broken', model: model({ all: repairs([], { locked: 0, inWork: 0, nobodyGoes: 0, checksDue: 0, machinesWork: 17 }) }) },
    { id: 'reading', label: 'Reading', model: model({ all: null }) },
    { id: 'failed', label: 'Could not be read', model: model({ all: null, problem: 'problem.read' }) },
    ...DIALOGS.map((dialog, index) => ({ id: `window-${index + 1}`, label: `Window: ${dialog.kind}`, model: model({ dialog }) })),
  ],
})
