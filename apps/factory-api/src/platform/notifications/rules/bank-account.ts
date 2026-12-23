import { OWNER_TEMPLATE } from '@nexus/factory-domain/auth/roles/custom'
import { BUSINESS_TIME_ZONE } from '@nexus/factory-domain/core/time'
import type { MessageKey } from '@nexus/factory-domain/notifications/rules'
import { events as salesEvents } from '@nexus/factory-domain/sales/events'
import { activeAdmins, heldRolesOf } from '../../auth/roles/access'
import type { Draft, FanOutRule, RuleContext } from '../fan-out'

/**
 * THE FACTORY'S OWN BANK ACCOUNT was written, changed or taken away (company.bank_details_changed): every customer pays to it, so this is the
 * change a thief wants nobody to see. Every Owner of the company hears it at once, in the bell, by e-mail and on the phone, whatever they chose for
 * their notices (factory-domain preferences isAlwaysTold): who, when, the last four of the number before and after, and one way to the page.
 *
 *   who changed it    hears that the Owners were told. An Owner too: when somebody sits at their screen, this mail is how they learn of it
 *   no Owner is left  the administrators over every company hear it instead: never nobody
 *
 * Only the last four, never the whole number. An Owner of another company of the business hears nothing of this one.
 */

const RECORD = 'Company'
const payloadOf = salesEvents.find((event) => event.type === 'company.bank_details_changed')!.payload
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

/** The Owners of a company: people who are here now and hold the Owner's role over it. */
async function ownersOf(context: RuleContext, companyId: string): Promise<string[]> {
  const held = await heldRolesOf(context.tx, await context.people(), context.now)
  const owners = [...held].filter(([, roles]) => roles.some((role) => role.roleKey === OWNER_TEMPLATE && (role.scope.allCompanies || role.scope.companyIds.includes(companyId)))).map(([userId]) => userId)
  return owners.length > 0 ? owners : [...(await activeAdmins(context.tx, context.now))]
}

export const BANK_ACCOUNT_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'money.bankAccountChanged',
    events: ['company.bank_details_changed'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const changed = payloadOf.parse(raw) as Changed
      const company = await context.tx.company.findUnique({ where: { id: changed.companyId }, select: { id: true, legalName: true, tradeName: true, timezone: true } })
      if (!company) return []
      const byId = changed.byId ?? null
      const at = context.event?.occurredAt ? new Date(context.event.occurredAt) : context.now
      const { key, what } = bankWords(changed)
      const told = (userId: string, messageKey: MessageKey): Draft => ({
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
      return [...(byId ? [told(byId, 'notifications.bank.byYou')] : []), ...owners.filter((userId) => userId !== byId).map((userId) => told(userId, key))]
    },
  },
])
