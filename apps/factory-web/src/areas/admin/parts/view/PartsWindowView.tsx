'use client'

import { Blocks } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Skeleton, Toggle } from '@nexus/ui/primitives'
import type { Part } from '@nexus/factory-domain/org/parts'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { PartFact } from '../api'
import '../parts.css'

/** "Parts we use": every part with one plain sentence, why it is on or off, and its switch. It draws one model and fetches nothing. */
export const NS = 'company-parts'

export interface PartsModel {
  readonly state: 'loading' | 'ready' | 'failed'
  /** Named when the person works in more than one company: the parts are this company's. */
  readonly company: string | null
  readonly parts: readonly PartFact[]
  readonly mayChange: boolean
  /** The switch being saved. */
  readonly busy: Part | null
  readonly problem: string | null
}

export interface PartsActions {
  readonly onSwitch?: (fact: PartFact, on: boolean) => void
  readonly onRetry?: () => void
  readonly onClose?: () => void
}

export function PartsWindowView({ model, actions }: { model: PartsModel; actions?: PartsActions }) {
  const t = useT(NS)
  const locale = useLocale()
  const why = (fact: PartFact): string => {
    if (fact.chosen === null) return t(fact.inUse ? 'why.inUse' : 'why.unused')
    const state = fact.chosen ? 'on' : 'off'
    const said = fact.changedBy && fact.changedAt ? t(`why.${state}`, { name: fact.changedBy.name, day: formatDate(fact.changedAt, { locale }) }) : t(`why.${state}Plain`)
    return !fact.chosen && fact.inUse ? `${said} · ${t('why.stillHas')}` : said
  }
  return (
    <WindowShell open onClose={() => actions?.onClose?.()} title={model.company ? t('of', { name: model.company }) : t('title')} icon={Blocks} size="lg" leave={t('close')}>
      <div className="fw-parts">
        <p className="fw-parts-body">{t('body')}</p>
        {model.problem && <Banner tone="danger" title={t(model.problem)} />}
        {model.state === 'failed' && <Banner tone="danger" title={t('failed')} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{t('retry')}</Button>} />}
        {model.state === 'loading' && (
          <div role="status" aria-label={t('reading')} className="fw-parts-wait">
            <Skeleton height={52} />
            <Skeleton height={52} />
            <Skeleton height={52} />
          </div>
        )}
        {model.state === 'ready' && !model.mayChange && <Banner tone="info" title={t('look')} />}
        {model.parts.length > 0 && (
          <ul className="fw-parts-list">
            {model.parts.map((fact) => (
              <li key={fact.part} data-on={fact.on || undefined}>
                <span className="fw-parts-words">
                  <strong id={`fw-part-${fact.part}`}>{t(`part.${fact.part}`)}</strong>
                  <span>{t(`does.${fact.part}`)}</span>
                  <small>{why(fact)}</small>
                </span>
                <Toggle checked={fact.on} disabled={!model.mayChange || model.busy !== null} aria-label={t(`part.${fact.part}`)} onChange={(on) => actions?.onSwitch?.(fact, on)} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </WindowShell>
  )
}
