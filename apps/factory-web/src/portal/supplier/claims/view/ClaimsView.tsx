'use client'

import Link from 'next/link'
import { ChevronRight, PackageX } from 'lucide-react'
import { Banner, EmptyState } from '@nexus/ui/components'
import { Button, FilterChip, Pill, Skeleton } from '@nexus/ui/primitives'
import { PORTAL_CLAIM_SHOWS } from '@nexus/factory-domain/purchasing/claims/portal'
import type { ClaimCard, ClaimShow, ClaimsRead } from '../api'
import { claimHref, stateTone } from '../model'
import { useClaimWords } from '../words'
import { FootWaits } from '../../../shell/FootWaits'
import '../claims.css'

/** The supplier's claims, newest first: what is wrong, with which goods, what we ask for and where it stands. One press opens one. */
export interface ClaimsViewModel {
  readonly state: 'loading' | 'error' | 'ready'
  readonly read: ClaimsRead | null
  readonly show: ClaimShow
  readonly prefix: string
}

export interface ClaimsActions {
  readonly onShow?: (show: ClaimShow) => void
  readonly onRetry?: () => void
}

export function ClaimsView({ model, actions }: { readonly model: ClaimsViewModel; readonly actions?: ClaimsActions }) {
  const { t } = useClaimWords()
  const { read } = model
  if (model.state === 'loading' && !read)
    return (
      <div className="fw-psc" role="status" aria-busy="true" aria-label={t('state.loading')}>
        <FootWaits />
        <Skeleton height={32} width="50%" />
        <Skeleton height={76} />
        <Skeleton height={76} />
      </div>
    )
  if (model.state === 'error' || !read)
    return (
      <div className="fw-psc">
        <EmptyState title={t('list.failed')} description={t('list.failedBody')} action={<Button onClick={() => actions?.onRetry?.()}>{t('state.retry')}</Button>} />
      </div>
    )
  return (
    <div className="fw-psc">
      <div className="fw-psc-chips" role="group" aria-label={t('list.which')}>
        {PORTAL_CLAIM_SHOWS.map((show) => (
          <FilterChip key={show} pressed={show === model.show} onClick={() => actions?.onShow?.(show)}>
            {t(`list.show.${show}`)} <span className="fw-psc-count">{read.counts[show]}</span>
          </FilterChip>
        ))}
      </div>
      {read.items.length === 0 ? (
        <EmptyState icon={<PackageX size={24} aria-hidden />} title={t(`list.none.${model.show}`)} description={t('list.noneBody')} />
      ) : (
        <ul className="fw-psc-list" aria-label={t('list.title')}>
          {read.items.map((claim) => (
            <ClaimRow key={claim.id} claim={claim} prefix={model.prefix} />
          ))}
        </ul>
      )}
      {read.more ? <Banner tone="info" title={t('list.more', { count: read.items.length })} /> : null}
    </div>
  )
}

function ClaimRow({ claim, prefix }: { readonly claim: ClaimCard; readonly prefix: string }) {
  const { t, locale, qty, day } = useClaimWords()
  const { first } = claim
  const goods = first ? [`${first.name}${first.colour ? `, ${first.colour}` : ''}: ${qty(first.quantity, first.uom)}`, claim.things > 1 ? t('list.andMore', { count: claim.things - 1 }) : null].filter(Boolean).join(' ') : null
  return (
    <li>
      <Link className="fw-psc-row" href={claimHref(prefix, claim.id)}>
        <span className="fw-psc-row-main">
          <span className="fw-psc-row-title">{claim.what?.[locale === 'it' ? 'it' : 'en'] ?? t('claim.title', { number: claim.number })}</span>
          {goods ? <span>{goods}</span> : null}
          <span className="fw-psc-quiet">{[t('claim.title', { number: claim.number }), claim.order ? t('list.order', { number: claim.order.number }) : null, claim.sentAt ? day(claim.sentAt) : null].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="fw-psc-row-side">
          <Pill tone={stateTone(claim.state)}>{t(`state.${claim.state}`)}</Pill>
          {claim.state === 'WAITS_YOU' ? <span className="fw-psc-quiet">{t(`asked.${claim.asked}`)}</span> : null}
        </span>
        <ChevronRight size={16} aria-hidden className="fw-psc-row-go" />
      </Link>
    </li>
  )
}
