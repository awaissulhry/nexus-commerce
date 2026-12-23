import { defineDesignScreen } from '../../../lib/design/design-screen'
import { MACHINE_TABS } from '../_tabs/MachineTabs'
import { linesOf, PAPERS, type PapersModel, type PapersRead } from './model'
import { PapersView } from './PapersView'

/** Machines & safety › Safety papers with made-up counts. */

const READ: PapersRead = {
  risk: { measuresOverdue: 0, measuresDueSoon: 1, reviewsDue: 0, rolesWithoutKitOrTraining: 0, signaturesMissing: 0, assessments: 1, withoutVersion: 0, today: '2026-12-22' },
  ppe: { peopleMissingKit: 2, receiptsNotSigned: 1, replacementsDue: 0, itemsBelowMinimum: null, complete: true, today: '2026-12-22' },
  health: { overdue: 0, dueIn30: 1, beforeTask: 0, returnVisits: 0, unfitEnding: 0 },
  training: { overdue: 0, dueSoon: 0 },
  chemicals: { active: 9, withoutSds: 0, toRequest: 0, cabinets: 2 },
  dates: { overdue: 0, dueSoon: 0, rolesWithoutPerson: 0, rlsPending: 0, failed: [], today: '2026-12-22' },
}
const papers = (over: Partial<PapersModel> = {}): PapersModel => ({ lines: linesOf(PAPERS, READ), prefix: '/w/SEED%20A', tabs: MACHINE_TABS, ...over })

export const designScreen = defineDesignScreen<PapersModel>({
  screen: 'SCR-209-papers',
  title: 'Machines & safety: safety papers',
  view: PapersView,
  cases: [
    { id: 'all', label: 'What is missing first', model: papers() },
    { id: 'doctor', label: 'The company doctor: only this tab', model: papers({ lines: linesOf(['health', 'risk'], READ), tabs: ['papers'] }) },
    { id: 'unread', label: 'One did not answer', model: papers({ lines: linesOf(PAPERS, { ...READ, risk: 'unread' }) }) },
    { id: 'reading', label: 'Reading', model: papers({ lines: null }) },
  ],
})
