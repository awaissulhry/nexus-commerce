'use client'

/**
 * ISR v2 IN-14 — the supplier report over the Problems page (board I38): what the PDF says, before it is downloaded.
 *
 *   Supplier report · Expected from PO-2026-0412
 *   Dongguan Riders Gear Co. · 2 open problems · €127.50 to claim
 *   ┌ Supplier report · issued 14 Dec 2026 ────────────────┐   What goes in
 *   │ Dongguan Riders Gear Co.                             │   Every problem on this shipment, open and closed.
 *   │ PO-2026-0412 · Expected from PO-2026-0412            │   One PDF per shipment.
 *   │ Arrived 9 Dec at IT-MAIN: 56 of 60 units received.   │   Language  [Theirs | English | Italiano]
 *   │ Reason · SKU · What · Expected → found · Amount · St │   Send      [Write to the supplier] → the order's messages
 *   │ To claim €127.50                                     │
 *   └──────────────────────────────────────────────────────┘                     Close · Download PDF
 *
 * The PDF is the server's (GET …/inbound/:id/discrepancies/report.pdf), read here so a failure shows (I39 "PDF failed").
 */
import { useCallback, useEffect, useState } from 'react'
import { Download, Mail } from 'lucide-react'
import { Banner, Modal, SummaryTable, useNarrow } from '@/design-system/components'
import { Button, Pill, SegmentedControl, Skeleton } from '@/design-system/primitives'
import { useMayOpen } from '@/lib/auth/use-may-open'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { dayWords } from '../../_lib/whenWords'
import { readErrorOf } from '../_arrivals/arrivalsExtras'
import { euros } from './problemsModel'
import { MAIL_WITHOUT_PDF, pdfFailedWords, reportOf, supplierMail, type ReportShipment } from './reportModel'
import s from './problems.module.css'

const COLUMNS = ['Reason', 'SKU', 'What', 'Expected → found', 'Amount', 'Status'] as const
const ALIGN = [undefined, undefined, undefined, undefined, 'right', undefined] as const
const WIDTHS = ['12%', '20%', '22%', '16%', '12%', '18%'] as const
/** "Theirs" is what the supplier is set to (Buying › Suppliers). */
const LANGUAGES = [
  { value: 'theirs', label: 'Theirs' },
  { value: 'en', label: 'English' },
  { value: 'it', label: 'Italiano' },
]

