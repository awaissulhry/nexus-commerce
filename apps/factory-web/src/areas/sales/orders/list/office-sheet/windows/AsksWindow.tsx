'use client'

import { useEffect, useState } from 'react'
import { ArrowRight, ArrowRightLeft, Check, CircleCheck, X } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { Banner } from '@nexus/ui/components'
import { Modal, Textarea } from '../../../../../../lib/i18n/ds-parts'
import { useOfficeApi } from '../../../../../../lib/session/context'
import { useLocale, useT } from '../../../../../../lib/i18n/provider'
import { formatDateTime } from '../../../../../../lib/i18n/format'
import { useCellWords } from '../../../../../../lib/order-cells/words'
import type { SheetPictures } from '../../../../../../lib/orders-sheet/pictures'
import { RecordPicture } from '../../../../../../lib/record-picture/view/RecordPicture'
import { orderTitleWith } from '../../../../../../lib/order-cells/order-title' // owr-s2-39a step 1: the ONE "<number> · <subject>" rule
import { addressesNow, type AddressShown } from '@nexus/factory-domain/parties/address-approval'
import { addressesNamed, unreadAddressesOf } from '../../../draft/new-addresses'
import { NewAddresses } from '../../../draft/view/NewAddresses'
import { acceptSales, listOrderRequests, refuseRequest, type BrandRequest } from '../../../../../home/approvals/requests/api'
import type { SheetRowRead } from '../api'
import { askAnswerOf, askEntriesOf, type AskEntry } from '../asks'
import { customerNameOf, NS } from '../map'
import { useReadFirst } from '../../../../../../lib/read-first/read-first'
import { refusalWordsOf } from '../use-office-sheet'

/**
 * owb-of3 step 4 — the window "The customer asks n changes" (the chip "n to answer"): each ask with from → to, who asked and when;
 * No (with the words the customer reads) · Yes, change it — today's change-request answers. "Every ask is answered." when none is left.
 * owr-s2-14: the factory Modal (lib/i18n/ds-parts) with the design's head tile — `prototype/js/sheet.js:277` modalShell('The customer
 * asks for a change') → `ui.js:282` M_ICON /ask|chang/ = swap, blue (lucide ArrowRightLeft).
 * owr-s2-24 (look W-14a; `prototype/js/sheet.js:277` modalShell(…, true) → `ui.js:285` `.modal.wide`): the design's window — 860 wide
 * (owr-b-18's `width`), "The customer asks for a change" with no line under it; the body opens with the order (its picture 64 · "<number>
 * · <subject>" · "<customer> · <its life>. Nothing changes before your answer."), each ask with the design's swap (or ✕ for a cancel),
 * No (✕) · Yes, change it (✓); the foot's Close is plain (`btn({ act:'closeModal', label:'Close' })`, not the primary).
 */
