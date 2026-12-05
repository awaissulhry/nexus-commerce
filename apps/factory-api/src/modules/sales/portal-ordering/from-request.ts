import { markMoney } from '@nexus/factory-domain/money/marked'
import type { DraftLineOf } from '@nexus/factory-domain/sales/inquiries/draft-lines'
import type { CustomLineInput } from '@nexus/factory-domain/sales/portal-ordering/rules'
import type { CommandTools } from '../../../core/command'
import { customLineData, insertCustomLine } from './people'
import { insertLine, startDraftInCommand, type DraftStart } from './requests'

/**
 * owr-s2-ov1c (BLOCKS A3; the order start's rule, od-: an order starts "with almost nothing"): the office's DRAFT order started from a
 * request (Inquiry), inside the caller's ONE command ("Make order", modules/sales/inquiries/order.ts) — the draft itself
 * (startDraftInCommand: its `inquiryId`, the office's column, named at its start only), then its lines in the request's order:
 *
 *   CATALOGUE   as the office adds one (insertLine): the customer's list price today stamped as the price shown (the office always
 *               stamps, writer.ts W4); the audit row `portalOrdering.addLines` (the order log's "Lines added")
 *   DESCRIBED   as the office's "+" writes one (insertCustomLine): the customer's words, colour in words, a style of its catalogue or
 *               none; the audit row `portalOrdering.addCustomLine`
 *
 * The lines were shaped by the domain within the draft's limits (factory-domain sales/inquiries/draft-lines.ts); every check of the
 * customer's catalogue was made by the caller, which read it. Two lines of one style and colour stay two lines (as a copied line: the
 * request asked them apart). Its id and how many lines of each kind it took.
 */
export async function startDraftFromRequestInCommand(tools: CommandTools, start: DraftStart & { readonly inquiryId: string }, lines: readonly DraftLineOf[], prices: ReadonlyMap<string, string | null>): Promise<{ readonly id: string; readonly catalogue: number; readonly described: number }> {
  const id = await startDraftInCommand(tools, start)
  const row = { id, partyId: start.partyId }
  let seq = 0
  let catalogue = 0
  let described = 0
  for (const line of lines) {
    seq += 1
    if (line.kind === 'CATALOGUE') {
      const price = prices.get(`${line.styleId}|${line.colourwayId}`) ?? null
      const added = await insertLine(tools.tx, row, { styleId: line.styleId, colourwayId: line.colourwayId, sizes: line.sizes, note: line.note, sourceOrderLineId: null }, seq, price, start.userId, tools.now)
      tools.audit({ action: 'portalOrdering.addLines', recordType: 'PortalOrderRequest', recordId: id, companyId: start.companyId, after: { added: [added], lines: [{ styleId: line.styleId, colourwayId: line.colourwayId, sizes: line.sizes, unitPriceShown: markMoney('price', price), brandUnitPrice: markMoney('price', null) }] } })
      catalogue += 1
    } else {
      const input: CustomLineInput = { kind: 'DESCRIBED', description: line.description, colourText: line.colourText, styleId: line.styleId, colourwayId: line.colourwayId, quantity: line.quantity, sizes: line.sizes, note: line.note, ...(line.sizing === null ? {} : { sizing: line.sizing }) }
      const added = await insertCustomLine(tools.tx, row, input, seq, start.userId, tools.now)
      tools.audit({ action: 'portalOrdering.addCustomLine', recordType: 'PortalOrderRequest', recordId: id, companyId: start.companyId, after: { added, seq, kind: 'DESCRIBED', ...customLineData(input), sizes: line.sizes, choices: null, brandUnitPrice: markMoney('price', null) } })
      described += 1
    }
  }
  return { id, catalogue, described }
}
