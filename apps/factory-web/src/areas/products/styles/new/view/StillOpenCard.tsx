'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Factory, FileText, Flag, Image as ImageIcon, Layers, PackagePlus, Palette, Rocket, Route as RouteIcon, Ruler, ShieldCheck, Shirt, Tag as TagIcon, Timer, TriangleAlert, type LucideIcon } from 'lucide-react'
import { Button, Tag, type TagTone } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import { PartFailed, PartReading, Section } from '../../../../../lib/record-sections/Kit'
import type { OpenRow, StillOpen } from '../api'
import { NEW_NS } from '../model'
import '../new-product.css'

export type OpenRead = { readonly status: 'loading' } | { readonly status: 'ready'; readonly value: StillOpen } | { readonly status: 'error' }
export interface StillOpenActions {
  readonly onRetry: () => void
  /** The empty draft of an order: the window "A new product" with this design picked. */
  readonly onFill: () => void
  /** One card for who may do it. */
  readonly onAsk: (row: OpenRow) => void
  /** RELEASE: the page's own window. The other things open where they are filled in (`href`). */
  readonly onRelease: () => void
  /** COLOURWAY: the page's own window for a colour. */
  readonly onColour: () => void
  /** PRICE: "What does it cost?"; absent: the page of the agreed prices (`href`). */
  readonly onPrice?: (() => void) | undefined
  /** LABEL: the window that makes the standard label in one press. */
  readonly onLabel: () => void
  /** PROTECTION: the question's two answers, drawn in its line. */
  readonly protection?: ReactNode
}

const ICON: Readonly<Record<OpenRow['code'], LucideIcon>> = { PROTECTION: ShieldCheck, SIZES: Ruler, COLOURWAY: Palette, CLASS: ShieldCheck, LEATHER: Layers, CHECK: TriangleAlert, CERTIFICATE: ShieldCheck, RELEASE: Rocket, LABEL: TagIcon, DECLARATION: FileText, LEAFLET: FileText, PICTURE: ImageIcon, PRICE: FileText, MATERIALS: Layers, AMOUNTS: Ruler, COLOUR: Palette, ROUTE: RouteIcon, MINUTES: Timer }
const STOPS_TONE: Readonly<Record<OpenRow['stops'], TagTone>> = { NOTHING: 'success', ASKS: 'warning', RELEASE: 'warning', LAW: 'danger', LEAVES: 'warning' }

/**
 * "What is still open" on a product: each missing thing, what it stops, and the one act that solves it: a button for the person who may, else
 * who does it by name, with one press that asks them where there is a card for it. It fetches nothing.
 */
export function StillOpenCard({ read, mayFill, asking, hrefOf, styleHref, actions }: { readonly read: OpenRead; readonly mayFill: boolean; /** The thing being asked now. */ readonly asking: OpenRow['code'] | null; readonly hrefOf: (row: OpenRow) => string | null; readonly styleHref: (styleId: string) => string; readonly actions: StillOpenActions }) {
  const t = useT(NEW_NS)
  const value = read.status === 'ready' ? read.value : null
  const count = value ? value.things.length : null
  return (
    <Section id="pd-open" icon={<Flag />} tone="yellow" title={t('open.title')} count={count} answer={value && count === 0 && !value.waits ? t('open.none') : undefined}>
      {read.status === 'loading' ? <PartReading rows={3} height={34} /> : read.status === 'error' ? <PartFailed part={t('open.title')} problem={t('open.failed')} onRetry={actions.onRetry} /> : null}
      {value && (value.waits || value.things.length > 0) ? (
        <ul className="fw-np-open">
          {value.waits ? (
            <li>
              <PackagePlus size={18} aria-hidden />
              <span className="fw-np-part-t">
                <b>{t('open.waits')}</b>
                <span className="fw-np-sub">{t('open.waitsLine')}</span>
              </span>
              {mayFill ? <Button size="sm" variant="primary" onClick={actions.onFill}>{t('open.fill')}</Button> : null}
            </li>
          ) : null}
          {value.things.map((row, index) => (
            <Row key={`${row.code}-${index}`} row={row} asking={asking === row.code} href={hrefOf(row)} actions={actions} />
          ))}
        </ul>
      ) : null}
      {value?.like ? (
        <p className="fw-np-hint">
          <Shirt size={13} aria-hidden /> {t('open.like')} <Link className="fw-st-link" href={styleHref(value.like.id)}>{value.like.name}</Link>
        </p>
      ) : null}
    </Section>
  )
}

function Row({ row, asking, href, actions }: { readonly row: OpenRow; readonly asking: boolean; readonly href: string | null; readonly actions: StillOpenActions }) {
  const t = useT(NEW_NS)
  const Icon = ICON[row.code] ?? Factory
  return (
    <li>
      <Icon size={18} aria-hidden />
      <span className="fw-np-part-t">
        <b>{t(`open.thing.${row.code}`)}</b>
        <span className="fw-np-sub">{row.code === 'CHECK' ? row.words : t(`open.line.${row.code}`)}</span>
      </span>
      <Tag tone={STOPS_TONE[row.stops]}>{t(`open.stops.${row.stops}`)}</Tag>
      {row.code === 'PROTECTION' && row.mine ? (
        actions.protection
      ) : row.mine ? (
        row.code === 'RELEASE' || row.code === 'COLOURWAY' || row.code === 'LABEL' ? (
          <Button size="sm" onClick={row.code === 'RELEASE' ? actions.onRelease : row.code === 'LABEL' ? actions.onLabel : actions.onColour}>{t(`open.act.${row.code}`)}</Button>
        ) : row.code === 'PRICE' && actions.onPrice ? (
          <Button size="sm" onClick={actions.onPrice}>{t('open.act.PRICE')}</Button>
        ) : href ? (
          <Link className="nds-btn sm" href={href}>{t(`open.act.${row.code}`)}</Link>
        ) : null
      ) : row.ask ? (
        <Button size="sm" heldReason={asking ? t('busy') : null} onClick={() => actions.onAsk(row)}>{row.who ? t('open.askWho', { name: row.who }) : t('open.askAny')}</Button>
      ) : (
        <span className="fw-np-sub">{row.who ? t('open.who', { name: row.who }) : t('open.nobody')}</span>
      )}
    </li>
  )
}
