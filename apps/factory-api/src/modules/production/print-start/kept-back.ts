import { can } from '@nexus/factory-domain/core/permissions'
import { sheetKeptBackWords, type ExtraProblem } from '@nexus/factory-domain/production/print-start/checks'
import { PRODUCTION_PRINT_START } from '@nexus/factory-domain/production/print-start/permissions'
import { SALES_MEASUREMENTS_VIEW } from '@nexus/factory-domain/sales/measure-link/permissions'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { officePeopleWho } from '../../../platform/auth/who-may'
import { NAMES_MAX } from '../../sales/order-price/read'
import type { Reader } from '../scans/store'
import { measurementFilesOf, type PrintLine, type PrintOrder } from './store'

/**
 * The sheets of measures that do not print with this press, because who presses may not read measures: one for each line, with who may print it, by
 * name. Never the file, never whose it is. The window of Print and start says it; a press with no window asks it (`asked`): the tick gives no right.
 */
export async function sheetsKeptBack(db: Reader, context: OfficeContext, order: Pick<PrintOrder, 'companyId' | 'partyId'>, lines: readonly PrintLine[], asked = false): Promise<ExtraProblem[]> {
  const scope = { companyId: order.companyId, partyId: order.partyId }
  if (lines.length === 0 || can(actorOf(context), SALES_MEASUREMENTS_VIEW, scope)) return []
  const sheets = await measurementFilesOf(db as Parameters<typeof measurementFilesOf>[0], lines)
  if (sheets.size === 0) return []
  const who = await officePeopleWho(db, context.tenantId, (actor) => can(actor, SALES_MEASUREMENTS_VIEW, scope) && can(actor, PRODUCTION_PRINT_START, scope), serverClock.now())
  const names = who.slice(0, NAMES_MAX).map((person) => person.name)
  return lines
    .filter((line) => sheets.has(line.id))
    .map((line) => {
      const said = sheetKeptBackWords(line.seq, names)
      return { code: 'SHEET_KEPT_BACK' as const, ...(asked ? { override: 'SHEET_KEPT_BACK' as const } : {}), workOrderNumber: null, words: said.en, said, params: { line: line.seq } }
    })
}
