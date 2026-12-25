'use client'

import type { ReactNode } from 'react'
import { Check, Eye, Files, Hourglass, Printer, ScanLine, Undo2 } from 'lucide-react'
import Link from 'next/link'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { OfficeCard, OfficeEmpty, OfficeFlag } from '../../../../lib/orders-sheet/view/OfficeCards'
import type { DeskRead } from '../api'
import { deskAnchorOf } from '../model'
import type { DeskWay } from '../work'

const NS = 'design-desk'

/** One line of the right column: the picture, the name (it opens the order), a short line under it, one state or one act at the end. */
function SideRow({ picture, name, href, sub, children }: { picture: ReactNode; name: string; href: string; sub: string; children?: ReactNode }) {
  return (
    <li className="fw-desk-line">
      <span className="fw-desk-pic is-small">{picture}</span>
      <span className="fw-desk-line-w">
        <Link href={href}>{name}</Link>
        <span>{sub}</span>
      </span>
      {children ? <span className="fw-desk-line-end">{children}</span> : null}
    </li>
  )
}

/** Its name on the desk: what it is, else its number. */
const nameOf = (row: { readonly subject: string | null; readonly number: string | null }, none: string): string => row.subject ?? row.number ?? none

export interface SideWords {
  readonly when: (at: string) => string
  readonly onDay: (at: string) => string
  readonly hrefOf: (row: { readonly kind: 'ORDER' | 'REQUEST'; readonly id: string }) => string
  readonly picture: (id: string, number: string, source: 'order' | 'portalOrder') => ReactNode
}

/** "On the way to a yes": who looks, and since when; a design still at the office is taken back here. */
export function WayCard({ rows, words, busy, onTakeBack }: { rows: readonly DeskWay[]; words: SideWords; busy: string | null; onTakeBack: (waits: { readonly passId: string; readonly version: number }) => void }) {
  const t = useT(NS)
  return (
    <OfficeCard id={deskAnchorOf('approvals')} icon={Hourglass} tone="blue" quiet={rows.length === 0} title={t('way.title')} count={rows.length}>
      {rows.length === 0 ? (
        <OfficeEmpty>{t('way.none')}</OfficeEmpty>
      ) : (
        <ul className="fw-desk-lines">
          {rows.map((row) => (
            <SideRow key={row.key} picture={words.picture(row.id, row.number ?? '', row.kind === 'ORDER' ? 'order' : 'portalOrder')} name={nameOf(row, t('asked.newOrder'))} href={words.hrefOf(row)} sub={[row.party, t('way.since', { when: words.when(row.since) })].filter(Boolean).join(' · ')}>
              <OfficeFlag tone={row.who === 'OFFICE' ? 'blue' : row.who === 'AGAIN' ? 'yellow' : 'slate'} icon={row.who === 'OFFICE' ? Eye : Hourglass}>
                {t(`way.${row.who}`)}
              </OfficeFlag>
              {row.waits ? (
                <Button size="sm" variant="quiet" heldReason={busy === row.waits.passId ? t('busy') : null} onClick={() => onTakeBack(row.waits!)}>
                  <Undo2 size={14} aria-hidden /> {t('design.takeBack')}
                </Button>
              ) : null}
            </SideRow>
          ))}
        </ul>
      )}
    </OfficeCard>
  )
}

/** "Yes, this week", then the scan codes still to place of the other confirmed orders. */
export function YesCard({ done, codes, words, mayPlace, prints, onPlace, onPages, onPrint }: { done: NonNullable<DeskRead['done']>; codes: NonNullable<DeskRead['codes']>; words: SideWords; mayPlace: boolean; prints: boolean; onPlace: (orderId: string) => void; onPages: (orderId: string) => void; onPrint: (orderId: string) => void }) {
  const t = useT(NS)
  const placeOf = (orderId: string, code: { readonly placed: number; readonly pages: number } | null, notOnPaper = false, hasPages = false) => {
    const ready = !code || code.placed >= code.pages
    return (
      <>
        {notOnPaper ? (
          <OfficeFlag tone="orange" icon={Printer}>
            {t('yes.notOnPaper')}
          </OfficeFlag>
        ) : null}
        {(notOnPaper || hasPages) && mayPlace ? (
          <Button size="sm" onClick={() => onPages(orderId)}>
            <Files size={14} aria-hidden /> {t('yes.pages')}
          </Button>
        ) : null}
        {!ready && mayPlace ? (
          <Button size="sm" onClick={() => onPlace(orderId)}>
            <ScanLine size={14} aria-hidden /> {t('yes.place')}
          </Button>
        ) : ready && !notOnPaper ? (
          <OfficeFlag tone="emerald" icon={Check}>
            {t('yes.ready')}
          </OfficeFlag>
        ) : null}
        {prints && code ? (
          <Button size="sm" onClick={() => onPrint(orderId)}>
            <Printer size={14} aria-hidden /> {t('codes.print')}
          </Button>
        ) : null}
      </>
    )
  }
  const left = (code: { readonly placed: number; readonly pages: number }) => (code.placed >= code.pages ? t('yes.placed') : code.placed > 0 ? t('codes.placed', { placed: code.placed, pages: code.pages }) : t('yes.toPlace'))
  return (
    <OfficeCard id={deskAnchorOf('codes')} icon={Check} tone="emerald" quiet={done.length + codes.length === 0} title={t('yes.title')} count={done.length}>
      {done.length === 0 && codes.length === 0 ? (
        <OfficeEmpty>{t('yes.none')}</OfficeEmpty>
      ) : (
        <>
          {done.length > 0 ? (
            <ul className="fw-desk-lines">
              {done.map((row) => (
                <SideRow key={row.approvalId} picture={words.picture(row.orderId, row.number, row.record === 'ORDER' ? 'order' : 'portalOrder')} name={nameOf(row, t('asked.newOrder'))} href={words.hrefOf({ kind: row.record, id: row.orderId })} sub={[t('yes.on', { when: words.onDay(row.at) }), row.code ? left(row.code) : null, row.notOnPaper && !mayPlace ? t('yes.whichPage') : null].filter(Boolean).join(' · ')}>
                  {placeOf(row.orderId, row.code, row.notOnPaper === true, row.pages === true)}
                </SideRow>
              ))}
            </ul>
          ) : null}
          {codes.length > 0 ? (
            <>
              <h3 className="fw-desk-more">{t('yes.others')}</h3>
              <ul className="fw-desk-lines">
                {codes.map((row) => (
                  <SideRow key={row.orderId} picture={words.picture(row.orderId, row.number, 'order')} name={nameOf(row, row.number)} href={words.hrefOf({ kind: 'ORDER', id: row.orderId })} sub={[row.subject ? row.number : null, left(row)].filter(Boolean).join(' · ')}>
                    {placeOf(row.orderId, row)}
                  </SideRow>
                ))}
              </ul>
            </>
          ) : null}
        </>
      )}
    </OfficeCard>
  )
}
