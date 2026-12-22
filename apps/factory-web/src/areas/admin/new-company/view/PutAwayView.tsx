'use client'

import Link from 'next/link'
import { Archive } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Skeleton } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { CompanyStart } from '../api'
import { awayHeld, NS, standingHref } from '../model'
import '../new-company.css'

/** "Put it away": the company and its sites leave every list in one press; while something still stands there the window says what. */
export interface PutAwayModel {
  readonly name: string
  /** Null: being read. */
  readonly start: CompanyStart | null
  readonly failed: boolean
  readonly busy: boolean
  readonly problem: string | null
  /** The person works in this company now: where the app takes them after the press. */
  readonly leaveTo: string | null
  readonly may: (right: string) => boolean
}

export function PutAwayView({ model, onClose, onGo }: { readonly model: PutAwayModel; readonly onClose?: () => void; readonly onGo?: () => void }) {
  const t = useT(NS)
  const { start, name } = model
  const held = start ? awayHeld(start) : null
  const sites = start?.sites.filter((site) => site.status === 'ACTIVE').length ?? 0
  return (
    <WindowShell open onClose={() => onClose?.()} icon={Archive} tone="slate" title={t('away.title', { name })} width={520} act={start && held === null ? { words: t('away.go'), onAct: () => onGo?.(), busy: model.busy } : null}>
      <div className="fw-nc-away">
        {model.problem && <Banner tone="danger" title={t(model.problem)} />}
        {model.failed && <Banner tone="danger" title={t('away.failed')} />}
        {!start && !model.failed && (
          <div aria-busy="true" aria-label={t('away.reading')}>
            <Skeleton height={80} />
          </div>
        )}
        {start && (held === 'last' || held === 'right') && <Banner tone="info" title={t(`away.${held}`)} />}
        {start && held === 'standing' && (
          <>
            <p>{t('away.standing', { name })}</p>
            <ul>
              {start.putAway.standing.map((row) => {
                const words = t(`standing.${row.what}`, { count: row.count })
                const href = standingHref(row.what, start.company.code, model.may)
                const more = row.names.length > 0 ? row.count - row.names.length : 0
                return (
                  <li key={row.what}>
                    {href ? <Link href={href}>{words}</Link> : words}
                    {row.names.length > 0 && (
                      <span className="fw-nc-names">
                        {': '}
                        {row.names.join(', ')}
                        {more > 0 ? ` ${t('away.more', { count: more })}` : ''}
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          </>
        )}
        {start && held === null && (
          <>
            <p>{t('away.body', { name, count: sites })}</p>
            <p className="fw-nc-note">{t('away.code', { code: start.company.code })}</p>
            {model.leaveTo && <Banner tone="info" title={t('away.leave', { name, other: model.leaveTo })} />}
          </>
        )}
      </div>
    </WindowShell>
  )
}
