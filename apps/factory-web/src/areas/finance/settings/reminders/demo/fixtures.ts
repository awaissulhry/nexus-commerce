import { COMPANY, type Role } from '../../../_demo/fixtures'
import type { ReminderRules } from '../api'
import { draftOf, withChange } from '../model'
import type { RemindersModel } from '../view/RemindersView'

/** Made-up reminder rules for the design cases: a new factory, a running one, a change under way, a wrong order. */
const step = (level: number, offsetDays: number, action: 'EMAIL' | 'CALL', it: string | null = null) => ({ level, offsetDays, action, template: action === 'CALL' ? null : level === 1 ? 'LATE_7' : 'LATE_30', ownText: it ? { it, en: null } : null })
const NEW: ReminderRules = { companyId: COMPANY, source: 'NONE', effective: null, company: null, switch: { on: false, blockers: [{ code: 'NO_LADDER' }, { code: 'INTEREST_UNDECIDED' }], mayChange: true }, interest: { statutory: { ratePct: null } }, mayManage: true }
const row = { id: COMPANY, companyId: COMPANY, version: 4, remindersEnabled: true, ladder: [step(1, 7, 'EMAIL', 'forse vi è sfuggita questa fattura:'), step(2, 21, 'EMAIL'), step(3, 45, 'CALL')], lateInterestMode: 'NONE' as const, lateInterestAgreedPct: null, recoveryChargeAmount: null, minimumAmount: 1000 }
export const RULES_NEW = NEW
export const RULES_ON: ReminderRules = { ...NEW, source: 'COMPANY', effective: row, company: row, switch: { on: true, blockers: [], mayChange: true } }

export function remindersCase(state: 'new' | 'on' | 'changed' | 'order' | 'words', role: Role): RemindersModel {
  const rules = state === 'on' || state === 'words' ? RULES_ON : RULES_NEW
  const mayManage = role === 'owner' || role === 'finance'
  const mine: ReminderRules = { ...rules, mayManage, switch: { ...rules.switch, mayChange: role === 'owner' } }
  const start = draftOf(mine)
  const draft = state === 'changed' ? withChange(start, 0, { offsetDays: 10 }) : state === 'order' ? withChange(start, 1, { offsetDays: 5 }) : start
  return { rules: mine, problem: null, draft, mayManage, busy: false, actionProblem: null, currency: 'EUR', customersHref: role === 'owner' ? '/w/SEED/finance/receivables' : null, ...(state === 'words' ? { wordsOpen: 0 } : {}) }
}
