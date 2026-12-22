import type { Role } from '../../../_demo/fixtures'
import { COMPANY } from '../../../_demo/fixtures'
import type { MoneyTopics } from '../api'

/** Made-up states of the money topics for the design cases: a factory where all is set, and a new one. */
export const TOPICS_SET: MoneyTopics = {
  companyId: COMPANY,
  currency: 'EUR',
  inItaly: true,
  topics: {
    bank: { set: true, bankName: 'Banca Finta' },
    terms: { active: 3 },
    reminders: { on: true, steps: 3, ready: true, maySwitch: true, mayManage: true },
    deposits: { defaultPct: '30' },
    differences: { amount: 100 },
    tax: { codes: 0, reasons: 0, toConfirm: 0 },
    taxOffice: { linked: true, practice: true },
    currencies: { base: 'EUR', others: ['GBP', 'USD'] },
    suppliers: { twoPeopleAbove: 100_000, currency: 'EUR' },
  },
}
export const TOPICS_NEW: MoneyTopics = {
  ...TOPICS_SET,
  topics: { ...TOPICS_SET.topics, bank: { set: false, bankName: null }, terms: { active: 0 }, reminders: { on: false, steps: 0, ready: false, maySwitch: true, mayManage: true }, deposits: { defaultPct: null }, differences: { amount: null }, taxOffice: { linked: false, practice: false }, currencies: { base: 'EUR', others: [] } },
}

/** The topics as a role reads them: what it may not see is not there. */
export function topicsFor(role: Role): MoneyTopics {
  if (role === 'owner') return TOPICS_SET
  const { topics } = TOPICS_SET
  if (role === 'finance') return { ...TOPICS_SET, topics: { ...topics, reminders: { ...topics.reminders!, maySwitch: false } } }
  return { ...TOPICS_SET, topics: { ...topics, bank: null, suppliers: null, currencies: null, differences: {}, reminders: { ...topics.reminders!, maySwitch: false, mayManage: false } } }
}
