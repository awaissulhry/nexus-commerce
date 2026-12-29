'use client'

import { CalendarDays, ChevronLeft, ChevronRight, CircleAlert, FileWarning, Hourglass, List, Package, PackageCheck, Pause, Printer, UserRound } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import type { DepartmentTone } from '../../../../../lib/department/model'
import { departmentToneClass } from '../../../../../lib/department/model'
import type { Translate } from '../../../../../lib/i18n/messages'
import { useT } from '../../../../../lib/i18n/provider'
import { HomeSection } from '../../../../basket/home/view/HomeSection'
import { ToneFlag } from '../../../../basket/parts'
import { isSizeCode, SizeChip } from '../../../../basket/check/SizeChip'
import type { Boxes, BoxRow } from '../api'
import { dayWord } from '../model'
import { BOX_NS, boxLine, OnlyNamedBox, PiecePic, shortDay } from './parts'
import { sized } from '../../../../../lib/size'
import './box.css'

/**
 * "Boxes to pack": first on the packer's home, above the baskets. The first box that can be packed is a card with its pieces and one button;
 * every other one is a row with the one thing that matters (somebody packs it, a paper is missing, a piece waits, it is on hold). Under
 * them the boxes that are packed and wait for the driver. View only: a tap opens the box.
 */
export function BoxesPart({ boxes, tone, rtl, now, onOpen }: { readonly boxes: Boxes; readonly tone: DepartmentTone | null; readonly rtl: boolean; readonly now: number; readonly onOpen: (row: BoxRow) => void }) {
  const t = useT(BOX_NS)
  const first = boxes.toPack.find((row) => row.hold === null && (row.packer === null || row.packer.mine)) ?? null
  const rest = boxes.toPack.filter((row) => row !== first)
  return (
    <>
      {boxes.toPack.length > 0 ? (
        <HomeSection id="fw-px-boxes" words={t('home.title')} count={boxes.toPack.length} tone={tone}>
          {first ? <FirstBox row={first} today={boxes.today} t={t} now={now} onOpen={() => onOpen(first)} /> : null}
          {rest.length > 0 ? (
            <ul className="fw-bkc-list fw-px-boxlist" aria-label={t('home.title')}>
              {rest.map((row) => (
                <li key={row.shipmentId}>
                  <BoxLine row={row} today={boxes.today} t={t} now={now} rtl={rtl} onOpen={() => onOpen(row)} />
                </li>
              ))}
            </ul>
          ) : null}
          {boxes.more ? <p className="fw-floor-muted">{t('home.manyMore')}</p> : null}
        </HomeSection>
      ) : null}
      {boxes.packed.length > 0 ? (
        <HomeSection id="fw-px-packed" words={t('home.packedHead')} count={boxes.packed.length} tone="cyan">
          <ul className="fw-bkc-list fw-px-boxlist" aria-label={t('home.packedHead')}>
            {boxes.packed.map((row) => (
              <li key={row.shipmentId}>
                <BoxLine row={row} today={boxes.today} t={t} now={now} rtl={rtl} onOpen={() => onOpen(row)} />
              </li>
            ))}
          </ul>
        </HomeSection>
      ) : null}
    </>
  )
}

/** The first page of a device that stands nowhere: how many boxes wait, the first few with one tap into each, and the way to all of them. */
export function BoxesWait({ boxes, rtl, now, onOpen, onAll }: { readonly boxes: Boxes; readonly rtl: boolean; readonly now: number; readonly onOpen: (shipmentId: string) => void; readonly onAll: () => void }) {
  const t = useT(BOX_NS)
  const words = t('home.wait', { count: boxes.waiting })
  return (
    <section className="fw-px-wait" aria-label={words}>
      <h2 className="fw-floor-section-title">{words}</h2>
      <ul className="fw-bkc-list fw-px-boxlist">
        {boxes.toPack.map((row) => (
          <li key={row.shipmentId}>
            <BoxLine row={row} today={boxes.today} t={t} now={now} rtl={rtl} onOpen={() => onOpen(row.shipmentId)} />
          </li>
        ))}
      </ul>
      {boxes.waiting > boxes.toPack.length ? (
        <FloorButton size="md" variant="secondary" block icon={<List />} onClick={onAll}>
          {t('home.waitAll', { count: boxes.waiting })}
        </FloorButton>
      ) : null}
    </section>
  )
}

function DayFlag({ row, today, t }: { readonly row: BoxRow; readonly today: string; readonly t: Translate }) {
  const word = dayWord(row.day, today)
  if (word === 'none') return null
  return (
    <ToneFlag tone={word === 'late' ? 'red' : word === 'today' ? 'orange' : 'slate'} icon={<CalendarDays />}>
      {word === 'today' ? t('day.today') : word === 'late' ? t('day.late', { day: shortDay(row.day!) }) : shortDay(row.day!)}
    </ToneFlag>
  )
}

