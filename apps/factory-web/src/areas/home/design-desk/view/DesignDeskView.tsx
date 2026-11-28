'use client'

import { ArrowLeftRight, ChevronRight, Factory, Hourglass, Image as ImageIcon, Play, Printer, ScanLine, Send, Check, Eye } from 'lucide-react'
import Link from 'next/link'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { Textarea } from '../../../../lib/i18n/ds-parts'
import { formatDateTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import type { ReadPictures } from '../../../../lib/record-picture/cache'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { OfficeCard, OfficeEmpty, OfficeFlag, OfficeTiles, RowCard, RowCards, type OfficeTone } from '../../../../lib/orders-sheet/view/OfficeCards'
import { PlaceScanCodeWindow } from '../../../sales/orders/record/print/PlaceScanCodeWindow'
import { PrintStartWindow } from '../../../sales/orders/record/print/PrintStartWindow'
import type { DeskRead } from '../api'
import { changeAsked, deskAnchorOf, deskHrefOf, deskTilesOf, placedOf, waitsForApproval, type DeskSection, type DeskTileKey } from '../model'
import './design-desk.css'

/** The page's own words (messages/<locale>/design-desk.json). */
export const DESK_NS = 'design-desk'

export interface DesignDeskModel {
  readonly prefix: string
  readonly companyId: string | null
  /** The read: loading, failed (its words) or ready. */
  readonly read: { readonly status: 'loading' } | { readonly status: 'failed'; readonly problem: string } | { readonly status: 'ready'; readonly value: DeskRead }
  readonly pictures: ReadPictures | null
  /** Place the scan code… (production.print.start, or the designer on his orders). */
  readonly mayPlace: boolean
  /** I take it / Done — tell the worker (production.calls.answer). */
  readonly mayAnswer: boolean
  /** owb-of-lm1: Print and start the work… (production.print.start; the owner's yes for a designer): the tile, the button, the words. */
  readonly mayPrint?: boolean
  /** The ask being answered: its words, a write running, a refusal. */
  readonly answer: { readonly callId: string; readonly words: string; readonly busy: boolean; readonly failed: string | null } | null
  /** An ask being taken (its id), a refusal of the last take. */
  readonly taking: string | null
  readonly problem: string | null
  /** Place the scan code… open on this order. */
  readonly place: string | null
  /** owb-of-lm1: Print and start the work… open on this order. */
  readonly print?: string | null
}

export interface DesignDeskActions {
  onRetry?: () => void
  onTake?: (callId: string) => void
  onAnswerOpen?: (callId: string) => void
  onAnswerWords?: (words: string) => void
  onAnswerSend?: () => void
  onAnswerClose?: () => void
  onPlace?: (orderId: string | null) => void
  /** owb-of-lm1: Print and start the work… open on this order (S3's window). */
  onPrint?: (orderId: string | null) => void
}

const TILE_ICON: Readonly<Record<DeskTileKey, typeof Factory>> = { floor: Factory, asked: ImageIcon, change: ArrowLeftRight, approvals: Hourglass, codes: ScanLine, print: Printer }
const TILE_TONE: Readonly<Record<DeskTileKey, OfficeTone>> = { floor: 'red', asked: 'pink', change: 'orange', approvals: 'blue', codes: 'violet', print: 'cyan' }

/**
 * owb-of7 step 1, re-faced in owb-of-lm1 (LOOK MATCH: prototype office.js designDesk, exactly) — the Design desk, the designer's first
 * page: the counter tiles FIRST (The floor asks you · Asked for graphics help · A change is asked · Waits for approval · Place the scan
 * code [· Ready for the print]; each a button to its section), the note "Your work: …", then four cards in the prototype's order: The
 * floor asks you (I take it → Done — tell the worker, S5's call acts) · Asked for graphics help (the asked orders, and the designs the
 * customer wants changed; "Send the design for approval" leads to the order, where the band sends it) · Waits for approval · Place the
 * scan code ("n of m placed", Place the scan code… = S3's window; Print and start the work… for one who prints). Row cards with the
 * order's picture; an empty card says it calmly. OUT (LM.md): the Chat button (two-way chat) and Mockup (no viewer part on this page).
 * No price anywhere. Draws its model; fetches nothing.
 */
export function DesignDeskView({ model, actions }: { model: DesignDeskModel; actions?: DesignDeskActions }) {
  const t = useT(DESK_NS)
  const locale = useLocale()
  const when = (value: string) => formatDateTime(value, { locale })
  if (model.read.status === 'loading') return <Skeleton height={120} />
  if (model.read.status === 'failed')
    return (
      <Banner
        tone="danger"
        title={model.read.problem}
        action={
          <Button size="sm" onClick={() => actions?.onRetry?.()}>
            {t('retry')}
          </Button>
        }
      />
    )
  const read = model.read.value
  const prints = model.mayPrint === true
  const go = (section: DeskSection) => document.getElementById(deskAnchorOf(section))?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  const picture = (id: string, number: string, source: 'order' | 'portalOrder' = 'order') => <RecordPicture source={source} recordId={id} number={number} size="board" read={model.pictures} />
  const subjectOf = (subject: string | null) => subject ?? t('asked.noSubject')
  const changes = read.approvals.filter((row) => changeAsked(row.state))
  const waiting = read.approvals.filter((row) => waitsForApproval(row.state))
  const orderHref = (orderId: string) => `${model.prefix}/sales/orders/${encodeURIComponent(orderId)}`
  const sendDoor = (orderId: string) => (
    <Link className="nds-btn sm" href={orderHref(orderId)}>
      <Send size={14} aria-hidden />
      <span>{t('design.send')}</span>
      <ChevronRight size={14} aria-hidden />
    </Link>
  )
  const helped = read.asked.length + changes.length
  return (
    <div className="fw-desk">
      <OfficeTiles
        label={t('tileTip')}
        tiles={deskTilesOf(read, prints).map((tile) => ({ key: tile.key, count: tile.count, label: t(`tile.${tile.key}`), icon: TILE_ICON[tile.key], tone: TILE_TONE[tile.key], title: t('tileTip'), onClick: () => go(tile.to) }))}
      />
      <Banner tone="info" icon={<ImageIcon size={18} aria-hidden />} title={t('intro.lead')}>
        {`${t('intro.body')} ${prints ? t('intro.production') : t('intro.noProduction')}`}
      </Banner>
      {model.problem ? <Banner tone="danger" title={model.problem} /> : null}

      <OfficeCard id={deskAnchorOf('floor')} icon={Factory} tone="red" quiet={read.floor.length === 0} title={t('floor.title')} count={read.floor.length} sub={t('floor.sub')}>
        {read.floor.length === 0 ? (
          <OfficeEmpty>{t('floor.none')}</OfficeEmpty>
        ) : (
          <RowCards>
            {read.floor.map((row) => (
              <RowCard
                key={row.callId}
                tone={row.state === 'ASKED' ? 'red' : 'blue'}
                title={
                  <span className="fw-desk-what">
                    <Eye size={14} aria-hidden /> {row.what}
                  </span>
                }
                sub={`${row.orderNumber ? `${row.orderNumber} · ` : ''}${when(row.since)}`}
                chip={
                  <OfficeFlag tone={row.state === 'ASKED' ? 'yellow' : 'blue'} icon={row.state === 'ASKED' ? Hourglass : Play}>
                    {t(`floor.state.${row.state}`)}
                  </OfficeFlag>
                }
              >
                {model.mayAnswer ? (
                  <>
                    {row.state === 'ASKED' ? (
                      <Button size="sm" variant="secondary" heldReason={model.taking ? t('busy') : null} onClick={() => actions?.onTake?.(row.callId)}>
                        <Play size={14} aria-hidden /> {t('floor.take')}
                      </Button>
                    ) : null}
                    <Button size="sm" variant="secondary" onClick={() => actions?.onAnswerOpen?.(row.callId)}>
                      <Check size={14} aria-hidden /> {t('floor.done')}
                    </Button>
                  </>
                ) : null}
              </RowCard>
            ))}
          </RowCards>
        )}
      </OfficeCard>

      <OfficeCard id={deskAnchorOf('asked')} icon={ImageIcon} tone="pink" quiet={helped === 0} title={t('asked.title')} count={helped}>
        {helped === 0 ? (
          <OfficeEmpty>{t('asked.none')}</OfficeEmpty>
        ) : (
          <RowCards>
            {read.asked.map((row) => (
              <RowCard
                key={`${row.kind}:${row.id}`}
                tone="pink"
                picture={picture(row.id, row.number ?? t('asked.newOrder'), row.kind === 'ORDER' ? 'order' : 'portalOrder')}
                href={deskHrefOf(model.prefix, row)}
                title={`${row.number ?? t('asked.newOrder')} · ${subjectOf(row.subject)}`}
                sub={`${row.party.name} · ${t(`why.${row.why}`)} · ${t('since', { date: when(row.since) })}`}
                chip={
                  <OfficeFlag tone="pink" icon={ImageIcon}>
                    {t('design.help')}
                  </OfficeFlag>
                }
              >
                {row.kind === 'ORDER' ? sendDoor(row.id) : null}
              </RowCard>
            ))}
            {changes.map((row) => (
              <RowCard
                key={row.approvalId}
                tone="orange"
                picture={picture(row.orderId, row.number)}
                href={orderHref(row.orderId)}
                title={`${row.number} · ${subjectOf(row.subject)}`}
                sub={`${t(`kind.${row.kind}`)} · ${t('sent', { date: when(row.sentAt) })}`}
                chip={
                  <OfficeFlag tone="orange" icon={ArrowLeftRight}>
                    {t('design.change')}
                  </OfficeFlag>
                }
              >
                {sendDoor(row.orderId)}
              </RowCard>
            ))}
          </RowCards>
        )}
      </OfficeCard>

      <OfficeCard id={deskAnchorOf('approvals')} icon={Hourglass} tone="blue" quiet={waiting.length === 0} title={t('approvals.title')} count={waiting.length} sub={t('approvals.sub')}>
        {waiting.length === 0 ? (
          <OfficeEmpty>{t('approvals.none')}</OfficeEmpty>
        ) : (
          <RowCards>
            {waiting.map((row) => (
              <RowCard
                key={row.approvalId}
                tone="blue"
                picture={picture(row.orderId, row.number)}
                href={`${orderHref(row.orderId)}?tab=changes#confirmation`}
                title={`${row.number} · ${subjectOf(row.subject)}`}
                sub={`${t(`kind.${row.kind}`)} · ${t('sent', { date: when(row.sentAt) })}`}
                chip={
                  <OfficeFlag tone="blue" icon={Hourglass}>
                    {t('design.waiting')}
                  </OfficeFlag>
                }
              />
            ))}
          </RowCards>
        )}
      </OfficeCard>

      <OfficeCard id={deskAnchorOf('codes')} icon={ScanLine} tone="violet" quiet={!read.codes || read.codes.length === 0} title={t('codes.title')} count={read.codes ? read.codes.length : null} sub={t('codes.sub')}>
        {read.codes === null ? (
          <OfficeEmpty>{t('codes.notYet')}</OfficeEmpty>
        ) : read.codes.length === 0 ? (
          <OfficeEmpty>{t('codes.none')}</OfficeEmpty>
        ) : (
          <RowCards>
            {read.codes.map((row) => {
              const placed = placedOf(row)
              return (
                <RowCard key={row.orderId} tone="violet" picture={picture(row.orderId, row.number)} href={orderHref(row.orderId)} title={`${row.number} · ${subjectOf(row.subject)}`}>
                  <OfficeFlag tone={placed.done ? 'emerald' : 'yellow'} icon={placed.done ? Check : ScanLine}>
                    {t('codes.placed', { placed: placed.placed, pages: placed.pages })}
                  </OfficeFlag>
                  {model.mayPlace ? (
                    <Button size="sm" variant="secondary" onClick={() => actions?.onPlace?.(row.orderId)}>
                      <ScanLine size={14} aria-hidden /> {t('codes.place')}
                    </Button>
                  ) : null}
                  {prints ? (
                    <Button size="sm" variant="secondary" onClick={() => actions?.onPrint?.(row.orderId)}>
                      <Printer size={14} aria-hidden /> {t('codes.print')}
                    </Button>
                  ) : null}
                </RowCard>
              )
            })}
          </RowCards>
        )}
      </OfficeCard>

      {/* Done — tell the worker: one line the worker reads ("An answer for you"), if you want. */}
      <WindowShell
        open={model.answer !== null}
        onClose={() => actions?.onAnswerClose?.()}
        title={t('floor.window')}
        act={model.answer ? { words: t('floor.send'), onAct: () => actions?.onAnswerSend?.(), busy: model.answer.busy } : null}
        closeHeld={model.answer?.busy ? t('busy') : null}
      >
        {model.answer?.failed ? <Banner tone="danger" title={model.answer.failed} /> : null}
        <Field label={t('floor.words')} hint={t('floor.wordsHint')}>
          <Textarea value={model.answer?.words ?? ''} rows={3} maxLength={500} onChange={(event) => actions?.onAnswerWords?.(event.target.value)} />
        </Field>
      </WindowShell>
      {/* S3's windows (the base's stubs, L10): where the scan code sits on each design page · Print and start the work. */}
      {model.companyId ? <PlaceScanCodeWindow open={model.place !== null} onClose={() => actions?.onPlace?.(null)} companyId={model.companyId} orderId={model.place ?? ''} /> : null}
      {model.companyId && prints ? <PrintStartWindow open={(model.print ?? null) !== null} onClose={() => actions?.onPrint?.(null)} companyId={model.companyId} orderId={model.print ?? ''} /> : null}
    </div>
  )
}
