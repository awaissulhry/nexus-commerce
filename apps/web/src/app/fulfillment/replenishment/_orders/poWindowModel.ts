/** Purchase orders — the head of an order's window in words: what is so now and why, and the six steps. Pure. */
import type { MilestoneStep } from '@/design-system/components/MilestoneTracker'
import { dayIsOver, linesOf } from '../_buying/orderModel'
import { noPriceWords, unreadWords } from '../_buying/sizeModel'
import { amount, daysFromToday, isoDay, longDay, plural, shortDay, signed, type Tone } from '../_buying/buyingWords'
import type { Board, OrderCosts, OrderWindow, SizeRow } from '../_buying/types'

const person = (w: OrderWindow) => w.supplierCard?.contact ?? w.supplier?.name ?? 'the supplier'
const near = (at: string | null | undefined, now: Date) => { if (!at) return null; const d = daysFromToday(at, now); return d === 0 ? 'today' : d === -1 ? 'yesterday' : shortDay(at, now) }

/** " 12 days ago": from the mail, or from the day it was sent by hand. */
const since = (w: OrderWindow, now: Date) => { const days = w.mail.days ?? (w.sentAt ? -daysFromToday(w.sentAt, now) : null); return days ? ` ${plural(days, 'day')} ago` : days === 0 ? ' today' : '' }