/** The one thing to know before the box is opened. */
/** What holds the box, and beside it a label that has to print: such a box would leave with none, or with an old address on it. Its page has the button. */
function StateFlagOf({ row, t }: { readonly row: BoxRow; readonly t: Translate }) {
  return (
    <>
      <HoldsOf row={row} t={t} />
      {row.labelsDue.length > 0 ? (
        <ToneFlag tone="red" icon={<Printer />}>
          {t('home.labelsDue', { count: row.labelsDue.length, boxes: row.labelsDue.join(', ') })}
        </ToneFlag>
      ) : null}
    </>
  )
}

function HoldsOf({ row, t }: { readonly row: BoxRow; readonly t: Translate }) {
  if (row.hold) {
    return (
      <ToneFlag tone="red" icon={<Pause />}>
        {t('home.hold')}
      </ToneFlag>
    )
  }
  if (row.packer && !row.packer.mine) {
    return (
      <ToneFlag tone="slate" icon={<UserRound />}>
        {row.packer.name ? t('home.packs', { name: row.packer.name }) : t('home.packsHidden')}
      </ToneFlag>
    )
  }
  if (row.paper) {
    return (
      <ToneFlag tone="red" icon={<FileWarning />}>
        {row.status === 'DRAFT' && row.packed >= row.pieces
          ? row.paper.asked
            ? t('home.paperAsked', { name: row.paper.asked })
            : row.paper.who
            ? t('home.paperWaits', { name: row.paper.who.name })
            : t('home.paperWaitsOffice')
          : row.paper.who
            ? t('home.paper', { name: row.paper.who.name })
            : t('home.paperOffice')}
      </ToneFlag>
    )
  }
  if (row.waits) {
    return (
      <ToneFlag tone="yellow" icon={<Hourglass />}>
        {row.waits.until ? t('home.waits', { count: row.waits.quantity, day: shortDay(row.waits.until) }) : t('home.notReady', { count: row.waits.quantity })}
      </ToneFlag>
    )
  }
  return null
}

function FirstBox({ row, today, t, now, onOpen }: { readonly row: BoxRow; readonly today: string; readonly t: Translate; readonly now: number; readonly onOpen: () => void }) {
  const shown = row.contents.slice(0, 3)
  const hidden = row.contents.length - shown.length
  return (
    <article className="fw-px-first" aria-label={t('home.open', { customer: row.customer })}>
      <div className="fw-px-head-row">
        <span className="fw-px-head-text">
          <bdi className="fw-px-code">{row.customer}</bdi>
          <span className="fw-px-sub">{boxLine(t, row)}</span>
          <OnlyNamedBox row={row} t={t} />
        </span>
        <DayFlag row={row} today={today} t={t} />
      </div>
      <ul className="fw-px-pics">
        {shown.map((piece) => (
          <li key={piece.cellId}>
            <PiecePic piece={piece} size="board" now={now} />
            <span className="fw-px-pic-words">
              {piece.size ? `${t('size')} ` : t('madeToMeasure')}
              {piece.size ? <bdi>{sized(piece.size)}</bdi> : null}
              {piece.quantity > 1 ? <strong>{` × ${piece.quantity}`}</strong> : null}
            </span>
          </li>
        ))}
      </ul>
      {hidden > 0 ? <p className="fw-px-sub">{t('home.more', { count: hidden })}</p> : null}
      <StateFlagOf row={row} t={t} />
      <FloorButton size="lg" variant="primary" className="fw-px-go" icon={<Package />} onClick={onOpen}>
        {row.packed > 0 ? t('home.goOn', { packed: row.packed, pieces: row.pieces }) : t('home.pack', { count: row.pieces })}
      </FloorButton>
    </article>
  )
}

function BoxLine({ row, today, t, now, rtl, onOpen }: { readonly row: BoxRow; readonly today: string; readonly t: Translate; readonly now: number; readonly rtl: boolean; readonly onOpen: () => void }) {
  const piece = row.contents[0]
  const packed = row.status === 'PACKED'
  return (
    <button type="button" className={`fw-bkc fw-px-boxline ${packed ? departmentToneClass('cyan') : ''}`} onClick={onOpen} aria-label={t('home.open', { customer: row.customer })}>
      <span className="fw-bkc-pic">{piece ? <PiecePic piece={piece} size="board" now={now} /> : <CircleAlert aria-hidden="true" />}</span>
      <span className="fw-bkc-text">
        <bdi className="fw-bkc-id">{row.customer}</bdi>
        <span className="fw-px-sub">{[boxLine(t, row), row.package ? t('home.pieces', { count: row.pieces }) : null].filter(Boolean).join(' · ')}</span>
        <OnlyNamedBox row={row} t={t} />
        {row.contents.length === 1 && piece?.size && !isSizeCode(piece.size) ? <bdi className="fw-bkc-size">{sized(piece.size)}</bdi> : null}
        <span className="fw-bkc-chips fw-px-chips">
          <DayFlag row={row} today={today} t={t} />
          <StateFlagOf row={row} t={t} />
        </span>
      </span>
      {row.contents.length === 1 && isSizeCode(row.contents[0]!.size) ? (
        <SizeChip size={row.contents[0]!.size} stacked />
      ) : (
        <span className="fw-bkc-go" aria-hidden="true">
          {packed ? <PackageCheck /> : rtl ? <ChevronLeft /> : <ChevronRight />}
        </span>
      )}
    </button>
  )
}
