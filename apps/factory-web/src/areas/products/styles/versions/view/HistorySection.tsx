'use client'

import { ArrowLeftRight, History, Landmark, Layers, Lock, Route as RouteIcon, Ruler } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Pill } from '@nexus/ui/primitives'
import { useLocale } from '../../../../../lib/i18n/provider'
import { PartReading, Quiet, Section } from '../../../../../lib/record-sections/Kit'
import { useWords } from '../../../changes/parts'
import { useProductWords } from '../../record/product-words'
import { historyDetail, historyIcon, historyRowsOf, historyWhat, historyWhen, historyWho, shownRows, type HistoryActions, type HistoryIcon, type HistoryModel, type HistoryWords } from '../history-model'

const ICONS: Readonly<Record<HistoryIcon, typeof History>> = { bank: Landmark, layers: Layers, route: RouteIcon, ruler: Ruler, swap: ArrowLeftRight, history: History }

/**
 * owr-s4-14b item 14 (SP-22 / SP-23; design prototype prod.js:126-131 `prodHistSec`) — "What changed" on Versions & changes, after
 * "Changes asked" (prod.js:110): the section kit's card (history icon, slate, wide, the count, the ⓘ "Every change that a tab of this
 * product wrote …"), newest first, one row per change as the design's `reqrow payrow` (the rows of Revisions and Changes asked): its
 * icon, the bold words, " · from → to", small "<who> · 17/10 08:00", and on the owner's money line the slate flag with a lock "only
 * you see it"; the newest 12, then "n older lines are kept."; none: "No change yet. A change on Materials, Route, Sizes or Cost shows
 * here." It draws one model and fetches nothing.
 */
export function HistorySection({ model, actions }: { model: HistoryModel | undefined; actions?: HistoryActions }) {
  const { t, say } = useProductWords()
  const { t: tc } = useWords()
  const locale = useLocale()
  if (!model) return null
  const part = model.part
  const rows = part.status === 'ready' ? historyRowsOf(part.value) : []
  const { shown, older } = shownRows(rows)
  const words = (list: HistoryWords[]) => list.map(say).join(' → ')
  return (
    <Section
      id="pd-vr-history"
      icon={<History />}
      tone="slate"
      count={rows.length || null}
      title={t('versions.history.title')}
      answer={part.status === 'ready' && rows.length === 0 ? t('versions.history.none') : undefined}
      info={<p>{t('versions.history.info')}</p>}
    >
      {part.status === 'idle' || part.status === 'loading' ? (
        <PartReading rows={2} />
      ) : part.status === 'error' ? (
        <Banner
          tone="danger"
          title={t('versions.history.failed')}
          action={
            <Button size="sm" onClick={() => actions?.onRetry?.()}>
              {t('versions.asks.retry')}
            </Button>
          }
        >
          {tc(part.problem)}
        </Banner>
      ) : shown.length > 0 ? (
        <>
          <ul className="fw-pd-reqs" aria-label={t('versions.history.title')}>
            {shown.map((row) => {
              const Icon = ICONS[historyIcon(row)]
              const detail = historyDetail(row, locale)
              return (
                <li key={row.key} className="fw-pd-req">
                  <Icon size={14} aria-hidden />
                  <span className="fw-pd-req-text">
                    {/* prod.js:128: "<b>what</b> · from → to" */}
                    <span>
                      <b>{say(historyWhat(row))}</b>
                      {detail ? ` · ${words(detail)}` : null}
                    </span>
                    <small>{[say(historyWho(row)), historyWhen(row.at, locale)].join(' · ')}</small>
                  </span>
                  {row.money ? (
                    <Pill tone="neutral" icon={<Lock size={12} aria-hidden />}>
                      {t('versions.history.onlyYou')}
                    </Pill>
                  ) : null}
                </li>
              )
            })}
          </ul>
          {older > 0 ? <Quiet>{t('versions.history.older', { count: older })}</Quiet> : null}
        </>
      ) : null}
    </Section>
  )
}