export function heroOf(w: OrderWindow, now = new Date()): { tone: Tone; title: string; why: string } {
  const goes = !w.mailOn && w.details.emailTo ? 'is not mailed: sending is switched off. You get a link to copy' : w.details.emailTo ? `goes to ${w.details.emailTo}` : w.details.emailTo === '' ? 'is not mailed: the e-mail field is empty. You get a link to copy' : 'goes nowhere yet: there is no e-mail address'
  const minimum = w.details.minOrderCents
  if (w.deleted) return { tone: 'neutral', title: 'In the trash', why: 'Restore it to work on it again.' }
  switch (w.next) {
    case 'pick_supplier': return { tone: 'warning', title: 'Who makes this?', why: 'Pick a supplier. The lines take their prices.' }
    case 'add_price': return { tone: 'warning', title: 'A price is missing', why: `${noPriceWords(w.rows) ?? 'A line has no price'}. The order stays here until every line has one.` }
    case 'restore': return { tone: 'neutral', title: 'In the trash', why: 'Restore it to work on it again.' }
    case 'send': {
      // Before the yes too: nobody can say yes to a day that is over.
      if (dayIsOver(w.details.date, now)) return { tone: 'warning', title: 'The day is over', why: `${dayIsOver(w.details.date, now)}. Then send it.` }
      if (w.state === 'waits_for_yes') {
        const why = w.yes.reason === 'LIMIT' && w.yes.limitCents != null ? `It is over the ${amount(w.yes.limitCents, 'EUR', 'auto')} limit.` : w.yes.reason === 'NO_RATE' ? `There is no rate for ${w.currency}, so nobody can say that it is under the limit.` : w.yes.reason === 'ALWAYS' ? 'Every order needs a second yes.' : 'It was sent for a second yes.'
        // Who says yes must know to how much, also without the right to see money.
        const sum = w.totalCents === undefined && w.yes.approveCents != null ? `It is ${amount(w.yes.approveCents, w.currency)}. ` : ''
        return w.yes.mayApprove ? { tone: 'warning', title: 'Your yes is missing', why: `${w.made.by ? `${w.made.by} made this order. ` : ''}${sum}${why} After your yes it ${goes}.` }
          : { tone: 'warning', title: `Waits for ${w.yes.askedPerson ?? 'a second yes'}`, why: `${why} After their yes it ${goes}.` }
      }
      if (w.sentBackReason) return { tone: 'warning', title: 'The approver said no', why: `"${w.sentBackReason}" Change the order and send it again.` }
      if (!w.pieces) return { tone: 'info', title: 'No pieces yet', why: 'Type how many of each size.' }
      if (!w.details.date) return { tone: 'warning', title: 'When do you want it?', why: 'Set "We want it by" first.' }
      if (minimum != null && w.totalCents != null && w.totalCents < minimum) return { tone: 'info', title: 'Ready to send', why: `It is ${amount(minimum - w.totalCents, w.currency)} under the minimum of this supplier. It ${goes}.` }
      return { tone: 'info', title: 'Ready to send', why: `${minimum != null && w.totalCents != null ? 'The minimum is reached. ' : ''}It ${goes}.${w.yes.needed && !w.yes.mayApprove ? ` ${w.yes.askedPerson ?? 'A second person'} must say yes first.` : ''}` }
    }
    case 'send_again':
      if (w.newLinkAsked) return { tone: 'warning', title: `${person(w)} asked for a new link`, why: `The old link ended. They asked ${near(w.newLinkAsked, now)}. Send the order again.` }
      if (w.mail.word === 'change_failed') return { tone: 'danger', title: 'They do not know the change', why: `The mail with the change did not arrive. ${w.mail.reason ?? 'It came back.'} Send again, or copy the link.` }
      return w.mail.word === 'failed' ? { tone: 'danger', title: 'The mail did not arrive', why: `${w.mail.reason ?? 'It came back.'} Send again, or use another address.` }
        : { tone: 'warning', title: `${person(w)} did not open the order`, why: `It was sent${since(w, now)}. Send it again, or copy the link for WhatsApp.` }
    case 'add_email': return { tone: 'danger', title: 'This supplier has no e-mail address', why: 'Add one to send the order, or copy the link and send it yourself.' }
    case 'by_hand': return w.mail.word === 'change_not_told' ? { tone: 'warning', title: 'They do not know the change', why: `${w.mailOn ? 'No mail went out.' : 'Sending mail is switched off.'} Copy the new link and send it, then press "I sent it".` }
      : { tone: 'warning', title: 'Approved, but not mailed', why: `${w.mail.word === 'no_mail' ? 'The e-mail field was left empty.' : 'Sending mail is switched off.'} Copy the link and send it by phone or WhatsApp, then press "I sent it".` }
    case 'message':
      if (w.answer.word === 'yes') return { tone: 'success', title: `${person(w)} said yes ${near(w.answer.at, now)}`, why: `They promise ${longDay(w.due.date, now)}. Nothing to do now.` }
      if (w.state === 'confirmed' && w.answer.word === 'none') return { tone: 'success', title: 'Confirmed', why: 'A person here set it by hand. Nothing to do now.' }
      return w.mail.word === 'opened' ? { tone: 'info', title: `${person(w)} opened the order ${near(w.mail.at, now)}`, why: 'No answer yet. Ask them if you want to know.' } : { tone: 'info', title: `Sent ${near(w.sentAt, now) ?? ''}`.trim(), why: 'No answer yet. Nothing to do now.' }
    case 'change': return { tone: 'danger', title: 'The supplier said no', why: `${person(w)}: "${w.answer.reason ?? 'no reason'}" Change the order and send it again, or cancel it.` }
    case 'accept_date': {
      const asked = w.due.date ?? w.details.date
      const later = asked && w.answer.date ? daysFromToday(w.answer.date, now) - daysFromToday(asked, now) : null
      return { tone: 'warning', title: `${person(w)} says yes, but for ${shortDay(w.answer.date, now)}`, why: asked ? `You asked for ${shortDay(asked, now)}${later && later > 0 ? `: ${plural(later, 'day')} later` : ''}. Accept the day, or write to them.` : 'Accept the day, or write to them.' }
    }
    case 'receive':
      if (w.due.lateDays > 0) return { tone: 'danger', title: `${plural(w.due.lateDays, 'day')} late`, why: `Promised for ${longDay(w.due.date, now)}. Did it arrive? Then count it in. If not, ask ${person(w)}.` }
      if (w.state === 'partly_received') return { tone: 'warning', title: `${w.received} of ${w.pieces} pieces are here`, why: w.due.date ? `The rest is due ${longDay(w.due.date, now)}.` : 'The rest has no day yet.' }
      return { tone: 'info', title: w.due.date ? (daysFromToday(w.due.date, now) === 0 ? 'Comes today' : `Comes on ${longDay(w.due.date, now)}`) : 'On the way', why: 'When it is here, count it in. This opens Inbound › Receive.' }
    case 'invoice': return { tone: 'info', title: 'All pieces are here. The invoice is missing', why: 'Type number and amount, or drop the PDF.' }
    case 'check_invoice': {
      const { differenceCents: d, expectedCents, cents } = w.invoiceForm
      return { tone: 'warning', title: d == null ? 'The invoice differs from the order' : `The invoice is ${amount(Math.abs(d), w.currency)} ${d > 0 ? 'more' : 'less'} than the order`, why: expectedCents === null ? `The order has a line without a price, so nobody can compare. The invoice says ${amount(cents, w.currency)}. Say it is right, or ask ${person(w)}.` : `Order ${amount(expectedCents, w.currency)}, invoice ${amount(cents, w.currency)}. Say it is right, or ask ${person(w)}.` }
    }
    default: return w.state === 'cancelled' ? { tone: 'neutral', title: 'Cancelled', why: 'Order again makes a new one with the same lines.' } : { tone: 'success', title: 'Finished', why: 'All is here and the invoice is right.' }
  }
}

