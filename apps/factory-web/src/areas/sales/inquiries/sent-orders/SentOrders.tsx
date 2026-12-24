'use client'

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Check, ChevronDown, Mail, PauseCircle } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { Menu } from '@nexus/ui/components' // owr-s2-39b step 2: the card head's ONE More (D12)
import { WithMessages } from '../../../../record-panels/i18n'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { useT } from '../../../../lib/i18n/provider'
import { EmptyStart } from '../../../../lib/empty/EmptyStart'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { pictureReader } from '../../../../lib/record-picture/api'
import type { ReadPictures } from '../../../../lib/record-picture/cache'
import { OfficeCard, OfficeFlag, RowCard, RowCards } from '../../../../lib/orders-sheet/view/OfficeCards'
import { readSheet, type SheetRowRead } from '../../orders/list/office-sheet/api'
import { ConfirmOrderWindow } from '../../orders/draft/ConfirmOrderWindow'
import { listIncoming } from '../api'
import { incomingMoreItems, OTHER_KINDS, othersHref, othersOf, sentFactsOf, waitingOf, type OthersWaiting } from './model'
import { customerNameOf } from '../../../../lib/order-cells/customer-name' // owr-s2-39b step 1: the customer's short name (the ONE rule)
import { orderTitleWith } from '../../../../lib/order-cells/order-title' // owr-s2-39b step 1: the ONE "<number> · <subject>" rule

const NS = 'orders-sheet'

/** `others`: what waits beside the sent orders; null: it could not be read, so the card says no number. */
type Read = { readonly status: 'loading' } | { readonly status: 'ready'; readonly rows: readonly SheetRowRead[]; readonly others: OthersWaiting | null } | { readonly status: 'failed' }

/**
 * owb-of-lm1 (LOOK MATCH: prototype office.js officeIncoming, exactly) — Sales › Incoming as the prototype draws it: ONE card
 * "Incoming · n · Every order that a customer sent, in one list." with a card per Sent order (its picture, "number · subject",
 * "customer · n pieces · sent as text / n details still open / all details given", Customer on hold) and its ONE door **Confirm the
 * order…** = THE Confirm window (owb-of5 `ConfirmOrderWindow`; a text order picks its product there). Empty: "Nothing waits for you."
 * The read is the office sheet's (`GET /sales/orders/sheet?life=incoming`, owb-of1 Shape). Today's list of every request (phone
 * calls, mail, prospects, change requests, quotes) stays one press away: "All requests ›" at the card's end (`?all=1`).
 * owr-s2-39b step 2 (look round 7 M-2: "an extra 'All requests ›' in the card head · design none"; prototype office.js officeIncoming
 * draws no act in the card head; the Owner's D12 rule: an act the design has no place for lives in ONE More actions menu, never dropped):
 * "All requests" is the one line of the card head's ONE "More ▾" (`incomingMoreItems`), a real link to `?all=1`.
 *
 * The menu's number is this card's number: the requests and the changes that wait have a line each under the orders, with how many, and it opens
 * exactly those. So nothing that waits is only a number in the menu.
 */
export function SentOrders({ allHref }: { allHref: string }) {
  return (
    <WithMessages namespaces={[NS, 'record-picture']}>
      <Sent allHref={allHref} />
    </WithMessages>
  )
}

function Sent({ allHref }: { allHref: string }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const prefix = companyPrefix(session.company?.code ?? '')
  const manages = session.permissions.includes('orders.manage')
  const listsRequests = session.permissions.includes('sales.inquiries.view')
  const [read, setRead] = useState<Read>({ status: 'loading' })
  const [confirm, setConfirm] = useState<string | null>(null)
  const pictures = useMemo(() => pictureReader(api), [api])
  const load = useCallback(
    (signal?: AbortSignal) =>
      Promise.all([
        readSheet(api, { life: 'incoming', q: '', partyId: null, cursor: null, limit: 100 }, signal),
        listsRequests
          ? listIncoming(api, { tile: 'TO_ANSWER', kinds: OTHER_KINDS }, { limit: 1, signal }).then((answer) => othersOf(answer.kinds), () => null)
          : {},
      ])
        .then(([answer, others]) => !signal?.aborted && setRead({ status: 'ready', rows: answer.rows.filter((row) => row.life === 'SENT'), others }))
        .catch(() => !signal?.aborted && setRead({ status: 'failed' })),
    [api, listsRequests],
  )
  useEffect(() => {
    const control = new AbortController()
    void load(control.signal)
    return () => control.abort()
  }, [load])
  return (
    <SentOrdersView
      read={read}
      loginsHref={session.permissions.includes('partners.view') ? `${prefix}/sales/customers?tab=logins` : null}
      prefix={prefix}
      allHref={allHref}
      pictures={pictures}
      mayConfirm={manages}
      onConfirm={setConfirm}
      window={
        confirm ? (
          <ConfirmOrderWindow
            key={confirm}
            open
            requestId={confirm}
            onClose={() => setConfirm(null)}
            onConfirmed={() => {
              setConfirm(null)
              void load()
            }}
            onUndone={() => void load()}
          />
        ) : null
      }
    />
  )
}

