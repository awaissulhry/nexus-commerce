import { createElement } from 'react'
import { defineDesignScreen } from '../design/design-screen'
import { WithMessages } from '../../record-panels/i18n'
import { describedLine, kindsRecord, mtmLine } from '../../portal/customer/neworder/design-data'
import type { ModelStyle } from '../order-lines/model'
import { draftViewOf } from '../order-draft/model'
import { DRAFT_NS, DraftDoorProvider, type DraftDoor } from '../order-draft/words'
import { DraftLinesGrid } from './draft/DraftLinesGrid'
import { shownGridOf } from './draft/model'

/**
 * SCR-N22-deliver › THE lines grid for a reader the brand does not share addresses with (N22, session 6): a line with its own delivery
 * address reads a lock and "Hidden by your Admin" (portal) or "Hidden by the customer" (office) in Deliver to, never edited there; a line
 * as the order still reads "As the order". Made-up lines only.
 */
const HIDDEN = { hidden: true } as const

interface DeliverCase {
  readonly door: DraftDoor
}

function requestOf() {
  const record = kindsRecord({ seesPrices: false, custom: [{ ...describedLine({ seq: 2, description: 'Team gloves' }, false), shipTo: HIDDEN }, { ...mtmLine({ seq: 3 }, false), shipTo: null }] })
  const lines = record.request.lines.map((line) => ({ ...line, shipTo: HIDDEN }))
  return draftViewOf({ ...record, request: { ...record.request, lines } }).request
}

function DeliverHidden({ model }: { model: DeliverCase }) {
  const request = requestOf()
  const styles: ModelStyle[] = request.lines.map((line) => ({ id: line.style.id, code: line.style.code, name: line.style.name, ownLabel: true, productType: 'SUIT', sizes: line.offered }))
  const lines = { mode: 'draft' as const, columns: [], styles, prices: null, removed: [], writeHeld: null, door: model.door }
  return createElement(WithMessages, { namespaces: [DRAFT_NS, 'ds-words'] }, createElement(DraftDoorProvider, { door: model.door, children: createElement(DraftLinesGrid, { model: lines, grid: shownGridOf(request) }) }))
}

export const designScreen = defineDesignScreen<DeliverCase>({
  screen: 'SCR-N22-deliver',
  title: 'The lines grid — a delivery address hidden from a designer',
  view: DeliverHidden,
  cases: [
    { id: 'portal', label: 'The brand’s designer: Hidden by your Admin', model: { door: 'portal' } },
    { id: 'office', label: 'The factory’s designer: Hidden by the customer', model: { door: 'office' } },
  ],
})
