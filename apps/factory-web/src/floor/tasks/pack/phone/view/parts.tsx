'use client'

import { Fragment, type ReactNode } from 'react'
import { Check, CloudUpload, Hourglass, Lock, Truck } from 'lucide-react'
import type { Translate } from '../../../../../lib/i18n/messages'
import { isSizeCode, SizeChip } from '../../../../basket/check/SizeChip'
import { basketNameOf } from '../../../../basket/model'
import { BasketPic } from '../../../../basket/parts'
import type { BoxPiece, BoxRow } from '../api'
import { progressOf, type PieceRow, type Progress } from '../model'
import { sized } from '../../../../../lib/size'
import './box.css'

/** What the parts of the packing pages share: the head of a box, its bars, a piece's row. */

export const BOX_NS = 'floor-box'

/** "24/12": the day as short as a worker writes it. */
export const shortDay = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}`

/** "Package 7 · Seed Express", "3 pieces · our driver": what the box is and how it travels. */
export function boxLine(t: Translate, row: Pick<BoxRow, 'package' | 'courier' | 'way' | 'pieces'>): string {
  const way = row.way === 'COURIER' ? (row.courier ?? t('way.COURIER')) : t(`way.${row.way}`)
  return [row.package?.seq != null ? t('home.package', { seq: row.package.seq }) : t('home.pieces', { count: row.pieces }), way].join(' · ')
}

/** What a piece is called; one of an order that is only for named people has no name here. */
export const pieceName = (t: Translate, name: string): string => name || t('named.short')

/** On a box whose order is only for named people, for who is not named: that its words are left out, and who opens them. It is packed all the same. */
export function OnlyNamedBox({ row, t }: { readonly row: Pick<BoxRow, 'onlyNamed'>; readonly t: Translate }) {
  if (!row.onlyNamed) return null
  return (
    <span className="fw-px-sub fw-px-named">
      <Lock aria-hidden="true" />
      <span>{t('named.ask')}</span>
    </span>
  )
}

export function PiecePic({ piece, size, now }: { readonly piece: Pick<BoxPiece, 'cellId' | 'name' | 'picture'>; readonly size: 'line' | 'lineLarge' | 'board'; readonly now: number }) {
  return <BasketPic id={piece.cellId} code={piece.name} label={piece.name} picture={piece.picture} size={size} now={now} />
}

export function Bars({ progress, label }: { readonly progress: Progress; readonly label: string }) {
  return (
    <span className="fw-px-bars" role="img" aria-label={label}>
      {progress.bars.map((bar, index) => (
        <i key={index} data-bar={bar} />
      ))}
    </span>
  )
}

/** The head of a box: whose it is, how it travels, how much is in. */
export function BoxHead({ row, t, saved, end }: { readonly row: BoxRow; readonly t: Translate; readonly saved: number; readonly end?: ReactNode }) {
  const progress = progressOf(row, saved)
  return (
    <header className="fw-px-head">
      <div className="fw-px-head-row">
        <bdi className="fw-px-code">{row.customer}</bdi>
        {end ?? <strong className="fw-px-count">{t('box.in', { packed: progress.packed, pieces: progress.pieces })}</strong>}
      </div>
      <span className="fw-px-sub">
        <Truck aria-hidden="true" />
        <span>{boxLine(t, row)}</span>
      </span>
      <OnlyNamedBox row={row} t={t} />
      <Bars progress={progress} label={t('box.progress', { packed: progress.packed, pieces: progress.pieces })} />
    </header>
  )
}

/** Stands for the codes in a sentence, until they are drawn. */
const CODES = '\u0000'

/** Where to look: the names of the baskets still to find; those in the box once all of them are. A name is read aloud: it is never cut, nor broken over two lines. */
function CodesLine({ t, row }: { readonly t: Translate; readonly row: PieceRow }) {
  const looks = !row.done && row.find.length > 0
  const codes = looks ? row.find : row.inside.map((basket) => basket.code)
  if (codes.length === 0) return <>{row.colour}</>
  const [before = '', after = ''] = row.quantity === 1 ? [] : t(looks ? 'box.look' : 'box.inside', { codes: CODES }).split(CODES)
  return (
    <>
      {before}
      {codes.slice(0, 3).map((code, index) => (
        <Fragment key={code}>
          {index > 0 ? ' · ' : null}
          <span className="fw-px-name">{basketNameOf(code)}</span>
        </Fragment>
      ))}
      {codes.length > 3 ? ' …' : null}
      {after}
    </>
  )
}

/** One kind of piece: its picture, where to find it, its size, and whether it is in. A tap opens what is in the box. */
export function PieceLine({ row, t, now, choose, onOpen }: { readonly row: PieceRow; readonly t: Translate; readonly now: number; /** The label just scanned names no size: this row is a button that says it. */ readonly choose: boolean; readonly onOpen: () => void }) {
  const inside = row.packed + row.saved
  const state = row.done ? (row.saved > 0 ? 'saved' : 'in') : 'out'
  return (
    <li>
      <button type="button" className="fw-px-piece" data-state={state} data-choose={choose && !row.done ? 'true' : undefined} onClick={onOpen} aria-label={`${pieceName(t, row.name)}${row.size ? `, ${t('size')} ${sized(row.size)}` : ''}: ${t('box.in', { packed: inside, pieces: row.quantity })}`}>
        <PiecePic piece={row} size="lineLarge" now={now} />
        <span className="fw-px-piece-text">
          <strong>{pieceName(t, row.name)}</strong>
          <bdi className="fw-px-piece-codes">
            <CodesLine t={t} row={row} />
          </bdi>
          {isSizeCode(row.size) ? null : <span className="fw-px-mtm">{row.size ? <bdi>{sized(row.size)}</bdi> : t('madeToMeasure')}</span>}
        </span>
        {isSizeCode(row.size) ? <SizeChip size={row.size} stacked /> : null}
        <span className="fw-px-tick" aria-hidden="true">
          {state === 'in' ? <Check /> : state === 'saved' ? <CloudUpload /> : row.quantity > 1 ? <small>{`${inside}/${row.quantity}`}</small> : null}
        </span>
      </button>
    </li>
  )
}

/** A piece that is not here yet: where it is, and until when the box waits for it (agreed with the customer). */
export function WaitingLine({ name, size, where, until, t }: { readonly name: string; readonly size: string | null; readonly where: string | null; readonly until: string | null; readonly t: Translate }) {
  return (
    <li className="fw-px-piece" data-state="waits">
      <span className="fw-px-wait-icon" aria-hidden="true">
        <Hourglass />
      </span>
      <span className="fw-px-piece-text">
        <strong>{name}</strong>
        {size && !isSizeCode(size) ? <bdi className="fw-px-mtm">{sized(size)}</bdi> : null}
        <span className="fw-px-piece-note">{[where ? t('box.at', { where }) : null, until ? t('box.waitsUntil', { day: until }) : t('box.waitsAgreed')].filter(Boolean).join('. ')}</span>
      </span>
      {isSizeCode(size) ? <SizeChip size={size} stacked /> : null}
    </li>
  )
}