/** The face, drawn from its model (no fetch): the card, its rows, the empty line. */
export function SentOrdersView({ read, prefix, allHref, pictures, mayConfirm, onConfirm, loginsHref = null, window = null }: { read: Read; prefix: string; allHref: string; pictures: ReadPictures | null; mayConfirm: boolean; /** The customers' logins, for who may read them: an empty list leads there. */ loginsHref?: string | null; onConfirm?: (requestId: string) => void; window?: ReactNode }) {
  const t = useT(NS)
  const rows = read.status === 'ready' ? read.rows : []
  const others = read.status === 'ready' ? read.others : {}
  const waiting = OTHER_KINDS.filter((kind) => others?.[kind])
  const pageHref = `${prefix}/sales/incoming`
  return (
    <OfficeCard
      icon={Mail}
      tone="blue"
      title={t('incoming.face.title')}
      count={read.status === 'ready' && others !== null ? waitingOf(rows.length, others) : null}
      sub={t('incoming.face.sub')}
      end={
        <Menu
          align="right"
          label={
            <>
              {t('incoming.face.more')} <ChevronDown size={14} aria-hidden />
            </>
          }
          items={[...incomingMoreItems(allHref, t)]}
          triggerProps={{ 'aria-label': t('incoming.face.moreLabel') }}
        />
      }
    >
      {read.status === 'loading' ? (
        <p className="fw-oc-sub">{t('incoming.face.reading')}</p>
      ) : read.status === 'failed' ? (
        <p className="fw-oc-sub">{t('incoming.face.failed')}</p>
      ) : rows.length === 0 && waiting.length === 0 && others !== null ? (
        <EmptyStart title={t('incoming.face.none')} line={t('incoming.face.noneLine')} press={loginsHref ? { words: t('incoming.face.logins'), href: loginsHref } : null} />
      ) : (
        <RowCards>
          {rows.map((row) => {
            const facts = sentFactsOf(row)
            const number = row.number ?? t('part.noNumber')
            return (
              <RowCard
                key={`${row.kind}:${row.id}`}
                tone="blue"
                picture={<RecordPicture source={row.kind === 'ORDER' ? 'order' : 'portalOrder'} recordId={row.id} number={number} size="board" read={pictures} />}
                href={row.kind === 'REQUEST' ? `${prefix}/sales/orders/new?draft=${encodeURIComponent(row.id)}` : `${prefix}/sales/orders/${encodeURIComponent(row.id)}`}
                // owr-s2-39b step 1 (look round 7 M-2, C-name + No-subject; prototype office.js officeIncoming `${officeNo(o)} · ${o.subject}`,
                // `custOf(o).name`): the title by the ONE rule ("<number> · New order" with no subject), the customer by its SHORT name.
                title={orderTitleWith(number, row.subject)}
                sub={`${customerNameOf(row.party)} · ${t('incoming.face.pieces', { count: row.pieces })} · ${facts.text ? t('incoming.face.textOrder') : facts.open > 0 ? t('incoming.openDetails', { count: facts.open }) : t('incoming.face.allGiven')}`}
                chip={
                  row.customerOnHold ? (
                    <OfficeFlag tone="yellow" icon={PauseCircle}>
                      {t('incoming.onHold')}
                    </OfficeFlag>
                  ) : null
                }
                side={
                  mayConfirm && row.kind === 'REQUEST' && row.may.confirm ? (
                    <Button size="sm" variant="secondary" onClick={() => onConfirm?.(row.id)}>
                      <Check size={14} aria-hidden /> {t('incoming.confirm')}
                    </Button>
                  ) : mayConfirm && row.kind === 'ORDER' && row.may.confirm ? (
                    // owr-s2-4 step 5 (M-2; prototype office.js Incoming: every sent order has "Confirm the order…"): an order the office
                    // typed (SO-) is confirmed by its page's ONE act — the same words lead there.
                    <Button size="sm" variant="secondary" asChild>
                      <Link href={`${prefix}/sales/orders/${encodeURIComponent(row.id)}?confirm=1`}>
                        <Check size={14} aria-hidden /> {t('incoming.confirm')}
                      </Link>
                    </Button>
                  ) : null
                }
              />
            )
          })}
          {waiting.map((kind) => (
            <RowCard key={kind} tone="blue" href={othersHref(pageHref, kind)} plain title={t(`incoming.face.others.${kind}`, { count: others?.[kind] ?? 0 })} sub={t(`incoming.face.othersSub.${kind}`)} />
          ))}
          {others === null ? <RowCard key="others" tone="blue" href={allHref} plain title={t('incoming.face.othersFailed')} /> : null}
        </RowCards>
      )}
      {window}
    </OfficeCard>
  )
}
