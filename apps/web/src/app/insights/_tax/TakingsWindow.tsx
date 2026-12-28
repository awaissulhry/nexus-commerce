'use client'

/**
 * The takings of each day as the file of that day says them, and beside them what is not inside: eBay, with the sums to add by
 * hand, counted the same way as the file. Every order of the shop that the file leaves out is named with its reason, and so is
 * every buyer that nobody marked: the file is complete, or it says what is missing. Information only: nothing here changes a file.
 */
import { useState } from 'react'
import { ArrowLeft, Copy, Download } from 'lucide-react'
import { Banner, Modal, SummaryTable, useToast } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { saveFile, tabPath } from '../_lib/api'
import Link from '@/lib/workspaces/Link'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { orderAddress } from '../../orders/_window/orderTabs'
import type { DaySums, TakingsAnswer, TakingsOrder } from '../_lib/answers'
import { ebayTakingsText, OUTSIDE, outsideWords } from '../_lib/model'
import { useAnswer } from '../_lib/useAnswer'
import { dayWords, euros, ownMoney, plural, px, ratePct, roomFor } from '../_lib/words'
import { Unknown } from '../_parts/parts'
import { useInsights } from '../_shell/InsightsShell'
import f from '../_parts/insights.module.css'
import s from './tax.module.css'

const rates = (sums: DaySums) => sums.byRate.map((r) => `${ratePct(r.rate)}: ${euros(r.net)} + VAT ${euros(r.vat)}`).join(' · ')

/** The orders behind one day of the file: the buyers nobody marked, and what is not inside, with a way to each. */
function DayOrders({ day, narrow, onBack }: { day: TakingsAnswer['days'][number]; narrow: boolean; onBack: () => void }) {
  const rows = [...day.file.notMarked.map((o) => ({ o, why: 'Inside: nobody marked this buyer' })), ...day.file.outside.flatMap((x) => x.orders.map((o) => ({ o, why: `Not inside: ${OUTSIDE[x.why].line.charAt(0).toLowerCase()}${OUTSIDE[x.why].line.slice(1)}` })))]
  const link = (o: TakingsOrder) => <Link href={orderAddress(o.id, 'money')} className={s.cut}>{o.number}</Link>
  return (
    <>
      <p className={s.note}><Button size="sm" touch={narrow} onClick={onBack} data-autofocus><ArrowLeft size={14} aria-hidden /> All days</Button></p>
      <SummaryTable label={`Orders of ${dayWords(day.day)}`} density={narrow ? 'roomy' : undefined} columns={['Order', 'Why', 'Paid']} align={['left', 'left', 'right']} widths={[narrow ? '34%' : '180px', undefined, px(roomFor(rows.map(({ o }) => (o.paid === null ? '' : ownMoney(o.paid, o.currency))), narrow ? 84 : 110))]}
        rows={rows.map(({ o, why }) => ({ id: o.id, cells: [<span key="o">{link(o)}</span>, why, o.paid === null ? <Unknown key="p" /> : <span key="p" className={f.num}>{ownMoney(o.paid, o.currency)}</span>] }))} />
      <p className={s.note}>A buyer without a VAT number and without a company name counts as private. Open the order, Money and papers, to mark a buyer as a company.</p>
    </>
  )
}

