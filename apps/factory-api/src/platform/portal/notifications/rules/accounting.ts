import { events } from '@nexus/factory-domain/accounting/events'
import { monthLabel, monthOfDay } from '@nexus/factory-domain/accounting/periods'
import { accountantFirms, opensTheRoom } from '../../../../modules/accounting/guest/readers'
import type { PartnerDraft, PartnerRule } from './types'

/**
 * A month was handed over: its numbered export was made (`accounting_export.exported`; a draft or a cancelled one hands nothing over and has no such
 * event). The company's accountant is told once, with the month:
 *
 *   the month's first export   portal.accounting.ready    "October 2026 is ready: the accounting files of <company>"
 *   a later one                portal.accounting.changed  "Something changed in October 2026: the new files … are in EXP-…"
 *   … of new packages only     portal.accounting.more     "There are more files for October 2026": nothing they hold has changed
 *
 * Each firm's guest people who open the accountant's room of this company, and nobody else. Never an amount, never who exported it. The notice opens
 * the room on that month.
 */

const exported = events.find((event) => event.type === 'accounting_export.exported')!

export const ACCOUNTING_RULES: readonly PartnerRule[] = Object.freeze([
  {
    name: 'portalNews.monthHandedOver',
    events: ['accounting_export.exported'],
    async drafts(context, raw) {
      const { exportId } = exported.payload.parse(raw) as { exportId: string }
      const batch = await context.tx.accountingExport.findUnique({ where: { id: exportId }, select: { companyId: true, number: true, status: true, periodStart: true, supersedesId: true, packages: true, createdAt: true } })
      if (batch?.status !== 'EXPORTED' || !batch.number) return []
      const { companyId, number } = batch
      const month = monthOfDay(batch.periodStart.toISOString().slice(0, 10))
      const labels = { it: monthLabel(month, 'it'), en: monthLabel(month, 'en') }
      // What the accountant held of the month before this one: a later export that carries none of it only adds files.
      const earlier = batch.supersedesId ? await context.tx.accountingExport.findMany({ where: { companyId, status: 'EXPORTED', periodStart: batch.periodStart, id: { not: exportId }, createdAt: { lt: batch.createdAt } }, select: { packages: true } }) : []
      const held = new Set(earlier.flatMap((row) => row.packages))
      const messageKey = !batch.supersedesId ? 'portal.accounting.ready' : batch.packages.some((name) => held.has(name)) ? 'portal.accounting.changed' : 'portal.accounting.more'
      return (await accountantFirms(context.tx, companyId)).map((partyId): PartnerDraft => ({
        partyId,
        companyId,
        record: { type: 'AccountingExport', id: exportId, label: labels.en },
        labels,
        messageKey,
        params: batch.supersedesId ? { number } : {},
        anchor: null,
        forReader: (reader) => opensTheRoom(reader, companyId),
      }))
    },
  },
])
