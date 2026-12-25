'use client'

/**
 * The invoices that say another sum than the buyer paid, with the file for the accountant. It shows nothing when every paper
 * is right. A paper with a number is never changed: only the accountant can put it right.
 */
import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { Banner, SummaryTable } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { getBackendUrl } from '@/lib/backend-url'
import s from './wrongPapers.module.css'

interface WrongInvoice { number: string; issued: string; orderId: string; orderNo: string; currency: string; onPaper: number; right: number | null; difference: number | null; saleDay: string | null; why: string }
export interface WrongPapersAnswer { invoices: WrongInvoice[]; orders: unknown[]; days: { day: string; invoices: number; orders: number; tooHigh: number }[] }

const PATH = '/api/insights/fiscal/wrong-papers'
const SHOWN = 50
const money = (cents: number | null, currency = 'EUR') => (cents === null ? 'Not known' : new Intl.NumberFormat('en-IE', { style: 'currency', currency }).format(cents / 100))
const day = (value: string) => new Date(`${value}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const many = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

export function WrongPapers() {
  const [list, setList] = useState<WrongPapersAnswer | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let gone = false
    fetch(`${getBackendUrl()}${PATH}`, { credentials: 'include' })
      .then(async (answer) => {
        // Without the right to see money the page says nothing about these papers.
        if (answer.status === 403) return
        if (!answer.ok) throw new Error()
        const body = (await answer.json()) as WrongPapersAnswer
        if (!gone) setList(body)
      })
      .catch(() => { if (!gone) setProblem('Nexus could not check the old invoices. Load the page again.') })
    return () => { gone = true }
  }, [])

  const save = async () => {
    setSaving(true)
    setProblem(null)
    try {
      const answer = await fetch(`${getBackendUrl()}${PATH}?format=csv`, { credentials: 'include' })
      if (!answer.ok) throw new Error()
      const href = URL.createObjectURL(await answer.blob())
      const link = document.createElement('a')
      link.href = href
      link.download = 'papers-with-a-wrong-sum.csv'
      link.click()
      setTimeout(() => URL.revokeObjectURL(href), 10_000)
    } catch {
      setProblem('The file was not made. Try again.')
    } finally {
      setSaving(false)
    }
  }

  if (problem && !list) return <Banner tone="warning" title="Old invoices">{problem}</Banner>
  return list && <WrongPapersList list={list} saving={saving} problem={problem} onSave={() => void save()} />
}

export function WrongPapersList({ list: { invoices, orders, days }, saving, problem, onSave }: { list: WrongPapersAnswer; saving: boolean; problem: string | null; onSave: () => void }) {
  if (!invoices.length && !orders.length) return null
  const tooMuch = invoices.filter((i) => (i.difference ?? 0) > 0).length
  const title = !invoices.length
    ? `${many(orders.length, 'eBay order')} showed too much on the pages of Nexus`
    : tooMuch === invoices.length ? `${many(invoices.length, 'invoice')} ${invoices.length === 1 ? 'shows' : 'show'} too much` : `${many(invoices.length, 'invoice')} ${invoices.length === 1 ? 'shows' : 'show'} a wrong sum`
  return (
    <section aria-label="Papers with a wrong sum" className={s.papers}>
      <Banner tone="danger" title={title} action={<Button size="sm" heldReason={saving ? 'Making the file…' : null} onClick={onSave}><Download size={14} aria-hidden /> {saving ? 'Making the file…' : 'Download for the accountant'}</Button>}>
        Your accountant must see them. An invoice with a number stays as it is: the accountant says how to put it right. The file has every paper with both sums.
      </Banner>
      {problem && <Banner tone="warning" title="The file">{problem}</Banner>}
      {invoices.length > 0 && (
        <SummaryTable label="Invoices with a wrong sum" stackOnPhone widths={['112px', '104px', '150px', '96px', '96px', '96px', undefined]} columns={['Invoice', 'Issued', 'Order', 'On it', 'Right', 'Too much', 'Why']} align={['left', 'left', 'left', 'right', 'right', 'right', 'left']}
          rows={invoices.slice(0, SHOWN).map((i) => ({ id: i.number, cells: [i.number, day(i.issued), <Link key="o" href={`/orders/${encodeURIComponent(i.orderId)}`}>{i.orderNo}</Link>, money(i.onPaper), <b key="r">{money(i.right, i.currency)}</b>, money(i.difference), i.why] }))} />
      )}
      {invoices.length > SHOWN && <p>The first {SHOWN} of {invoices.length}. All of them stand in the file.</p>}
      {days.length > 0 && (
        <>
          <Banner tone="warning" title="Did you add eBay to the daily takings by hand?">If the sums came from these invoices, or from the lines on the pages of Nexus, a day can be too high by at most this much. Nexus does not know what was typed.</Banner>
          <SummaryTable label="Days that can be too high" stackOnPhone widths={['160px', undefined, '160px']} columns={['Day of the sale', 'From', 'At most too high']} align={['left', 'left', 'right']}
            rows={days.slice(0, SHOWN).map((d) => ({ id: d.day, cells: [day(d.day), [d.invoices && many(d.invoices, 'invoice'), d.orders && many(d.orders, 'order')].filter(Boolean).join(', '), money(d.tooHigh)] }))} />
          {days.length > SHOWN && <p>The first {SHOWN} of {days.length} days. All of them stand in the file.</p>}
        </>
      )}
    </section>
  )
}