export function SupplierReport({ shipmentId, supplierName, onClose }: { shipmentId: string; supplierName?: string | null; onClose: () => void }) {
  const narrow = useNarrow()
  const mayOpen = useMayOpen()
  const [ship, setShip] = useState<ReportShipment | null>(null)
  const [readFailed, setReadFailed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [pdfFailed, setPdfFailed] = useState<string | null>(null)
  const [tries, setTries] = useState(0)
  const [language, setLanguage] = useState('theirs')

  useEffect(() => {
    let live = true
    setReadFailed(null)
    fetch(`${getBackendUrl()}/api/fulfillment/inbound/${encodeURIComponent(shipmentId)}`, { cache: 'no-store' })
      .then(async (res) => {
        if (!live) return
        if (!res.ok) { setReadFailed(readErrorOf(`HTTP ${res.status}`)?.words ?? 'Nexus did not answer.'); return }
        setShip((await res.json()) as ReportShipment)
      })
      .catch(() => { if (live) setReadFailed('Nexus did not answer.') })
    return () => { live = false }
  }, [shipmentId, tries])

  const report = ship ? reportOf(ship, Date.now(), supplierName) : null
  const mail = ship ? supplierMail(ship, mayOpen) : null

  const download = useCallback(async () => {
    if (!report || busy) return
    setBusy(true)
    setPdfFailed(null)
    try {
      const res = await fetch(`${getBackendUrl()}${report.pdfPath}${language === 'theirs' ? '' : `?language=${language}`}`, { cache: 'no-store' })
      if (!res.ok) { setPdfFailed(pdfFailedWords(res.status)); return }
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = report.fileName
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch {
      setPdfFailed(pdfFailedWords(null))
    } finally {
      setBusy(false)
    }
  }, [report, busy, language])

  const rows = report
    ? [
        ...report.rows.map((r) => ({
          id: r.id,
          tone: r.open ? undefined : ('muted' as const),
          cells: [
            r.reason,
            <span key="sku" className={s.sku}>{r.sku}</span>,
            r.what,
            r.change,
            <span key="amount" className={s.money}><b>{r.amount}</b>{r.original && <span className="nds-summary-sub">{r.original}</span>}</span>,
            <Pill key="status" tone={r.status.tone} dot size="sm">{r.status.word}</Pill>,
          ],
        })),
        { id: 'claim', tone: 'total' as const, cells: ['To claim', '', '', '', <b key="claim">{report.claimCents == null ? '—' : euros(report.claimCents)}</b>, ''] },
      ]
    : []

  return (
    <Modal
      open
      onClose={onClose}
      size="xxl"
      title={report ? `Supplier report · ${report.name}` : 'Supplier report'}
      subtitle={report ? report.subtitle : readFailed ? 'Not read' : 'Reading the shipment…'}
      footer={(
        <>
          <Button touch={narrow} onClick={onClose}>Close</Button>
          <Button touch={narrow} variant="primary" onClick={() => void download()} heldReason={!report ? 'Reading the shipment…' : busy ? 'Making the PDF…' : null}>
            <Download size={14} aria-hidden /> Download PDF
          </Button>
        </>
      )}
    >
      <div className={s.report}>
        <div className={s.reportPaper}>
          {pdfFailed && (
            <Banner tone="danger" title="The report could not be made" action={<Button size="sm" variant="secondary" onClick={() => void download()} heldReason={busy ? 'Making the PDF…' : null}>Try again</Button>}>
              {pdfFailed}
            </Banner>
          )}
          {readFailed ? (
            <Banner tone="danger" title="The shipment could not be read" action={<Button size="sm" variant="secondary" onClick={() => setTries((n) => n + 1)}>Try again</Button>}>
              {readFailed} Nothing was changed.
            </Banner>
          ) : !report || !ship ? (
            <div className={s.dialog} aria-busy="true"><Skeleton height={18} width="40%" /><Skeleton height={14} width="70%" /><Skeleton height={120} /></div>
          ) : (
            <>
              <p className={s.reportHead}><b>Supplier report</b><span className={s.muted}>issued {dayWords(Date.now()).replace(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) /, '')}</span></p>
              <p className={s.reportTo}><b>{report.supplier}</b><span className={s.muted}>{report.poLine}</span></p>
              <p className={s.reportText}>{report.arrived}</p>
              {report.rows.length === 0
                ? <p className={s.info}>No problem on this shipment. The PDF says so.</p>
                : <SummaryTable label="Problems on this shipment" columns={COLUMNS} rows={rows} align={ALIGN} widths={WIDTHS} stackOnPhone />}
              <p className={s.muted}>Please reply with a credit note or a replacement plan.</p>
            </>
          )}
        </div>
        <div className={s.reportSide}>
          <p className={s.barHead}>What goes in</p>
          <p className={s.reportText}>Every problem on this shipment, open and closed. One PDF per shipment. Photos stay on the problems in Nexus: the PDF does not carry them yet.</p>
          <p className={s.barHead}>Language</p>
          <SegmentedControl ariaLabel="Language of the report" size="sm" value={language} options={LANGUAGES} onChange={setLanguage} />
          <p className={s.barHead}>Send</p>
          {mail?.href
            ? <Button size="sm" touch={narrow} asChild><Link href={mail.href}><Mail size={13} aria-hidden /> Write to the supplier</Link></Button>
            : <Button size="sm" touch={narrow} heldReason={mail?.held ?? 'Reading the shipment…'}><Mail size={13} aria-hidden /> Write to the supplier</Button>}
          <p className={s.muted}>{mail?.held ?? MAIL_WITHOUT_PDF}</p>
        </div>
      </div>
    </Modal>
  )
}
