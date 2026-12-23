import { OWNER_TEMPLATE } from '@nexus/factory-domain/auth/roles/custom'
import { BUSINESS_TIME_ZONE } from '@nexus/factory-domain/core/time'
import type { MessageKey } from '@nexus/factory-domain/notifications/rules'
import { events as bankEvents } from '@nexus/factory-domain/payments-bank/events'
import { events as salesEvents } from '@nexus/factory-domain/sales/events'
import { events as templateEvents } from '@nexus/factory-domain/templates/events'
import { activeAdmins, liveAssignment } from '../../auth/roles/access'
import type { Draft, FanOutRule, RuleContext } from '../fan-out'

/**
 * THE FACTORY'S OWN BANK ACCOUNT was written, changed or taken away (company.bank_details_changed): every customer pays to it, so this is the
 * change a thief wants nobody to see. Every Owner of the company hears it at once, in the bell, by e-mail and on the phone, whatever they chose for
 * their notices (factory-domain preferences isAlwaysTold): who, when, the last four of the number before and after, and one way to the page.
 *
 * The same for its two side doors: one more account of the company's own (a statement file named it), and papers that name another account.
 *
 *   who changed it    hears what to do when it was not them, and that the Owners were told. An Owner too: when somebody sits at their screen, this mail is how they learn of it
 *   no Owner is left  the administrators over every company hear it instead: never nobody
 *
 * Only the last four, never the whole number. An Owner of another company of the business hears nothing of this one.
 */

const RECORD = 'Company'
const payloadOf = salesEvents.find((event) => event.type === 'company.bank_details_changed')!.payload
const addedOf = bankEvents.find((event) => event.type === 'bank_account.added')!.payload
const namedOf = templateEvents.find((event) => event.type === 'document_look.account_named')!.payload
interface Changed {
  readonly companyId: string
  readonly fields: readonly string[]
  readonly endsBefore?: string | null
  readonly endsAfter?: string | null
  readonly byId?: string | null
}

const dayAndHour = (at: Date, timeZone: string): string => new Intl.DateTimeFormat('en-GB', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(at)

/** The sentence and its numbers, from what changed (pure). */
export function bankWords(changed: Pick<Changed, 'fields' | 'endsBefore' | 'endsAfter'>): { readonly key: MessageKey; readonly what: string } {
  const [before, after] = [changed.endsBefore ? `…${changed.endsBefore}` : null, changed.endsAfter ? `…${changed.endsAfter}` : null]
  if (after && !before) return { key: 'notifications.bank.set', what: after }
  if (before && !after) return { key: 'notifications.bank.removed', what: before }
  // By the field, not by the four digits: another account can end like this one.
  const number = changed.fields.includes('iban') || changed.fields.includes('accountNumber')
  return number ? { key: 'notifications.bank.changed', what: `${before ?? '—'} → ${after ?? '—'}` } : { key: 'notifications.bank.details', what: after ?? '—' }
}

interface Company {
  readonly id: string
  readonly legalName: string
  readonly tradeName: string | null
  readonly timezone: string
}

/** The Owners of a company: people who are here now and hold the Owner's role over it, read from the roles given (never from a first page of all logins). */
async function ownersOf(context: RuleContext, companyId: string): Promise<string[]> {
  const rows = await context.tx.roleAssignment.findMany({
    where: {
      AND: [liveAssignment(context.now), { OR: [{ allCompanies: true }, { companyIds: { has: companyId } }] }],
      role: { audience: 'OFFICE', system: true, key: OWNER_TEMPLATE },
      user: { status: 'ACTIVE' },
    },
    select: { userId: true },
    orderBy: { id: 'asc' },
  })
  return [...new Set(rows.map((row) => row.userId))]
}

/** Every Owner hears `key`; who did it hears `byYou` (whom to call only when there is another Owner). */
async function toldOf(context: RuleContext, companyId: string, byId: string | null, words: { readonly key: MessageKey; readonly what: string; readonly byYou: 'byYou' | 'addedByYou' | 'onPapersByYou'; readonly whatByYou?: string }): Promise<Draft[]> {
  const company: Company | null = await context.tx.company.findUnique({ where: { id: companyId }, select: { id: true, legalName: true, tradeName: true, timezone: true } })
  if (!company) return []
  const at = context.event?.occurredAt ? new Date(context.event.occurredAt) : context.now
  const told = (userId: string, messageKey: MessageKey, what: string): Draft => ({
    userId,
    category: 'ALERT',
    record: { type: RECORD, id: company.id, label: company.tradeName?.trim() || company.legalName },
    companyId: company.id,
    anchor: `bank:${company.id}`,
    messageKey,
    params: { actorId: byId, what, time: dayAndHour(at, company.timezone || BUSINESS_TIME_ZONE) },
    actorId: null, // told to everybody named here, who did it too
  })
  const owners = await ownersOf(context, company.id)
  const others = owners.filter((userId) => userId !== byId)
  const hear = owners.length > 0 ? others : [...(await activeAdmins(context.tx, context.now))].filter((userId) => userId !== byId)
  const mine: MessageKey = `notifications.bank.${words.byYou}${others.length > 0 ? '' : 'Alone'}`
  return [...(byId ? [told(byId, mine, words.whatByYou ?? words.what)] : []), ...hear.map((userId) => told(userId, words.key, words.what))]
}

export const BANK_ACCOUNT_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'money.bankAccountChanged',
    events: ['company.bank_details_changed'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const changed = payloadOf.parse(raw) as Changed
      const { key, what } = bankWords(changed)
      const ends = (value: string | null | undefined): string => (value ? `…${value}` : '—')
      // One sentence for who did it: a first account and one taken away read from the two numbers.
      const whatByYou = key === 'notifications.bank.details' ? what : `${ends(changed.endsBefore)} → ${ends(changed.endsAfter)}`
      return toldOf(context, changed.companyId, changed.byId ?? null, { key, what, byYou: 'byYou', whatByYou })
    },
  },
  {
    name: 'money.bankAccountAdded',
    events: ['bank_account.added'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const added = addedOf.parse(raw) as { readonly companyId: string; readonly ends: string; readonly byId: string | null }
      return toldOf(context, added.companyId, added.byId, { key: 'notifications.bank.added', what: `…${added.ends}`, byYou: 'addedByYou' })
    },
  },
  {
    name: 'money.papersNameAccount',
    events: ['document_look.account_named'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const named = namedOf.parse(raw) as { readonly companyId: string; readonly ends: readonly string[]; readonly byId: string | null }
      return toldOf(context, named.companyId, named.byId, { key: 'notifications.bank.onPapers', what: named.ends.map((ends) => `…${ends}`).join(', '), byYou: 'onPapersByYou' })
    },
  },
])
