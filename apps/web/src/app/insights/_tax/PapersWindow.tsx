'use client'

/**
 * Papers of any day for the accountant, with the file. WRONG: Nexus counted them wrong; the sum on the paper and the right one. A
 * paper with a number is never changed: only the accountant can put it right (with a credit note, or in the next return).
 * GOODS_ONLY: no mistake; they say the goods without shipping and discounts, beside what the buyer paid.
 */
import { useState } from 'react'
import { Download } from 'lucide-react'
import { Banner, Modal, SummaryTable } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { saveFile, tabPath } from '../_lib/api'
import type { WrongPaper, WrongPapersAnswer } from '../_lib/answers'
import { useAnswer } from '../_lib/useAnswer'
import { count, ownMoney, plural, px, rangeWords, roomFor } from '../_lib/words'
import { Unknown } from '../_parts/parts'
import { useInsights } from '../_shell/InsightsShell'
import f from '../_parts/insights.module.css'
import s from './tax.module.css'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { orderAddress } from '../../orders/_window/orderTabs'

const SHOWN = 100
const dayOf = (day: string) => rangeWords(day, day, { year: true })
const kindWords = (p: WrongPaper) => (p.kind === 'INVOICE' ? `Invoice ${p.number}` : p.kind === 'CREDIT_NOTE' ? `Credit note ${p.number}` : 'Takings of the day')

export function PapersWindow({ show, title, detail, heldExport, onClose }: { show: 'WRONG' | 'GOODS_ONLY'; title: string; detail: string; heldExport: string | null; onClose: () => void }) {
  const { narrow, tick } = useInsights()
  const read = useAnswer<WrongPapersAnswer>(tabPath('/tax/wrong-papers'), tick)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const a = read.data
  const wrong = show === 'WRONG'
  const papers = (wrong ? a?.papers : a?.goodsOnly) ?? []
  const save = async () => { setSaving(true); setProblem(await saveFile(tabPath('/tax/export/wrong-papers'), 'papers-to-check.csv')); setSaving(false) }
  const money = (cents: number | null, currency: string) => (cents === null ? <Unknown /> : <span className={f.num}>{ownMoney(cents, currency)}</span>)
  const order = (o: { id: string; number: string }) => <Link href={orderAddress(o.id, 'money')}>{o.number}</Link>
  const room = (of: (p: WrongPaper) => number | null) => px(roomFor(papers.slice(0, SHOWN).map((p) => { const v = of(p); return v === null ? '' : ownMoney(v, p.currency) }), 84))
  const both = (p: { onPaper: number; right: number | null; currency: string }) => <span className={f.num}>{ownMoney(p.onPaper, p.currency)}<br /><b>{p.right === null ? 'Not known' : ownMoney(p.right, p.currency)}</b></span>
  return (
    <Modal open onClose={onClose} size="lg" sheet title={title} subtitle={detail} footer={<><Button onClick={onClose}>Close</Button><Button variant="primary" heldReason={heldExport ?? (saving ? 'Making the file…' : null)} onClick={() => void save()}><Download size={14} aria-hidden /> <SteadyWords now={saving ? 'Making the file…' : 'Download for the accountant'} all={['Download for the accountant', 'Making the file…']} /></Button></>}>
      <div className={s.orders}>
        {problem && <Banner tone="danger" title="The file was not made">{problem}</Banner>}
        {wrong && (!a || papers.length > 0) && <p className={s.note}>Nexus counted these papers wrong. They stay as they are: a paper with a number may not change. Send the list to your accountant, who says what to do.</p>}
        {!wrong && a && <p className={s.note}>They say the goods at their full price, without shipping and discounts. {a.on ? 'They are from before you turned the new rule on, and they stay as they are.' : 'That is how Nexus makes them, and new ones too, until you turn the new rule on.'} Beside it stands what the buyer paid.</p>}
        {!a && (read.error ? <Banner tone="danger" title="The list could not be read">{read.error}</Banner> : <p className={`${s.note} ${s.reading}`} role="status">Reading the papers…</p>)}
        {a && papers.length > 0 && (
          <SummaryTable label={title} density={narrow ? 'roomy' : undefined}
            columns={narrow ? ['Paper', wrong ? 'On it, and right' : 'On it, and paid'] : ['Paper', 'Day', 'Order', 'On it', ...(wrong ? ['Right', 'Too much'] : ['Paid', 'Difference'])]} align={narrow ? ['left', 'right'] : ['left', 'left', 'left', 'right', 'right', 'right']} widths={narrow ? ['58%'] : [undefined, '96px', '118px', room((p) => p.onPaper), room((p) => p.right), room((p) => p.difference)]}
            rows={papers.slice(0, SHOWN).map((p) => ({
              id: `${p.kind}${p.number}`,
              cells: narrow
                ? [<span key="p">{kindWords(p)}<br /><span className={f.small}>{dayOf(p.day)}{p.order && <> · {order(p.order)}</>}</span><br /><span className={f.small}>{p.why}</span></span>, <span key="b">{both(p)}</span>]
                : [<span key="p">{kindWords(p)}<br /><span className={f.small}>{p.why}</span></span>, dayOf(p.day), p.order ? <span key="o" className={s.cut}>{order(p.order)}</span> : '', <span key="a">{money(p.onPaper, p.kind === 'DAY' ? 'EUR' : p.currency)}</span>, <b key="r">{money(p.right, p.currency)}</b>, <span key="d">{money(p.difference, p.currency)}</span>],
            }))} />
        )}
        {papers.length > SHOWN && <p className={s.note}>The first {count(SHOWN)} of {count(papers.length)}. All of them stand in the file.</p>}
        {!wrong && a && a.goodsOnlyCounts.days > 0 && <p className={s.note}>Takings: Nexus did not keep which days you gave to your accountant. Only those days matter.</p>}
        {wrong && a && a.typedDays.length > 0 && (
          <>
            <p className={s.note}><b>Did you add eBay to the takings by hand?</b> The file of a day never holds eBay. If the sums came from these papers, or from the lines on the pages of Nexus, the day can be too high by at most this much. Nexus does not know what was typed.</p>
            <SummaryTable label="Days that can be too high" density={narrow ? 'roomy' : undefined} columns={narrow ? ['Day of the sale', 'At most too high'] : ['Day of the sale', 'From', 'At most too high']} align={narrow ? ['left', 'right'] : ['left', 'left', 'right']} widths={narrow ? ['58%'] : ['132px', undefined, '132px']}
              rows={a.typedDays.slice(0, SHOWN).map((d) => { const from = [d.invoices && plural(d.invoices, 'invoice'), d.orders && plural(d.orders, 'order')].filter(Boolean).join(', '), high = <span key="h">{money(d.tooHigh, 'EUR')}</span>; return { id: d.day, cells: narrow ? [<span key="d">{dayOf(d.day)}<br /><span className={f.small}>{from}</span></span>, high] : [dayOf(d.day), from, high] } })} />
          </>
        )}
        {wrong && a && a.ebayOrders.length > 0 && <p className={s.note}>{plural(a.ebayOrders.length, 'eBay order')} without an invoice showed too much in {a.ebayOrders.length === 1 ? 'its' : 'their'} lines on the pages of Nexus. If somebody copied {a.ebayOrders.length === 1 ? 'it' : 'them'} by hand: old and right sums are in the file.</p>}
      </div>
    </Modal>
  )
}