export function AsksWindow({ row, pictures, onClose, onDone }: { row: SheetRowRead; pictures: SheetPictures; onClose: () => void; onDone: (words: string | null) => void }) {
  const api = useOfficeApi()
  const t = useT(NS)
  const locale = useLocale()
  const cells = useCellWords()
  const [requests, setRequests] = useState<readonly BrandRequest[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set())
  const [saying, setSaying] = useState<string | null>(null)
  const [words, setWords] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [unread, setUnread] = useState<Readonly<Record<string, readonly AddressShown[]>>>({})
  const addressesOf = (entry: AskEntry) => addressesNow(entry.request?.newAddresses ?? [], unread[entry.ask.requestId] ?? [])

  useEffect(() => {
    const control = new AbortController()
    listOrderRequests(api, row.id, control.signal)
      .then(setRequests)
      .catch((error: unknown) => {
        if (!control.signal.aborted) {
          setRequests([])
          setProblem(refusalWordsOf(error, t))
        }
      })
    return () => control.abort()
  }, [api, row.id, t])

  const entries = askEntriesOf(row, requests ?? []).filter((entry) => !answered.has(entry.ask.requestId))
  // One answered, the next ask moves into its place, under the same finger: the asks take an answer once they stand there for a moment. So does an ask
  // that shows a new address after a "Yes": a second press right behind the first is no yes to what nobody read.
  const { waits } = useReadFirst(requests === null ? null : entries.map((entry) => `${entry.ask.requestId}:${JSON.stringify(unread[entry.ask.requestId] ?? [])}`).join())
  const answer = async (entry: AskEntry, yes: boolean) => {
    const plan = askAnswerOf(entry, yes, words)
    if (plan.call === 'none') {
      setProblem(t(plan.why === 'noWords' ? 'office.asks.needWords' : 'office.asks.notRead'))
      return
    }
    setBusy(entry.ask.requestId)
    setProblem(null)
    try {
      if (plan.call === 'accept') await acceptSales(api, plan.requestId, { ...plan.body, ...addressesNamed(addressesOf(entry)) })
      else await refuseRequest(api, plan.request, plan.body)
      setAnswered((current) => new Set([...current, entry.ask.requestId]))
      setSaying(null)
      setWords('')
    } catch (error) {
      // A new delivery address nobody read, or one that changed since: it stands at its ask now, and the next Yes is the yes to it.
      const named = unreadAddressesOf(error)
      if (named.length > 0) setUnread((now) => ({ ...now, [entry.ask.requestId]: named }))
      else setProblem(refusalWordsOf(error, t))
    } finally {
      setBusy(null)
    }
  }
  const close = () => (answered.size > 0 ? onDone(t('office.asks.done', { count: answered.size })) : onClose())
  // owr-s2-39a step 1 (look round 7 W-14a "No-subject"; P/sheet.js:277 + rec.js:80 `${officeNo(o)} · ${o.subject || 'New order'}`): the order
  // line through the ONE rule — "SEED-SO-0002 · New order", never "No subject yet" (the sheet windows' ONE word, `office.review.newOrder`).
  const named = orderTitleWith(row.number ?? t('part.noNumber'), row.subject)
  // owr-s2-37b (look round 6, C-name; prototype sheet.js:277 `custOf(o).name`): the customer by its short name
  const customer = customerNameOf(row.party)

  return (
    <Modal
      open
      onClose={close}
      size="md"
      width={860}
      icon={ArrowRightLeft}
      tone="blue"
      title={t('office.asks.title')}
      footer={<Button onClick={close}>{t('office.close')}</Button>}
    >
      <div className="fw-osp-asks-order">
        <RecordPicture source={pictures.sourceOf(row)} recordId={row.id} number={row.number ?? t('part.noNumber')} size="board" read={pictures.read} />
        <div className="fw-osp-asks-order-txt">
          <p className="fw-osp-strong fw-osp-big">{named}</p>
          <p className="fw-osp-muted">{t('office.asks.orderLine', { customer, life: cells.life(`life.${row.life}`) })}</p>
        </div>
      </div>
      {problem && <Banner tone="danger" title={problem} />}
      {requests === null ? (
        <p className="fw-osp-muted">{t('office.reading')}</p>
      ) : entries.length === 0 ? (
        <p className="fw-osp-done">
          <CircleCheck size={16} aria-hidden /> {t('office.asks.none')}
        </p>
      ) : (
        <ul className="fw-osp-asks">
          {entries.map((entry) => (
            <li key={entry.ask.requestId} className="fw-osp-ask">
              <span className="fw-osp-ask-icon" aria-hidden>
                {entry.ask.column === 'cancel' ? <X size={16} /> : <ArrowRightLeft size={16} />}
              </span>
              <div className="fw-osp-ask-body">
                <p className="fw-osp-strong">{entry.ask.column === 'cancel' ? t('office.asks.cancel') : t('office.asks.what', { column: t(`office.asks.column.${entry.ask.column}`), seq: entry.seq })}</p>
                <p className="fw-osp-fromto">
                  <span className="fw-osp-from">{entry.ask.from}</span>
                  <ArrowRight size={14} aria-label={t('office.asks.to')} />
                  <span className="fw-osp-to">{entry.ask.to}</span>
                </p>
                {entry.request && <p className="fw-osp-muted">{t('office.asks.by', { who: entry.request.askedBy ?? customer, when: formatDateTime(entry.request.askedAt, { locale }) })}</p>}
                {addressesOf(entry).length > 0 && saying !== entry.ask.requestId ? <NewAddresses addresses={addressesOf(entry)} asked={(unread[entry.ask.requestId] ?? []).length > 0} /> : null}
                {saying === entry.ask.requestId && (
                  <Textarea value={words} autoFocus onChange={(event) => setWords(event.target.value)} rows={2} aria-label={t('office.asks.noWords')} placeholder={t('office.asks.noWords')} />
                )}
              </div>
              <span className="fw-osp-ask-acts">
                {saying === entry.ask.requestId ? (
                  <Button size="sm" disabled={busy !== null || waits} onClick={() => void answer(entry, false)}>
                    {t('office.asks.sendNo')}
                  </Button>
                ) : (
                  <Button size="sm" disabled={busy !== null || waits} onClick={() => { setSaying(entry.ask.requestId); setWords('') }}>
                    <X size={14} aria-hidden /> {t('office.asks.no')}
                  </Button>
                )}
                <Button size="sm" variant="primary" disabled={busy !== null || waits || !entry.request} onClick={() => void answer(entry, true)}>
                  <Check size={14} aria-hidden /> {t('office.asks.yes')}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}