export function TakingsWindow({ query, words, heldExport, onClose }: { query: Record<string, string>; words: string; heldExport: string | null; onClose: () => void }) {
  const { narrow, tick } = useInsights()
  const { toast } = useToast()
  const read = useAnswer<TakingsAnswer>(tabPath('/tax/takings', query), tick)
  const [saving, setSaving] = useState<'xlsx' | 'csv' | null>(null)
  const [seen, setSeen] = useState<string | null>(null)
  const a = read.data
  const day = a?.days.find((d) => d.day === seen) ?? null
  const outside = outsideWords((a?.days ?? []).map((d) => d.file))
  const notMarked = a?.days.reduce((n, d) => n + d.file.notMarked.length, 0) ?? 0
  const ebayDays = a?.days.filter((d) => d.ebay.orders > 0) ?? []
  const look = a?.days.flatMap((d) => d.ebay.toCheck) ?? []
  const invoiced = ebayDays.reduce((n, d) => n + d.ebay.withInvoice.orders, 0)

  const save = async (kind: 'xlsx' | 'csv') => { setSaving(kind); const problem = await saveFile(tabPath(kind === 'xlsx' ? '/tax/export/takings.xlsx' : '/tax/export/takings', query), `takings-by-day.${kind}`); setSaving(null); if (problem) toast(problem, 'danger') }
  const copy = async () => {
    try { await navigator.clipboard.writeText(ebayTakingsText(ebayDays)); toast(`eBay sums copied: ${plural(ebayDays.length, 'day')}.`, 'success') } catch { toast('Your browser did not let Nexus copy. Use the file.', 'warning') }
  }
  const goodsOnly = a?.days.filter((d) => d.goodsOnly).length ?? 0
  /** A day without a sale can still have a note: money that went back on it. */
  const cell = (key: string, sums: DaySums, notes: (string | null)[]) => {
    const said = notes.map((words) => words && <span key={words}><br />{words}</span>)
    if (!sums.orders) return <span key={key}><span className={f.quiet}>—</span><span className={f.small}>{said}</span></span>
    return <span key={key}><b className={f.num}>{euros(sums.sum)}</b> <span className={f.small}>{plural(sums.orders, 'order')}</span><br /><span className={f.small}>{rates(sums)}{said}</span></span>
  }
  const wentBack = (cents: number) => (cents ? `paid back on this day: ${euros(cents)}, not taken off` : null)
  /** The way to the orders that the file leaves out, and to the buyers nobody marked. */
  const more = (d: TakingsAnswer['days'][number]) => {
    const words = [outsideWords([d.file]) && `${d.file.outside.reduce((n, o) => n + o.orders.length, 0)} not inside`, d.file.notMarked.length && `${d.file.notMarked.length} nobody marked`].filter(Boolean).join(', ')
    return (
      <>
        {d.file.before && <><br /><span className={f.small}>by the earlier rule this day said {euros(d.file.before.sum)}</span></>}
        {words && <><br /><Button variant="link" size="sm" inline aria-label={`${dayWords(d.day)}: ${words}. See the orders`} onClick={() => setSeen(d.day)}>{words}</Button></>}
      </>
    )
  }
  const without = (goods: boolean, sums: DaySums) => (goods && sums.sum !== sums.buyersPaid ? `without shipping and discounts; the buyers paid ${euros(sums.buyersPaid)}` : null)
  return (
    <Modal open onClose={onClose} size="lg" sheet title="Takings by day" subtitle={words} footer={<><Button onClick={onClose}>Close</Button><Button heldReason={ebayDays.length ? null : 'No eBay sale to a private buyer in these days.'} onClick={() => void copy()}><Copy size={14} aria-hidden /> Copy eBay sums</Button><Button variant="primary" heldReason={heldExport ?? (saving ? 'Making the file…' : null)} onClick={() => void save('xlsx')}><Download size={14} aria-hidden /> <SteadyWords now={saving === 'xlsx' ? 'Making it…' : 'Download Excel'} all={['Download Excel', 'Making it…']} /></Button></>}>
      <div className={s.orders}>
        {a?.fileHeld && <Banner tone="warning" title="The file of a day cannot be made yet">{a.fileHeld}</Banner>}
        <p className={s.note}><b>eBay is not in the file of a day.</b> If you add it by hand, take the sums under “Not inside: eBay”: private buyers at home. Nexus does not know what you typed, and changes no file.</p>
        {day && <DayOrders day={day} narrow={narrow} onBack={() => setSeen(null)} />}
        {!day && outside && <p className={s.note}><b>Not in the file: {outside}.</b> Press the number beside the day to see them.</p>}
        {!day && notMarked > 0 && <p className={s.note}>{plural(notMarked, 'order')} inside {notMarked === 1 ? 'has' : 'have'} a buyer that nobody marked as private or company. The earlier rule left {notMarked === 1 ? 'it' : 'them'} out.</p>}
        {!day && goodsOnly > 0 && <p className={s.note}><b>{goodsOnly === a!.days.length ? 'These days count' : `${plural(goodsOnly, 'of these days counts', 'of these days count')}`} the goods only,</b> without shipping and discounts, in the file and beside it. {a!.on ? 'They are from before you turned the new rule on.' : 'So it stays until you turn the new rule on.'}</p>}
        {!a && (read.error ? <Banner tone="danger" title="The takings could not be read">{read.error}</Banner> : <p className={`${s.note} ${s.reading}`} role="status">Reading the takings…</p>)}
        {a && a.days.length === 0 && <p className={s.note}>No sale to a private buyer at home in these days.</p>}
        {a && !day && a.days.length > 0 && (
          <SummaryTable label="Takings by day" density="roomy" stackOnPhone columns={['Day', 'In the file', 'Not inside: eBay']} align={['left', 'left', 'left']} widths={narrow ? undefined : ['72px', undefined, undefined]}
            rows={a.days.map((d) => ({ id: d.day, cells: [dayWords(d.day), <span key="f">{cell('f', d.file, [without(d.goodsOnly, d.file), d.file.toCheck ? `${plural(d.file.toCheck, 'order')} without a total` : null, wentBack(d.file.paidBack)])}{more(d)}</span>, cell('e', d.ebay, [without(d.goodsOnly, d.ebay), wentBack(d.ebay.paidBack)])] }))} />
        )}
        {a && !day && a.days.length > 0 && <p className={s.note}>The Excel file has a sheet for each month. A program that reads only plain lists takes the <Button variant="link" size="sm" inline heldReason={heldExport ?? (saving ? 'Making the file…' : null)} onClick={() => void save('csv')}>same list as CSV</Button>.</p>}
        {invoiced > 0 && <p className={s.note}>{plural(invoiced, 'of these eBay orders has', 'of these eBay orders have')} an invoice. Ask your accountant whether an order with an invoice belongs in the takings too.</p>}
        {look.length > 0 && <p className={s.note}>In no sum, look at them: {look.slice(0, 8).join(', ')}{look.length > 8 ? ` and ${look.length - 8} more, all in the file` : ''}. The total or the country is missing, the parcel goes to Livigno or Campione, or the buyer did not pay in euro.</p>}
        {a && a.apart.companies + a.apart.abroad > 0 && <p className={s.note}>Not for the takings: {[a.apart.companies && `${plural(a.apart.companies, 'eBay order')} of companies`, a.apart.abroad && `${plural(a.apart.abroad, 'eBay order')} to other countries`].filter(Boolean).join(', ')}.</p>}
      </div>
    </Modal>
  )
}
