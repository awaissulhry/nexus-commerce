'use client'

import Link from 'next/link'
import { useId, type ReactNode } from 'react'
import { Check, type LucideIcon } from 'lucide-react'
import { departmentToneClass, type DepartmentTone } from '../../department/model'
import '../../department/department.css'
import '../../dept-solid/dept-solid.css' // owr-s2-18: the tone's solid step (tile and card edges, icons), light and dark
import './office-cards.css'

/**
 * owb-of-lm1 (LOOK MATCH, prototype v2.css `.kpi` · `.card` + `.cardhead` · `.bcard` · `.flag` · `.empty`; office.js officeKpis,
 * designDesk, officeIncoming, officeToday) — the office pages' few shared parts, ONE look everywhere (Orders, Today, Incoming, the Design
 * desk): a counter tile (a tinted icon tile, the big number, its words, the tone's edge on the left; a button that filters or a link
 * that opens), a card with the section head (icon tile · title · count · a short line · its buttons at the end), a row card (picture ·
 * words · chip · buttons, the tone's edge on the left), a chip in a tone, and the calm empty line (a check and words). A tone is one of
 * the ten DS group tones through the department tone classes (lib/department: `--fw-dept-bg/fg/rule`, light and dark); DS tokens only.
 * packages/ui has no tile with an icon (MetricStrip draws a dot): shared ask to lead 88 (2026-11-28); this part swaps to it when it comes.
 */

export type OfficeTone = DepartmentTone

export interface OfficeTile {
  readonly key: string
  readonly count: number | null
  /** It is being counted: a grey number, as high as the real one. */
  readonly counting?: boolean
  readonly label: string
  readonly icon: LucideIcon
  readonly tone: OfficeTone
  /** A tile that filters or goes to its part of the page: a button. */
  readonly onClick?: () => void
  /** Pressed (the filter it sets is the one shown). */
  readonly pressed?: boolean
  /** A tile that opens another page: a link. */
  readonly href?: string
  /** Its tip in words (what a press does). */
  readonly title?: string
}

/** The counter tiles: one row on a PC (they share the width), two a row in a narrow room. */
export function OfficeTiles({ tiles, label }: { tiles: readonly OfficeTile[]; label: string }) {
  return (
    <div className="fw-oc-tiles" role="group" aria-label={label}>
      {tiles.map((tile) => {
        const Icon = tile.icon
        const inner = (
          <>
            <span className="fw-oc-tile-ic" aria-hidden>
              <Icon size={20} />
            </span>
            <span className="fw-oc-tile-words">
              {tile.counting ? <span className="fw-oc-tile-n is-counting" aria-busy="true" /> : <span className="fw-oc-tile-n">{tile.count ?? '—'}</span>}
              <span className="fw-oc-tile-l">{tile.label}</span>
            </span>
          </>
        )
        const className = `fw-oc-tile ${departmentToneClass(tile.tone)}`
        if (tile.href)
          return (
            <Link key={tile.key} href={tile.href} className={className} title={tile.title}>
              {inner}
            </Link>
          )
        if (tile.onClick)
          return (
            <button key={tile.key} type="button" className={className} aria-pressed={tile.pressed ?? false} title={tile.title} onClick={tile.onClick}>
              {inner}
            </button>
          )
        return (
          <div key={tile.key} className={className}>
            {inner}
          </div>
        )
      })}
    </div>
  )
}

/** The icon tile of a section head (the record kit's head on the office pages). */
export function HeadIcon({ icon: Icon, tone }: { icon: LucideIcon; tone: OfficeTone }) {
  return (
    <span className={`fw-oc-head-ic ${departmentToneClass(tone)}`} aria-hidden>
      <Icon size={16} />
    </span>
  )
}

/** A card with the section head: icon tile · title · count · a short line · buttons at the end. `quiet`: the icon tile goes grey. */
export function OfficeCard({ id, icon, tone, title, count, sub, end, quiet, flush, children }: { id?: string; icon: LucideIcon; tone: OfficeTone; title: string; count?: number | null; sub?: ReactNode; end?: ReactNode; quiet?: boolean; flush?: boolean; children?: ReactNode }) {
  return (
    <section id={id} className="fw-oc-card" data-flush={flush || undefined} aria-label={title}>
      <header className="fw-oc-head">
        <HeadIcon icon={icon} tone={quiet ? 'slate' : tone} />
        <h2 className="fw-oc-title">{title}</h2>
        {count === undefined || count === null ? null : <span className="fw-oc-n">{count}</span>}
        {sub ? <span className="fw-oc-sub">{sub}</span> : null}
        {end ? <span className="fw-oc-end">{end}</span> : null}
      </header>
      {children}
    </section>
  )
}

/** The calm empty line of a card: a check in a soft circle and the words. */
export function OfficeEmpty({ children }: { children: ReactNode }) {
  return (
    <div className="fw-oc-empty">
      <span className="fw-oc-empty-ic" aria-hidden>
        <Check size={22} />
      </span>
      <span>{children}</span>
    </div>
  )
}

/** A chip in a tone (the prototype's flag): icon + words. */
export function OfficeFlag({ tone, icon: Icon, children }: { tone: OfficeTone; icon?: LucideIcon; children: ReactNode }) {
  return (
    <span className={`fw-oc-flag ${departmentToneClass(tone)}`}>
      {Icon ? <Icon size={12} aria-hidden /> : null}
      {children}
    </span>
  )
}

/**
 * A row card: the tone's edge on the left, the picture, the title (a link when it opens), the line under it, a chip at the right, the
 * buttons under the words (or at the right with `side`). `as="a"`-free: the title link is the one door to the record.
 */
export function RowCard({ tone, picture, title, href, sub, chip, side, problem, plain, children }: { tone: OfficeTone; picture?: ReactNode; title: ReactNode; href?: string; sub?: ReactNode; chip?: ReactNode; side?: ReactNode; problem?: boolean; /** The whole card is the door and its title reads as text (the prototype's Needs you cards). */ plain?: boolean; children?: ReactNode }) {
  const name = useId()
  const words = (
    <>
      <span className="fw-oc-row-t" id={name}>{title}</span>
      {sub ? <span className="fw-oc-row-s">{sub}</span> : null}
    </>
  )
  return (
    // Its buttons say only what they do ("Set the price…"): read aloud, the row's title says of which order.
    <div className={`fw-oc-row ${departmentToneClass(problem ? 'red' : tone)}`} data-pic={picture ? true : undefined} role="group" aria-labelledby={name}>
      {picture ? <span className="fw-oc-row-pic">{picture}</span> : null}
      <div className="fw-oc-row-body">
        <div className="fw-oc-row-top">
          {href ? (
            <Link href={href} className={plain ? 'fw-oc-row-words fw-oc-row-link fw-oc-row-plain' : 'fw-oc-row-words fw-oc-row-link'}>
              {words}
            </Link>
          ) : (
            <span className="fw-oc-row-words">{words}</span>
          )}
          {chip ? <span className="fw-oc-row-chip">{chip}</span> : null}
          {side ? <span className="fw-oc-row-side">{side}</span> : null}
        </div>
        {children ? <div className="fw-oc-row-acts">{children}</div> : null}
      </div>
    </div>
  )
}

/** A list of row cards (the prototype's `.stack`). */
export function RowCards({ children }: { children: ReactNode }) {
  return <div className="fw-oc-rows">{children}</div>
}
