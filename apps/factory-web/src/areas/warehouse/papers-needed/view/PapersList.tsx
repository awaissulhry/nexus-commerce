'use client'

import type { ReactElement } from 'react'
import Link from 'next/link'
import { Check, Clock3, FileText, FileWarning, Globe2, Landmark, MapPin, MessageCircleQuestion } from 'lucide-react'
import { Button, Tag } from '@nexus/ui/primitives'
import { formatDateTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import type { PaperRow, Papers } from '../api'
import { actOf, countryName, madeAt, PAPERS_NS } from '../model'
import '../papers-needed.css'

/**
 * The papers of a shipment, a line each: what it is, who makes it, and its one act — make it, or ask who does. A paper of the law says that
 * the box can not leave without it. Over a customs border one line on top says from where to where, and who makes the customs papers.
 */
export function PapersList({ papers, rows, prefix, shipmentId, busy, onAsk }: { readonly papers: Papers; readonly rows?: readonly PaperRow[]; readonly prefix: string; readonly shipmentId: string | null; readonly busy: boolean; readonly onAsk: (row: PaperRow) => void }): ReactElement {
  const t = useT(PAPERS_NS)
  const locale = useLocale()
  const { customs } = papers
  return (
    <div className="fw-pnd">
      {customs.fromSaid === false ? (
        <div className="fw-pnd-row is-stop">
          <MapPin size={16} aria-hidden />
          <span className="fw-pnd-main">
            <strong>{t('site.unsaid', { site: customs.site ?? '' })}</strong>
            <small>{t(customs.destination === 'EXPORT' ? 'site.taken' : 'site.takenHome', { country: countryName(customs.from, locale) })}</small>
          </span>
          <Button size="sm" asChild>
            <Link href={`${prefix}/warehouse/shipping`}>{t('site.say')}</Link>
          </Button>
        </div>
      ) : null}
      {customs.other ? (
        <div className="fw-pnd-row is-customs">
          <MapPin size={16} aria-hidden />
          <span className="fw-pnd-main">
            <strong>{t('site.other', { site: customs.site ?? '', from: countryName(customs.from, locale), other: countryName(customs.other, locale) })}</strong>
            <small>{t('site.otherTaken', { from: countryName(customs.from, locale) })}</small>
          </span>
        </div>
      ) : null}
      {customs.to === null ? (
        <div className="fw-pnd-row is-customs">
          <Globe2 size={16} aria-hidden />
          <span className="fw-pnd-main">
            <strong>{t('customs.noCountry')}</strong>
            <small>{t('customs.noCountryText')}</small>
          </span>
        </div>
      ) : null}
      {customs.destination === 'EXPORT' ? (
        <div className="fw-pnd-row is-customs">
          <Globe2 size={16} aria-hidden />
          <span className="fw-pnd-main">
            <strong>{t('customs.way', { from: countryName(customs.from, locale), to: countryName(customs.to, locale) })}</strong>
            <small>{t(`customs.by.${customs.by}`)}</small>
            {customs.ownRules ? <small>{t('customs.ownRules')}</small> : null}
          </span>
        </div>
      ) : null}
      {(rows ?? papers.papers).map((row) => {
        const act = actOf(row)
        const name = t(row.product ? `paper.${row.paper}_of` : `paper.${row.paper}`, { product: row.product?.name ?? '', number: row.number ?? '' }).trim()
        // Several papers have the same button: read aloud, it says of which paper.
        const ofIt = (words: string) => [words, name, row.product?.revision ? t('paper.version', { revision: row.product.revision }) : null].filter(Boolean).join(' · ')
        const href = act === 'make' ? madeAt(row, prefix, shipmentId) : null
        return (
          <div key={`${row.paper}-${row.product?.styleId ?? ''}-${row.product?.revision ?? ''}`} className={`fw-pnd-row${row.stops ? ' is-stop' : ''}`}>
            {row.state === 'THERE' ? <Check size={16} aria-hidden /> : row.stops ? <FileWarning size={16} aria-hidden /> : row.state === 'AGENT' ? <Landmark size={16} aria-hidden /> : row.state === 'AFTER' ? <Clock3 size={16} aria-hidden /> : <FileText size={16} aria-hidden />}
            <span className="fw-pnd-main">
              <strong>{name}</strong>
              <small>
                {row.state === 'THERE'
                  ? (row.number ?? t('state.THERE'))
                  : row.stops && row.product
                    ? t('state.law')
                    : row.passable
                      ? t('state.passable', { country: countryName(customs.to, locale) })
                    : row.state === 'AFTER'
                      ? t(row.paper === 'NOTE' ? 'state.byPacking' : 'state.afterPacking')
                      : row.state === 'AGENT'
                        ? t('state.AGENT')
                        : t(`by.${row.by}`)}
                {row.asked ? ` · ${t(row.asked.name ? 'asked.at' : 'asked.waits', { name: row.asked.name ?? '', when: formatDateTime(row.asked.at, { locale }) })}` : ''}
              </small>
            </span>
            {act === 'make' && href ? (
              <Button size="sm" asChild>
                <Link href={href} aria-label={ofIt(t('act.make'))}>
                  {t('act.make')}
                </Link>
              </Button>
            ) : act === 'ask' ? (
              <Button size="sm" heldReason={busy ? t('act.busy') : null} aria-label={ofIt(t(row.by === 'QUALITY' ? 'act.askQuality' : 'act.ask'))} onClick={() => onAsk(row)}>
                <MessageCircleQuestion size={14} aria-hidden /> {t(row.by === 'QUALITY' ? 'act.askQuality' : 'act.ask')}
              </Button>
            ) : act === 'asked' ? (
              <Tag>{t('act.asked')}</Tag>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
