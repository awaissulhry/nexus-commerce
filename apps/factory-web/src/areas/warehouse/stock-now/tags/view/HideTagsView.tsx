'use client'

import { Printer } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { QrCode } from '@nexus/ui/components/QrCode/index'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { useLocale } from '../../../../../lib/i18n/provider'
import { quantity } from '../../../../_shared/buying/model'
import { useStockWords } from '../../words'
import '../tags.css'

export interface HideTag {
  readonly id: string
  readonly code: string
  readonly thing: string
  readonly area: string
  readonly uom: string
  readonly lot: string
}
export type HideTagsModel = { readonly status: 'loading' } | { readonly status: 'error' } | { readonly status: 'ready'; readonly number: string; readonly supplier: string; readonly tags: readonly HideTag[] }

/** One label for each hide on ordinary paper: its code to scan and to read, what it is and how big. View only; the browser prints it. */
export function HideTagsView({ model, onRetry }: { readonly model: HideTagsModel; readonly onRetry: () => void }) {
  const t = useStockWords()
  const locale = useLocale()
  if (model.status === 'error') {
    return (
      <Banner
        tone="danger"
        title={t('hideTags.failed')}
        action={
          <Button size="sm" onClick={onRetry}>
            {t('hideTags.again')}
          </Button>
        }
      />
    )
  }
  if (model.status === 'loading') {
    return (
      <div className="fw-ht" aria-busy aria-label={t('hideTags.reading')}>
        <Skeleton height={32} />
        <Skeleton height={120} />
      </div>
    )
  }
  const labels = { copy: t('hideTags.copy'), copied: t('hideTags.copied'), copyFailed: t('hideTags.copyFailed'), loading: t('hideTags.reading'), tooLong: t('hideTags.tooLong') }
  return (
    <article className="fw-ht">
      <header className="fw-ht-head">
        <span>
          <h1>{t('hideTags.title', { count: model.tags.length })}</h1>
          <p>{t('hideTags.meta', { number: model.number, supplier: model.supplier })}</p>
        </span>
        <Button className="fw-ht-print" variant="primary" heldReason={model.tags.length === 0 ? t('hideTags.held') : null} onClick={() => window.print()}>
          <Printer size={14} aria-hidden /> {t('hideTags.print')}
        </Button>
      </header>
      {model.tags.length === 0 ? (
        <p>{t('hideTags.none')}</p>
      ) : (
        <>
          <p className="fw-ht-print">{t('hideTags.foot')}</p>
          <ul className="fw-ht-tags">
            {model.tags.map((tag) => (
              <li key={tag.id}>
                <QrCode value={tag.code} label={t('hideTags.qr', { code: tag.code })} size={96} labels={labels} />
                <span>
                  <b>{tag.code}</b>
                  <span>{tag.thing}</span>
                  <span>
                    {quantity(tag.area, locale)} {t(`uom.${tag.uom}`)}
                  </span>
                  <small>{tag.lot}</small>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </article>
  )
}