const LABELS = ['Draft', 'Sent', 'Said yes', 'On the way', 'Received', 'Invoice'] as const
export function stepsOf(w: OrderWindow, now = new Date()): MilestoneStep[] {
  const invoiced = w.invoice?.state === 'matches' || w.invoice?.state === 'checked'
  const at = w.group === 'to-send' ? 0 : w.group === 'with-supplier' ? (w.state === 'confirmed' ? 2 : 1) : w.group === 'on-the-way' ? (w.state === 'partly_received' ? 4 : 3) : w.group === 'received' ? (invoiced ? 6 : 5) : w.received > 0 ? 5 : w.answer.word === 'yes' ? 3 : w.sentAt ? 2 : 1
  // A cancelled order stands nowhere any more: what was done stays done, the rest never comes. It said "Draft" was now.
  const off = w.group === 'cancelled'
  const difference = w.invoice?.differenceCents
  const notes = [
    near(w.made.at, now), w.group === 'to-send' ? null : near(w.sentAt, now), w.answer.word === 'yes' ? near(w.answer.at, now) : w.answer.word === 'other_date' ? `for ${shortDay(w.answer.date, now)}` : w.answer.word === 'no' ? 'No' : null, null,
    w.state === 'received' ? longDay(w.due.cameAt ?? w.due.date, now) : w.state === 'partly_received' ? `${w.received} of ${w.pieces}` : w.group === 'on-the-way' && w.due.date ? `due ${shortDay(w.due.date, now)}` : null,
    !w.invoice ? null : w.invoice.state === 'missing' ? 'No invoice yet' : w.invoice.state === 'matches' ? 'Invoice matches' : w.invoice.state === 'checked' ? 'Checked' : difference == null ? 'Differs' : `Invoice is ${amount(Math.abs(difference), w.currency)} ${difference > 0 ? 'more' : 'less'}`,
  ]
  return LABELS.map((label, i) => ({
    id: label, label, note: notes[i], state: i < at ? 'done' : off ? 'skipped' : i === at ? (w.state === 'partly_received' ? 'partly' : 'current') : 'todo', current: !off && i === at, late: i === 3 && w.due.lateDays ? `${plural(w.due.lateDays, 'day')} late` : null,
  })) as MilestoneStep[]
}
export const invoiceTag = (w: OrderWindow): string | null => {
  if (!w.invoice) return null
  const d = w.invoice.differenceCents
  return w.invoice.state === 'missing' ? 'No invoice yet' : w.invoice.state === 'matches' ? 'Invoice matches' : w.invoice.state === 'checked' ? 'Invoice checked' : d == null ? 'Invoice differs' : `Invoice is ${amount(Math.abs(d), w.currency)} ${d > 0 ? 'more' : 'less'}`
}
export const TAX_WORDS: Record<'VAT' | 'REVERSE_CHARGE' | 'IMPORT', string> = { VAT: 'VAT 22 %', REVERSE_CHARGE: 'Reverse charge', IMPORT: 'Import: 0 %' }

