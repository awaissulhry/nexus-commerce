'use client'

import { useMemo } from 'react'
import Link from 'next/link'
import { AlertTriangle, Check, Clock, HelpCircle } from 'lucide-react'
import { Card } from '@nexus/ui/components'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { useT } from '../../../lib/i18n/provider'
import { MachineTabs } from '../_tabs/MachineTabs'
import type { PaperLine, PapersModel, Tone } from './model'
import '../repairs/repairs.css'

const ICON: Readonly<Record<Tone, typeof Check>> = { ok: Check, soon: Clock, missing: AlertTriangle, unread: HelpCircle }
const TONE: Readonly<Record<Tone, string>> = { ok: 'success', soon: 'warning', missing: 'danger', unread: 'neutral' }

/** Machines & safety › Safety papers: one line for each paper of the law, what is missing first. View only. */
export function PapersView({ model }: { readonly model: PapersModel }) {
  const t = useT('plant-repairs')
  const { lines, prefix } = model
  const missing = useMemo(() => lines?.filter((one) => one.tone === 'missing').length ?? 0, [lines])
  return (
    <div className="fw-repair">
      <div className="fw-repair-top">
        <MachineTabs on="papers" prefix={prefix} tabs={model.tabs} counts={{ papers: missing || null }} />
      </div>
      <Card>
        <div className="fw-repair-intro">
          <strong>{t('papers.title')}</strong>
          <span className="fw-repair-hint">{t('papers.sub')}</span>
        </div>
        {lines === null ? (
          <div className="fw-repair-wait" role="status" aria-label={t('papers.loading')}>
            <Skeleton height={44} />
            <Skeleton height={44} />
            <Skeleton height={44} />
          </div>
        ) : (
          <ul className="fw-repair-lines">
            {lines.map((one) => (
              <Line key={one.id} line={one} prefix={prefix} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}

function Line({ line, prefix }: { readonly line: PaperLine; readonly prefix: string }) {
  const t = useT('plant-repairs')
  const Icon = ICON[line.tone]
  const name = t(`papers.${line.id}.name`)
  const act = line.act ? t(`papers.${line.act}`) : t('papers.open')
  return (
    <li className="fw-repair-line" data-tone={TONE[line.tone]}>
      <span className="fw-repair-tile-icon">
        <Icon size={16} aria-hidden />
      </span>
      <span className="fw-repair-two">
        <strong>{name}</strong>
        <span className="fw-repair-hint">{line.said.map((one) => t(`papers.${one.key}`, one.count === undefined ? undefined : { count: one.count })).join(' · ')}</span>
      </span>
      <Button size="sm" variant={line.tone === 'missing' && line.act ? 'primary' : 'secondary'} asChild>
        <Link href={`${prefix}${line.href}`} aria-label={`${act} ${name}`}>
          {act}
        </Link>
      </Button>
    </li>
  )
}
