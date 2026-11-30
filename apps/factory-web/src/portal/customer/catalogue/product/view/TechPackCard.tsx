'use client'

import { Download, FileText } from 'lucide-react'
import { Button, Skeleton, Tag } from '@nexus/ui/primitives'
import { formatDateTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { Quiet, Section } from '../../../../../lib/record-sections/Kit'
import { techPackAnswerOf, techPackLanguageOf, type TechPackCard as TechPackCardModel } from '../product-model'
import './tech-pack.css'

/** The page's own catalogue (portal-product): the card's words live under `overview.techPack.*`. */
const NS = 'portal-product'

/**
 * owr-s4-7 (round 38 techPortalCard, prototype techpack.js :157 + :170-175, hook prod.js :87; row TP-15) — the card "Tech pack" on the
 * customer's OWN design, after "Your orders with it", before "Ask for a change": the answer ("The newest one is version 1.3. Work from the
 * newest one." / "No tech pack yet. …"), and one row per PDF made for the reader Customer, newest first — "Tech pack {label} · {language} ·
 * {n} parts", its time, Newest / Superseded, Download. No person, no factory code, no price. It draws its model and fetches nothing.
 */
export function TechPackCard({ card, onRetry, onDownload }: { card: TechPackCardModel; onRetry?: () => void; onDownload?: (id: string) => void }) {
  const t = useT(NS)
  const locale = useLocale()
  const answer = card.read === 'ready' ? techPackAnswerOf(card.packs) : null
  return (
    <Section
      id="pp-techpack"
      icon={<FileText />}
      tone="blue"
      count={card.packs.length || null}
      title={t('overview.techPack.title')}
      answer={
        answer === null ? undefined : answer.kind === 'newest' ? (
          <>
            {t('overview.techPack.newestBefore')} <b>{t('overview.techPack.version', { version: answer.version })}</b>
            {t('overview.techPack.newestAfter')}
          </>
        ) : (
          t('overview.techPack.none')
        )
      }
      info={<p>{t('overview.techPack.info')}</p>}
    >
      {card.read === 'loading' ? (
        <div className="fw-pptp-rows" aria-busy="true">
          <Skeleton height={44} />
        </div>
      ) : card.read === 'error' ? (
        <p className="fw-pptp-quiet">
          {t('overview.techPack.failed')}{' '}
          <Button size="sm" variant="quiet" onClick={() => onRetry?.()}>
            {t('overview.techPack.retry')}
          </Button>
        </p>
      ) : card.packs.length > 0 ? (
        <ul className="fw-pptp-rows" aria-label={t('overview.techPack.title')}>
          {card.packs.map((pack) => {
            const language = techPackLanguageOf(pack.language)
            return (
              <li key={pack.id} className="fw-pptp-row">
                <FileText size={16} aria-hidden />
                <span className="fw-pptp-text">
                  <span>
                    <b>{t('overview.techPack.row', { label: pack.label })}</b> · {'key' in language ? t(language.key) : language.text}
                    {pack.parts === null ? '' : ` · ${t('overview.techPack.parts', { count: pack.parts })}`}
                  </span>
                  <small>{formatDateTime(pack.createdAt, { locale })}</small>
                </span>
                {pack.superseded ? <Tag tone="neutral">{t('overview.techPack.superseded')}</Tag> : <Tag tone="success">{t('overview.techPack.newestTag')}</Tag>}
                <Button
                  size="sm"
                  heldReason={!card.mayDownload ? t('overview.techPack.downloadHeld') : card.busyId !== null ? t('overview.techPack.busy') : null}
                  onClick={() => onDownload?.(pack.id)}
                  aria-label={t('overview.techPack.downloadOf', { label: pack.label })}
                >
                  <Download size={14} aria-hidden /> {t('overview.techPack.download')}
                </Button>
              </li>
            )
          })}
        </ul>
      ) : null}
      {card.failed ? <Quiet>{t('overview.techPack.downloadFailed')}</Quiet> : null}
    </Section>
  )
}