/** A change in words: "Storm, Black, M: 35 → 40 pieces", "Day: 15 Jan → 26 Jan". */
const HEAD_WORDS: Record<string, string> = { expectedDeliveryDate: 'Day', warehouseId: 'Warehouse', notes: 'Note', paymentTerms: 'Payment', shipToAddress: 'Address', deliverTo: 'Address' }
export function changeWords(c: OrderWindow['changes'][number], rows: readonly SizeRow[], currency: string, now?: Date): string[] {
  const name = new Map(rows.flatMap((r) => r.cells.map((x) => [x.sku, [r.name, r.colour, r.cells.length > 1 ? x.label : null].filter(Boolean).join(', ')] as const)))
  const lines = c.lines.map((l) => {
    const what = name.get(l.sku) ?? l.sku
    const pieces = l.piecesFrom !== l.piecesTo ? (l.piecesTo === 0 ? 'taken out' : l.piecesFrom === 0 ? `new, ${plural(l.piecesTo, 'piece')}` : `${l.piecesFrom} → ${plural(l.piecesTo, 'piece')}`) : ''
    const cost = l.costFromCents != null && l.costToCents != null && l.costFromCents !== l.costToCents && l.piecesFrom > 0 && l.piecesTo > 0 ? `${amount(l.costFromCents, currency)} → ${amount(l.costToCents, currency)} each` : ''
    return `${what}: ${[pieces, cost].filter(Boolean).join(', ') || 'changed'}`
  })
  const head = Object.keys(c.head.to ?? {}).map((k) => {
    const [from, to] = [c.head.from?.[k], c.head.to[k]]
    if (k === 'expectedDeliveryDate') return `Day: ${shortDay(from as string, now)} → ${shortDay(to as string, now)}`
    return typeof to === 'string' && typeof from === 'string' && k === 'paymentTerms' ? `Payment: ${from} → ${to}` : `${HEAD_WORDS[k] ?? k} changed`
  })
  return [...lines, ...head]
}
export const changeAnswer: Record<OrderWindow['changes'][number]['supplier']['state'], { words: string; tone: Tone }> = {
  open: { words: 'No answer yet', tone: 'warning' }, not_told: { words: 'Not told yet', tone: 'danger' }, waits: { words: 'Waits for a yes here', tone: 'warning' }, yes: { words: 'Yes', tone: 'success' }, no: { words: 'No', tone: 'danger' },
  cancelled: { words: 'Cancelled', tone: 'neutral' }, replaced: { words: 'Replaced by a later change', tone: 'neutral' }, never_asked: { words: 'Never asked', tone: 'neutral' },
}
export function historyWords(w: OrderWindow, h: OrderWindow['history'][number]): { label: string; tone: Tone } {
  const who = person(w)
  switch (h.key) {
    case 'made': return { label: `Made${h.by ? ` by ${h.by}` : ''}`, tone: 'neutral' }
    case 'asked': return { label: `${w.yes.askedPerson ?? 'The approver'} was asked for a yes`, tone: 'neutral' }
    case 'approved': return { label: `Approved${h.by ? ` by ${h.by}` : ''}`, tone: 'success' }
    case 'sent': return { label: 'Sent to the supplier', tone: 'success' }
    case 'opened': return { label: `${who} opened the order`, tone: 'info' }
    case 'answered': return { label: `${h.by ?? who} answered`, tone: w.answer.word === 'no' ? 'danger' : w.answer.word === 'other_date' ? 'warning' : 'success' }
    case 'received': return { label: 'Received in Inbound', tone: 'success' }
    case 'cost_used': return { label: 'The new cost is used', tone: 'info' }
    case 'cancelled': return { label: 'Cancelled', tone: 'danger' }
  }
}

