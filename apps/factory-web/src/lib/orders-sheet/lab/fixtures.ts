import { createElement } from 'react'
import { defineDesignScreen } from '../../design/design-screen'
import { WithMessages } from '../../../record-panels/i18n'
import { line, order, SHEET_ORDERS } from '../fixtures'
import type { OrdersSheetOrder, OrdersSheetProps, SheetChip, SheetKind } from '../model'
import { SHEET_NS } from '../rows'
import { BulkBand } from '../view/BulkBand'
import { OrdersSheet } from '../view/OrdersSheet'

/**
 * The orders sheet with the longest words it can have, in one page, so a text that leaves its place is seen before a person sees it: chips with
 * whole sentences, more chips than the row shows, a long subject and customer, an order late and on hold, the band of the ticked rows. Made up.
 */
interface SheetLab {
  readonly kind: SheetKind
  readonly orders: readonly OrdersSheetOrder[]
}

const chip = (words: string, over: Partial<SheetChip> = {}): SheetChip => ({ tone: 'info', icon: 'mail', words, door: { kind: 'page', target: 'open:x' }, ...over })
const LONG_CHIPS = [
  chip('Grafica: la domanda era per l’immagine precedente', { tone: 'warning', icon: 'image' }),
  chip('Rifacimento di SO-2026-0034', { tone: 'neutral', icon: 'undo-2' }),
  chip('File cambiato dopo la stampa', { tone: 'warning', icon: 'alert-triangle' }),
  chip('Aspetta l’etichetta', { tone: 'warning', icon: 'hourglass' }),
  chip('12 da rispondere', { tone: 'warning', icon: 'alert-triangle' }),
]
const LONG = { subject: 'Tute da gara per la squadra internazionale, stagione 2027', snippet: 'Buongiorno, vi mando le misure dei sei piloti e i nostri colori', customer: { id: 'P9', code: 'C-OFFICINA-INTERNAZIONALE', name: 'Officina Corse Motociclistiche Internazionali' } }

/** A front and a back, as small as a picture can be. */
const PLAIN = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="28"><rect width="20" height="28" fill="gray"/></svg>')}`
const PAIR = { front: PLAIN, back: PLAIN }

const LONG_ORDERS: readonly OrdersSheetOrder[] = [
  order('ORDER:l1', { ...LONG, chips: LONG_CHIPS, lines: [line('ORDER:l1', 1, { product: null, kind: 'DESCRIBED', text: 'Una giacca impermeabile lunga per il meccanico' })] }),
  order('ORDER:l2', { ...LONG, number: 'SO-2026-0102', life: 'IN_PRODUCTION', daysLate: 112, where: { stage: 'SEWING', health: 'LATE', held: true }, chips: LONG_CHIPS.slice(1, 4) }),
  order('ORDER:l3', { ...LONG, number: 'SO-2026-0103', life: 'READY_TO_SHIP', chips: LONG_CHIPS.slice(3) }),
  // An order the office is still writing, new to the reader: the dot, the whole number and both its buttons.
  order('ORDER:l4', { ...LONG, number: 'SO-2026-0020', life: 'DRAFT', unread: true, pair: PAIR, promised: null, where: null, may: { open: true, confirm: true, deleteDraft: true, editLines: 'DRAFT' } }),
  // Confirmed, and the office may still add a piece: "+" alone, beside the same picture and dot.
  order('ORDER:l5', { ...LONG, number: 'SO-2026-0021', life: 'CONFIRMED', unread: true, pair: PAIR, may: { open: true, confirm: false, deleteDraft: false, editLines: 'AMEND' } }),
  // The customer's own draft has no number yet: its word, and both buttons.
  order('REQUEST:l6', { ...LONG, record: { kind: 'REQUEST', id: 'l6', version: 1 }, number: null, life: 'DRAFT', unread: true, pair: PAIR, promised: null, where: null, may: { open: true, confirm: true, deleteDraft: true, editLines: 'DRAFT' } }),
  ...SHEET_ORDERS,
]

const act = (id: string, words: string, icon: string, primary = false) => ({ id, words, icon, primary, run: () => undefined })
const BULK: OrdersSheetProps['bulk'] = [act('confirm', 'Conferma', 'check', true), act('designer', 'Affida la grafica al designer', 'image'), act('restrict', 'Riserva in reparto', 'lock'), act('read', 'Segna come letti', 'mail-open'), act('unread', 'Segna come non letti', 'mail'), act('step', 'Sposta 12 a un passo', 'arrow-right'), act('export', 'Esporta', 'download')]

function SheetCase({ model }: { model: SheetLab }) {
  return createElement(
    WithMessages,
    { namespaces: [SHEET_NS, 'order-life', 'lists', 'department', 'record-picture'] },
    createElement(BulkBand, { selected: model.orders.map((entry) => entry.key), bulk: BULK, onClear: () => undefined }),
    createElement(OrdersSheet, {
      kind: model.kind,
      orders: model.orders,
      columns: ['what', 'customer', 'wanted', 'promised', 'where', 'news', 'material', 'sizes', 'pieces', 'details', 'act'],
      filters: { items: [{ id: 'all', words: 'Tutti', count: model.orders.length }], active: 'all', onPick: () => undefined },
      onCommit: async () => ({ kind: 'SAVED' as const }),
      onOpen: () => undefined,
      bulk: BULK,
      loading: false,
      error: null,
    }),
  )
}

export const designScreen = defineDesignScreen<SheetLab>({
  screen: 'SCR-185-sheet-words',
  title: 'The orders sheet — its longest words',
  view: SheetCase,
  cases: [
    { id: 'office', label: 'The office’s sheet: every chip whole, before the pinned buttons', model: { kind: 'office', orders: LONG_ORDERS } },
    { id: 'office-plus', label: 'No order with its number and two buttons: the order’s column is thinner', model: { kind: 'office', orders: LONG_ORDERS.filter((entry) => entry.key !== 'ORDER:l4') } },
    { id: 'portal', label: 'The customer’s sheet', model: { kind: 'portal', orders: LONG_ORDERS } },
  ],
})
