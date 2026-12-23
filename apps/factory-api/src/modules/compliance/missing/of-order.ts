import { CERTIFICATES_VIEW } from '@nexus/factory-domain/compliance/certificates/permissions'
import type { MissingPaper } from '@nexus/factory-domain/compliance/missing/rules'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { CommandCaller } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { officeOf } from '../declarations/common'
import { missingPapers } from './missing'

/**
 * The papers an order still waits for, as a FACT of that order: which paper of which product, what it stops, how urgent it is and who
 * solves it ("Declaration of conformity · now · Quinn"). For the order's own reads (before "Confirm", on the order, before "Print"), so its
 * reader needs no right to the papers and gets none: no paper, no link, no number, no language, no draft, no button. A product is only its
 * id here; the order knows its own products.
 *
 * NOT a route, and it asks no right: the read that calls it has shown its reader this order already (its own wall), or got the products from
 * an order the person is writing. Never pass it an id a person sent without that.
 */
export interface OrderPaper {
  readonly styleId: string
  readonly paper: MissingPaper
  /** NOW: it stops something today. SOON: within the days before it is needed. LATER: known, not pressing. */
  readonly urgency: 'NOW' | 'SOON' | 'LATER'
  /** What waits for it: the start of the work, the shipping. */
  readonly stops: readonly string[]
  /** The first day the order's goods need it. */
  readonly day: BusinessDate | null
  /** Office people whose role adds it; empty: nobody has that role. */
  readonly who: readonly string[]
}

export async function papersOfOrder(caller: CommandCaller, order: { readonly salesOrderId: string } | { readonly styleIds: readonly string[]; readonly neededBy?: BusinessDate | undefined }): Promise<readonly OrderPaper[]> {
  if ('styleIds' in order && order.styleIds.length === 0) return []
  const { products } = await missingPapers(asPaperReader(caller), order)
  return products.flatMap((product) => product.papers.map((paper) => ({ styleId: product.style.id, paper: paper.paper, urgency: paper.urgency, stops: paper.stops, day: product.day, who: paper.who.map((person) => person.name) })))
}

/** The same person for this one question only, reading what a paper's reader reads; the answer above says what of it goes on. */
function asPaperReader(caller: CommandCaller): CommandCaller {
  const context = officeOf(caller)
  const view = Object.create(caller) as CommandCaller & { factoryContext: OfficeContext }
  view.factoryContext = { ...context, grants: [{ permissions: [CERTIFICATES_VIEW], companies: 'all', sites: 'all', parties: 'all' }] }
  return view
}