/** What stands in the fields of the window. */
export interface OrderDraft { rows: SizeRow[]; warehouseId: string | null; date: string | null; language: string; paymentTerms: string | null | undefined; notes: string | null }
export const draftOf = (w: OrderWindow): OrderDraft => ({ rows: w.rows, warehouseId: w.details.warehouseId, date: w.details.date ? isoDay(new Date(w.details.date)) : null, language: w.details.language, paymentTerms: w.details.paymentTerms, notes: w.details.notes })
const shape = (d: OrderDraft) => JSON.stringify([linesOf(d.rows).map((l) => [l.productId ?? l.sku, l.quantity, l.unitCostCents ?? null, l.freeOfCharge === true, l.note ?? null]), unreadWords(d.rows), d.warehouseId, d.date, d.language, d.paymentTerms ?? null, d.notes?.trim() || null])
export const isChanged = (a: OrderDraft, b: OrderDraft) => shape(a) !== shape(b)
/** The body of "Save and tell the supplier": every line, and only the head fields that changed. */
export function changeBody(w: OrderWindow, before: OrderDraft, d: OrderDraft, reason: string) {
  return {
    version: w.version, reason,
    items: linesOf(d.rows).map(({ quantity, note, ...l }) => ({ ...l, quantityOrdered: quantity, note: note ?? null })),
    head: { ...(d.date !== before.date ? { expectedDeliveryDate: d.date } : {}), ...(d.warehouseId !== before.warehouseId ? { warehouseId: d.warehouseId } : {}), ...((d.notes?.trim() || null) !== (before.notes?.trim() || null) ? { notes: d.notes?.trim() || null } : {}), ...((d.paymentTerms ?? null) !== (before.paymentTerms ?? null) ? { paymentTerms: d.paymentTerms ?? null } : {}) },
  }
}

// ── goods whose cost is not sure
/** The line over the list. `earlier`: goods that came in before Nexus could say so; for them nothing happens without a press. */
export function notSureWords(n: Board['numbers']['costNotSure']): { title: string; why: string } {
  const now = 'No rate or no price was known when they came. Open the order, tab "Arrivals and costs", and put it in. Then Nexus sets their cost right.'
  const before = `${n.earlier === n.pieces ? 'They' : `${plural(n.earlier, 'piece')} of them`} came in without a rate or a price some time ago. Nothing changes by itself: open the order, tab "Arrivals and costs", and press "Set their cost".`
  return { title: `${plural(n.pieces, 'piece')} came in, and their cost is not sure`, why: !n.earlier ? now : n.earlier === n.pieces ? before : `${now} ${before}` }
}
/** The same goods in the order's own window: at what they count, what they would cost, and why the button is grey. `typed`: a rate stands in the field. */
export function earlierWords(e: OrderCosts['earlier'][number], typed: boolean, now?: Date): { title: string; why: string; held: string | null } {
  const noPrice = e.why === 'NO_PRICE'
  const title = `${plural(e.pieces, 'piece')} came in earlier without a ${noPrice ? 'price' : 'rate'}`
  const still = e.left < e.pieces ? ` ${e.left ? `${e.left} ${e.left === 1 ? 'is' : 'are'} still here` : 'None is here any more'}; sold pieces keep the cost they left with.` : ''
  if (e.nowCents === undefined) return { title, why: `Their cost is not sure. A person who may see costs can set it.${still}`, held: 'You need the right to see what we pay suppliers.' }
  const at = `They count at ${amount(e.nowCents, 'EUR')} each${noPrice ? '' : ': the cost the product had that day'}.`
  const names = `${e.skus.slice(0, 3).join(', ')}${e.skus.length > 3 ? ` and ${e.skus.length - 3} more` : ''}`
  if (noPrice) return e.newCents == null
    ? { title, why: `${at} The order has no price for ${names}. Type the cost of the line in Inbound, then come back here. Were they free of charge? Then say so.${still}`, held: 'Type the price in Inbound first' }
    : { title, why: `${at} With the price of the line it is ${amount(e.newCents, 'EUR')}. Nothing changes until you press.${still}`, held: null }
  if (typed) return { title, why: `${at} With the rate you typed they get their own cost.${still}`, held: null }
  if (e.newCents == null) return { title, why: `${at} No rate is stored for ${longDay(e.cameAt, now)}, the day they came. Type it under "Rate of the day".${still}`, held: 'Type the rate of the day they came first' }
  return { title, why: `${at} With the rate ${e.rated ? 'of their delivery' : `for ${longDay(e.cameAt, now)}, the day they came,`} it is ${amount(e.newCents, 'EUR')}. Nothing changes until you press.${still}`, held: null }
}
export { signed }
