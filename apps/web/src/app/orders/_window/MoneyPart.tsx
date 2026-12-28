'use client'

/**
 * The tab Money and papers: the invoice (make, open, tax office), the packing slip, the credit notes; the tax data of a company; the
 * VAT of each line in Italy; what the channel paid out. The sum down to the profit stands beside it, as on Overview.
 */
import { Fragment, useState, type ReactNode } from 'react'
import { Download, FileText, Printer, Send } from 'lucide-react'
import type { OrderWindowData } from '@nexus/shared/orders'
import { Banner, Card, KeyValue, Modal, useNarrow } from '@/design-system/components'
import { Button, Select, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { fileUrl } from '@/lib/file-url'
import { commandKeyFor, forgetCommandKeys } from '@/lib/command-key'
import { centsWords } from '../../fulfillment/_lib/money'
import { send } from '../../messages/_lib/api'
import { dateWords } from '../../messages/_lib/timeWords'
import * as act from './acts'
import { lineTaxes } from '../../fulfillment/outbound/_order/overviewModel'
import { financialsView, itemsView, noReasonHeld, REASON_OPTIONS, shopifyPromotions, vatOptions } from './detail/orderDetail'
import { MoneyCard } from './MoneyCard'
import { useDetail } from './useDetail'
import type { OrderActs } from './useOrderActs'
import { changedOrder } from './useOrder'
import s from './orderWindow.module.css'

const Paper = ({ name, words, children }: { name: ReactNode; words: ReactNode; children?: ReactNode }) => (
  <div className={s.rate}><span><span className={s.name}>{name}</span><span className={s.sub}>{words}</span></span><span className={s.row}>{children}</span></div>
)

export function MoneyPart({ order, acts, askAtOnce }: { order: OrderWindowData; acts: OrderActs; /** The person pressed "Invoice" with nothing in its way. */ askAtOnce?: boolean }) {
  const { row, papers } = order
  const narrow = useNarrow()
  const { has } = useAuth()
  const detail = useDetail(row.id)
  const [ask, setAsk] = useState(!!askAtOnce && !papers.invoice && !papers.invoiceHeld)
  const [busy, setBusy] = useState(false)
  const size = narrow ? 'md' as const : 'sm' as const
  const api = (path: string) => fileUrl(`/api/orders/${encodeURIComponent(row.id)}/${path}`)
  const italy = row.market === 'IT' || detail.order?.marketplace === 'IT'
  const working = busy ? 'One moment…' : null

  const make = async () => {
    setBusy(true)
    const answer = await act.makeInvoices([row.id])
    setBusy(false); setAsk(false)
    if (answer.error !== null) acts.fail(answer.error)
    else if (answer.data.newlyIssued) acts.offer(row.channel === 'AMAZON' ? 'The invoice is made. Nexus does not send it to Amazon: upload it there yourself.' : 'The invoice is made.')
    else if (answer.data.alreadyIssued) acts.offer('There was an invoice already. Nothing new was numbered.')
    else acts.fail(answer.data.errors[0]?.error ?? 'No invoice was made.')
    changedOrder(row.id)
  }
  const toTaxOffice = async () => {
    setBusy(true)
    const answer = await send<{ status?: string; message?: string }>('POST', `/orders/${encodeURIComponent(row.id)}/fattura-pa/dispatch`, {}, { key: commandKeyFor(`order-sdi-dispatch:${row.id}`) })
    setBusy(false)
    if (answer.error !== null) acts.fail(answer.error)
    else if (answer.data.status === 'SENT') acts.offer('Sent to the tax office.')
    else acts.fail(answer.data.message ?? 'It is not sent yet.')
    changedOrder(row.id)
  }
  const setVat = async (itemId: string, rate: number | null, nature: string | null = null) => {
    setBusy(true)
    const answer = await send('PATCH', `/orders/${encodeURIComponent(row.id)}/items/${encodeURIComponent(itemId)}/vat`, { rate, nature }, { key: commandKeyFor(`order-item-vat:${row.id}:${itemId}:${rate ?? 'default'}${nature ? `:${nature}` : ''}`) })
    setBusy(false)
    if (answer.error !== null) acts.fail(answer.error)
    else { forgetCommandKeys(`order-item-vat:${row.id}:${itemId}:`); acts.offer(nature ? 'The reason is saved.' : rate === null ? usualVat === null ? 'This line has no VAT rate now.' : `VAT ${usualVat} % on this line.` : `VAT ${rate} % on this line.`) }
    changedOrder(row.id)
  }
  const company = order.buyer.company
  const missing = order.buyer.tax.missing
  const usualVat = papers.lineVat?.usual ?? null
  const lines = detail.order && papers.lineVat ? itemsView(detail.order) : null
  const taxes = detail.order && !papers.lineVat ? lineTaxes(detail.order) : null
  const xmlHeld = detail.order ? noReasonHeld(detail.order) : null
  const sent = ['SENT', 'ACCEPTED'].includes(detail.order?.fiscalInvoice?.sdiStatus ?? '')
  const paidOut = detail.order ? financialsView(detail.order, detail.financials) : null
  const promo = detail.order ? shopifyPromotions(detail.order) : null

  return (
    <div className={s.grid}>
      <div className={s.col}>
        {detail.error && !detail.order && <Banner tone="danger" title="A part of this page could not be read" action={<Button size="sm" onClick={detail.again}>Try again</Button>}>{detail.error}</Banner>}
        <Card header="Papers" headingLevel={3} padded={false}>
          <Paper name="Invoice" words={papers.invoice ? <>{papers.invoice.number} · {dateWords(papers.invoice.issuedAt)}{detail.order?.fiscalInvoice?.sdiStatus && ` · tax office: ${detail.order.fiscalInvoice.sdiStatus.toLowerCase().replace(/_/g, ' ')}`}</> : papers.invoiceHeld ?? (italy ? 'Not made yet. It takes the next number' : 'Not made yet')}>
            {papers.invoice
              ? <Button size={size} touch={narrow} asChild><a href={api('invoice.html')} target="_blank" rel="noopener noreferrer"><FileText size={13} aria-hidden />Open</a></Button>
              : <>
                <Button size={size} touch={narrow} variant="link" inline={!narrow} asChild><a href={api('invoice.html')} target="_blank" rel="noopener noreferrer" title="As it will look, without a number">Draft</a></Button>
                <Button size={size} touch={narrow} heldReason={order.actions.invoice.held ?? working} onClick={() => setAsk(true)}>Make now</Button>
              </>}
          </Paper>
          {papers.buyer && (
            <Paper name="Buyer on the invoice" words={papers.buyer.hint ?? [papers.buyer.start.name, papers.buyer.start.street, [papers.buyer.start.postalCode, papers.buyer.start.city, papers.buyer.start.country].filter(Boolean).join(' ')].filter(Boolean).join(', ')}>
              <Button size={size} touch={narrow} heldReason={has('customers.edit') ? null : 'You may not change who the buyers are. Ask the owner.'} onClick={() => acts.run('tax', row)}>{papers.buyer.missing ? 'Add buyer' : 'Change'}</Button>
            </Paper>
          )}
          {papers.xml && (
            <Paper name="Italian tax office" words={xmlHeld ?? 'The electronic invoice (FatturaPA)'}>
              {xmlHeld
                ? <Button size={size} touch={narrow} variant="link" inline={!narrow} heldReason={xmlHeld}><Download size={13} aria-hidden />XML</Button>
                : <Button size={size} touch={narrow} variant="link" inline={!narrow} asChild><a href={api('fattura-pa.xml')} download><Download size={13} aria-hidden />XML</a></Button>}
              <Button size={size} touch={narrow} heldReason={xmlHeld ?? working} onClick={() => void toTaxOffice()}><Send size={13} aria-hidden />Send</Button>
            </Paper>
          )}
          <Paper name="Packing slip" words="Goes into the parcel. Without prices"><Button size={size} touch={narrow} asChild><a href={api('packing-slip.html')} target="_blank" rel="noopener noreferrer"><Printer size={13} aria-hidden />Print</a></Button></Paper>
          {papers.creditNotes.map((note) => <Paper key={note.number} name={`Credit note ${note.number}`} words={`${dateWords(note.at)} · ${centsWords(note.amountCents, note.currency)}`} />)}
          {papers.creditNotes.length === 0 && <Paper name="Credit note" words="None. It comes with a refund" />}
        </Card>
        {(company || missing.length > 0) && (
          <Card header="Tax data of the company" headingLevel={3} headerAction={<Button size={size} touch={narrow} onClick={() => acts.run('tax', row)}>{missing.length ? 'Add tax data' : 'Change'}</Button>}>
            <KeyValue columns={2} phoneColumns={2} labelCase="sentence" items={[
              { label: 'VAT number', value: order.buyer.tax.partitaIva ?? <Tag tone="warning">Missing</Tag> }, { label: 'Tax code', value: order.buyer.tax.codiceFiscale ?? 'Same as VAT, or not given' },
              { label: 'SDI code', value: order.buyer.tax.codiceDestinatario ?? (order.buyer.tax.pecEmail ? 'Not needed: there is a PEC' : <Tag tone="warning">Missing</Tag>) }, { label: 'PEC', value: order.buyer.tax.pecEmail ?? 'None' },
            ]} />
          </Card>
        )}
        {taxes && (
          <Card header="Tax of each line" description="As the channel sent it" headingLevel={3}>
            {taxes.words ? <span className={s.sub}>{taxes.words}</span> : <KeyValue columns={2} phoneColumns={1} labelCase="sentence" items={taxes.lines.map((line) => ({ label: `${line.title} · ${line.sku}`, value: line.tax }))} />}
          </Card>
        )}
        {lines && (
          <Card header="VAT of each line" description="Italy. The invoice takes it" headingLevel={3} padded={false}>
            {lines.lines.map((line) => (
              <Fragment key={line.key}>
              <div className={s.rate}>
                <span><span className={s.name}>{line.title}</span><span className={s.sub}>{[line.sku, line.ids, line.vatWords].filter(Boolean).join(' · ')}</span></span>
                <Select size="sm" touch={narrow} aria-label={`VAT of ${line.title}`} value={line.vat} disabled={!!papers.invoice} onChange={(e) => void setVat(line.key, e.target.value === '' ? null : Number(e.target.value))}>{vatOptions(usualVat).map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}</Select>
                <span className={`${s.name} ${s.right}`}>{line.lineTotal}</span>
              </div>
              {line.vat === '0' && (
                <div className={`${s.rate} ${s.why}`}>
                  <span><span className={s.name}>Why 0 % VAT?</span><span className={s.sub}>The tax office takes no electronic invoice without the reason. Not sure? Ask your accountant.</span></span>
                  <Select size="sm" touch={narrow} aria-label={`Why ${line.title} has 0 % VAT`} value={line.reason} disabled={sent} onChange={(e) => void setVat(line.key, 0, e.target.value || null)}>{REASON_OPTIONS.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}</Select>
                </div>
              )}
              </Fragment>
            ))}
          </Card>
        )}
      </div>
      <div className={s.col}>
        <MoneyCard order={order} />
        {row.money !== undefined && paidOut && (
          <Card header={`What ${row.channelName} paid out`} headingLevel={3}>
            <dl className={s.money}>{paidOut.rows.map((line) => [<dt key={line.label} className={line.total ? s.sum : undefined}>{line.label}</dt>, <dd key={`${line.label} sum`} className={line.total ? s.sum : undefined}>{line.value}</dd>])}</dl>
            {paidOut.transactions.length > 0 && <ul className={`${s.list} ${s.gap}`}>{paidOut.transactions.map((one) => <li key={one.key}><span className={s.grow}><span className={s.sub}>{one.type} · {one.on}</span></span><span className={s.right}>{one.amount}</span></li>)}</ul>}
            <p className={`${s.note} ${s.gap}`}>{paidOut.note}</p>
          </Card>
        )}
        {promo && (
          <Card header="Discounts of the shop" headingLevel={3}>
            <KeyValue labelCase="sentence" items={[
              ...(promo.codes.length ? [{ label: 'Codes', value: promo.codes.map((c: { code: string; off: string | null }) => [c.code, c.off].filter(Boolean).join(' ')).join(', ') }] : []), ...(promo.automatic.length ? [{ label: 'By itself', value: promo.automatic.join(', ') }] : []),
              ...(promo.total ? [{ label: 'Together', value: promo.total }] : []), ...(promo.giftCard ? [{ label: 'Gift card', value: 'Used' }] : []),
            ]} />
          </Card>
        )}
      </div>
      <Modal open={ask} onClose={() => { if (!busy) setAsk(false) }} size="sm" sheet title="Make the invoice?" subtitle="It takes the next number. That cannot be undone."
        footer={<><Button data-autofocus onClick={() => setAsk(false)}>Not yet</Button><Button variant="primary" heldReason={working} onClick={() => void make()}>Make the invoice</Button></>}>
        <p className={s.note}>{company ? 'Look at the tax data and the VAT of each line first.' : 'Look at the VAT of each line first.'} An invoice can only be corrected with a credit note.</p>
      </Modal>
    </div>
  )
}
