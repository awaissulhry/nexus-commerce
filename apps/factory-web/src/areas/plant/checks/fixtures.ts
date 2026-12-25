import { createElement } from 'react'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import { WithMessages } from '../../../record-panels/i18n'
import { MACHINE_TABS } from '../_tabs/MachineTabs'
import type { CheckPlan } from '../preventive/api'
import { ChecksView } from './ChecksView'
import type { ChecksModel } from './model'

/** Machines & safety › Checks due with made-up machines. */

const plan = (id: string, asset: string, en: string, it: string, nextDueOn: string, state: 'OVERDUE' | 'DUE_SOON' | 'PLANNED'): CheckPlan =>
  ({ id, machine: { id: `m-${asset}`, assetNumber: asset, locked: false }, checkType: { id: `t-${id}`, code: 'YEARLY', labelIt: it, labelEn: en, legalBasis: 'D.Lgs. 81/2008 art. 71', outsideBody: state === 'PLANNED', keptYears: 3, active: true }, nextDueOn, due: { state, days: 2 }, outsideBody: state === 'PLANNED' ? { id: 'p', name: 'Seed Lift Office' } : null, owner: state === 'PLANNED' ? null : { id: 'u', name: 'Milo Maintenance' }, lastDone: { resultId: 'x', performedOn: '2025-12-20', outcome: 'PASSED' }, status: 'ACTIVE' }) as unknown as CheckPlan
const PLANS = [plan('1', 'SEED-PR-01', 'Yearly check', 'Verifica annuale', '2026-12-18', 'OVERDUE'), plan('2', 'SEED-CT-02', 'Two-hand control', 'Comando a due mani', '2026-12-28', 'DUE_SOON'), plan('3', 'SEED-LIFT', 'Check of the lift', 'Verifica del montacarichi', '2027-06-15', 'PLANNED')]
const checks = (over: Partial<ChecksModel> = {}): ChecksModel => ({ plans: PLANS, today: '2026-12-22', problem: null, prefix: '/w/SEED%20A', tabs: MACHINE_TABS, mayRecord: true, mayLock: true, dialog: null, busy: false, dialogProblem: null, ...over })
const doneOf = (outcome: 'PASSED' | 'FAILED'): NonNullable<ChecksModel['dialog']> => ({ plan: PLANS[0]!, performedOn: '2026-12-22', outcome, performedBy: 'Milo Maintenance', remarks: '', paper: null })
const Checks = ({ model: still }: { readonly model: ChecksModel }) => createElement(WithMessages, { namespaces: ['plant-repairs', 'ds-words'], children: createElement(ChecksView, { model: still, onAction: () => undefined }) })

export const designScreen = defineDesignScreen<ChecksModel>({
  screen: 'SCR-266-due',
  title: 'Machines & safety: checks due',
  view: Checks,
  cases: [
    { id: 'all', label: 'Late, soon and later', model: checks() },
    { id: 'reader', label: 'Who does not write the checks down', model: checks({ mayRecord: false }) },
    { id: 'none', label: 'No check is planned', model: checks({ plans: [] }) },
    { id: 'reading', label: 'Reading', model: checks({ plans: null }) },
    { id: 'window-1', label: 'Window: done, good', model: checks({ dialog: doneOf('PASSED') }) },
    { id: 'window-2', label: 'Window: done, not good', model: checks({ dialog: doneOf('FAILED') }) },
  ],
})
