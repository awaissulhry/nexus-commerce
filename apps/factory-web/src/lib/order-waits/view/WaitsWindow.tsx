'use client'

import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { ArrowLeftRight, Banknote, CalendarClock, Check, ChevronDown, ChevronRight, ChevronUp, ClipboardList, FileText, History, Hourglass, Image as ImageIcon, MessageSquare, TriangleAlert, Truck } from 'lucide-react'
import { useNarrow } from '@nexus/ui/components'
import { Button, Pill } from '@nexus/ui/primitives'
import { useLocale } from '../../i18n/provider'
import { SectionMark } from '../../record-sections/Kit'
import { WindowShell } from '../../window-shell/view/WindowShell'
import { sinceDay, waitActOf, waitDoorKeyOf, waitFaceOf, type WaitAct, type WaitDoors, type WaitIcon, type WaitsSide } from '../model'
import type { OrderWait, OrderWaits } from '../schema'
import { useWaitsWords } from '../words'
import '../order-waits.css'

export interface WaitsWindowModel {
  readonly open: boolean
  readonly side: WaitsSide
  /** The order by its number in words ("SEED-SO-0107", "Your order 7"). */
  readonly order: string
  readonly subject: string | null
  /** The customer's short name (the office); null on the portal: the other side is "the factory". */
  readonly other: string | null
  readonly waits: OrderWaits | null | undefined
}

export interface WaitsWindowActions {
  readonly onClose: () => void
  /** Each row's own door. The window closes first: one window at a time. */
  readonly doors: WaitDoors
  /** "All changes": the Changes tab (the office), the asks and changes window (the portal); absent: no button. */
  readonly onAllChanges?: () => void
}

const ICON: Readonly<Record<WaitIcon, ReactNode>> = {
  image: <ImageIcon aria-hidden />,
  swap: <ArrowLeftRight aria-hidden />,
  calendar: <CalendarClock aria-hidden />,
  file: <FileText aria-hidden />,
  truck: <Truck aria-hidden />,
  money: <Banknote aria-hidden />,
  task: <ClipboardList aria-hidden />,
  message: <MessageSquare aria-hidden />,
  check: <Check aria-hidden />,
  alert: <TriangleAlert aria-hidden />,
  hourglass: <Hourglass aria-hidden />,
}

/**
 * N14 (owner round 2026-12-17, Session 3; the Owner: "the tasks and the changes for the customer are sort of hidden"; pictures 07–09) —
 * "Things that wait · <order>", ONE window for both doors: what waits for you, each row with its ONE button to the window or page that
 * exists for it (approve, pay, answer, send — never a second form), then, folded on a phone, what waits on the other side. The rows are
 * the server's, in its order; the button in the header, the list's chip and the Changes badge count these same rows.
 */
export function WaitsWindow({ model, actions }: { readonly model: WaitsWindowModel; readonly actions: WaitsWindowActions }) {
  const t = useWaitsWords()
  const locale = useLocale()
  const narrow = useNarrow()
  const [shown, setShown] = useState<boolean | null>(null)
  const { side, waits } = model
  const mine = waits?.forYou ?? []
  const theirs = waits?.onOther ?? []
  const unfolded = shown ?? !narrow
  const go = (act: WaitAct) => () => {
    actions.onClose()
    if (act && 'run' in act) act.run()
  }
  const since = (row: OrderWait) => t('window.since', { day: sinceDay(row.since, locale) })
  const late = (row: OrderWait) => (row.late ? <Pill tone="danger">{t('window.late')}</Pill> : null)
  const otherWords = side === 'portal' ? t('window.onFactory') : model.other ? t('window.on', { name: model.other }) : t('window.onCustomer')
  return (
    <WindowShell
      open={model.open}
      onClose={actions.onClose}
      title={t('window.title', { order: model.order })}
      subtitle={[model.subject, side === 'office' ? model.other : null, t('window.sub')].filter(Boolean).join(' · ')}
      icon={Hourglass}
      tone="yellow"
      size="lg"
      {...(actions.onAllChanges
        ? {
            beside: (
              <Button
                size="sm"
                variant="quiet"
                onClick={() => {
                  actions.onClose()
                  actions.onAllChanges?.()
                }}
              >
                <History size={14} aria-hidden /> {t('window.allChanges')}
              </Button>
            ),
          }
        : {})}
    >
      <div className="fw-ow">
        <section className="fw-ow-group" aria-label={t('window.forYou')}>
          <h3 className="fw-ow-h">
            {t('window.forYou')} <span className={`fw-ow-n${mine.length > 0 ? ' is-mine' : ''}`}>{mine.length}</span>
          </h3>
          {mine.length === 0 ? <p className="fw-ow-quiet">{t('window.nothing')}</p> : null}
          <ul className="fw-ow-list">
            {mine.map((row) => {
              const face = waitFaceOf(row.kind)
              const act = waitActOf(actions.doors, row)
              const words = t(waitDoorKeyOf(side, row.kind))
              return (
                <li key={`${row.kind}:${row.door.id}`} className="fw-ow-row" data-kind={row.kind}>
                  <SectionMark icon={ICON[face.icon]} tone={face.tone} />
                  <span className="fw-ow-t">
                    <strong>{row.label[locale]}</strong>
                    <span className="fw-ow-sub">
                      {since(row)} {late(row)}
                    </span>
                  </span>
                  {act === null ? null : 'href' in act ? (
                    <Button asChild variant="secondary" size="sm" className="fw-ow-go">
                      <Link href={act.href} prefetch={false} onClick={actions.onClose}>
                        {words}
                      </Link>
                    </Button>
                  ) : (
                    <Button variant="secondary" size="sm" className="fw-ow-go" onClick={go(act)}>
                      {words}
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
        {theirs.length > 0 ? (
          <section className="fw-ow-group" aria-label={otherWords}>
            <button type="button" className="fw-ow-fold" aria-expanded={unfolded} onClick={() => setShown(!unfolded)}>
              <span className="fw-ow-fold-t">
                {otherWords} <span className="fw-ow-n">{theirs.length}</span>
              </span>
              <span className="fw-ow-fold-d">
                {unfolded ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />} {t(unfolded ? 'window.fold' : 'window.show')}
              </span>
            </button>
            {unfolded ? (
              <ul className="fw-ow-theirs">
                {theirs.map((row) => {
                  const act = waitActOf(actions.doors, row)
                  const inside = (
                    <>
                      <span className="fw-ow-i">{ICON[waitFaceOf(row.kind).icon]}</span>
                      <span className="fw-ow-t">{row.label[locale]}</span>
                      <span className="fw-ow-sub">
                        {since(row)} {late(row)}
                      </span>
                      {act ? <ChevronRight size={14} aria-hidden className="fw-ow-chev" /> : null}
                    </>
                  )
                  return (
                    <li key={`${row.kind}:${row.door.id}`} data-kind={row.kind}>
                      {act === null ? (
                        <span className="fw-ow-q">{inside}</span>
                      ) : 'href' in act ? (
                        <Link className="fw-ow-q" href={act.href} prefetch={false} onClick={actions.onClose}>
                          {inside}
                        </Link>
                      ) : (
                        <button type="button" className="fw-ow-q" onClick={go(act)}>
                          {inside}
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
            ) : null}
          </section>
        ) : null}
        <p className="fw-ow-quiet fw-ow-same">{t(`window.foot.${side}`)}</p>
      </div>
    </WindowShell>
  )
}
