'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { ArrowLeftRight, Banknote, CalendarDays, CheckCircle2, Clock3, Coins, FileText, Hourglass, Mail, Minus, Send, TriangleAlert, UserCheck, type LucideIcon } from 'lucide-react'
import { Card, PressableRow } from '@nexus/ui/components'
import { Pill } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import type { TopicId, TopicRow } from '../model'
import '../topics.css'

const ICONS: Readonly<Record<TopicId, LucideIcon>> = { bank: Banknote, terms: CalendarDays, reminders: Mail, deposits: Hourglass, differences: Minus, tax: FileText, taxOffice: Send, currencies: ArrowLeftRight, suppliers: UserCheck, costing: Clock3 }

/** The topics on the left, each with what is true about it now; the picked one on the right. On a phone the list stands above:
 * the one that was asked for (`asked`: pressed, or named by the address) comes into sight. */
export function TopicsFrame({ rows, topic, asked = null, onTopic, children }: { rows: readonly TopicRow[]; topic: TopicId | null; asked?: string | null; onTopic?: (topic: TopicId) => void; children?: ReactNode }) {
  const t = useT('finance-setup')
  const body = useRef<HTMLElement>(null)
  useEffect(() => {
    if (asked && body.current && body.current.getBoundingClientRect().top > window.innerHeight * 0.6) body.current.scrollIntoView({ block: 'start' })
  }, [asked])
  return (
    <div className="fw-fst">
      <Card className="fw-fst-list">
        <nav aria-label={t('topics.label')}>
          {rows.map((row) => {
            const Icon = ICONS[row.id] ?? Coins
            return (
              <PressableRow
                key={row.id}
                current={row.id === topic}
                onClick={() => onTopic?.(row.id)}
                leading={<Icon size={16} aria-hidden />}
                label={
                  <span className="fw-fst-name">
                    <b>{t(`topics.name.${row.id}`)}</b>
                    <span className="fw-fin-hint">{t(row.line.key, row.line.params)}</span>
                  </span>
                }
              >
                {row.state === 'none' ? null : (
                  <Pill tone={row.state === 'ready' ? 'success' : 'warning'} icon={row.state === 'ready' ? <CheckCircle2 size={12} aria-hidden /> : <TriangleAlert size={12} aria-hidden />}>
                    {t(`topics.word.${row.word}`)}
                  </Pill>
                )}
              </PressableRow>
            )
          })}
        </nav>
      </Card>
      <section ref={body} className="fw-fst-body" aria-label={topic ? t(`topics.name.${topic}`) : undefined}>
        {children}
      </section>
    </div>
  )
}
