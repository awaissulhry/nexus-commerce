'use client'

import { useState } from 'react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import type { TakeBackView } from '@nexus/factory-domain/imports/take-back'
import { useT } from '../../../../lib/i18n/provider'
import '../../shared/admin.css'
import '../import.css'

export interface TakeBackModel {
  /** Null: not read yet. */
  readonly look: TakeBackView | null
  readonly problem: string | null
  readonly busy: boolean
}
export interface TakeBackActions {
  readonly onTake?: () => void
  readonly onBring?: () => void
  readonly onRetry?: () => void
}

/** The names of a list, the first ones at once and the rest with a press (`open`: its words with the number); a press closes it again. */
function Names({ lines, count, first, open }: { lines: readonly { readonly key: string; readonly words: string }[]; count: number; first: number; open: string }) {
  const t = useT('admin-import')
  const [all, setAll] = useState(false)
  const shown = all ? lines : lines.slice(0, first)
  return (
    <>
      {shown.length > 0 && (
        <ul className="fw-adm-list">
          {shown.map((line) => (
            <li key={line.key} className="fw-adm-imp-p">
              {line.words}
            </li>
          ))}
          {all && count > lines.length && <li className="fw-adm-imp-p">{t('imp.back.more', { count: count - lines.length })}</li>}
        </ul>
      )}
      {count > first && (
        <div className="fw-adm-actions">
          <Button size="xs" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? t('imp.back.less') : open}
          </Button>
        </div>
      )}
    </>
  )
}

/** Of what stays, and of what cannot come back, this many are named at once: they are what somebody must know before the press. */
const FIRST = 5

/** What a press takes away, what stays and why, and the press; of an import that was taken back, the way back. Fetches nothing (take-back/TakeBack). */
export function TakeBackSection({ model, actions }: { model: TakeBackModel; actions?: TakeBackActions }) {
  const t = useT('admin-import')
  const ta = useT('admin')
  const { look, problem, busy } = model
  const said = problem && (
    <Banner tone="danger" title={ta(problem)}>
      {!look && (
        <Button size="xs" onClick={() => actions?.onRetry?.()}>
          {ta('common.retry')}
        </Button>
      )}
    </Banner>
  )
  if (!look) return <section className="fw-adm-imp-section" aria-label={t('imp.back.title')}>{said || <p className="fw-adm-hint" role="status">{t('imp.back.reading')}</p>}</section>
  const taken = look.state === 'TAKEN'
  const goes = look.products + look.lists + look.skus > 0
  const what = [
    ...(look.products > 0 ? [t('imp.back.products', { count: look.products })] : []),
    ...(look.lists > 0 ? [t('imp.back.lists', { count: look.lists })] : []),
    ...(look.skus > 0 ? [t('imp.back.skus', { count: look.skus })] : []),
  ].join(', ')
  const held = busy ? t('imp.held.busy') : !look.may ? t('imp.held.noApplyRight') : null
  const named = (entry: { readonly code: string; readonly name: string }) => `${entry.code} · ${entry.name}`
  return (
    <section className="fw-adm-imp-section" aria-label={t(taken ? 'imp.back.takenTitle' : 'imp.back.title')}>
      <h3 className="fw-adm-imp-h3">{t(taken ? 'imp.back.comesTitle' : 'imp.back.title')}</h3>
      {said}
      <div role="status">
        <p className="fw-adm-imp-p">{goes ? t(taken ? 'imp.back.comes' : 'imp.back.goes', { what }) : t(taken ? 'imp.back.noWay' : look.staysCount > 0 ? 'imp.back.nothing' : 'imp.back.nothingLeft')}</p>
        {goes && look.changed > 0 && <p className="fw-adm-imp-p">{t(taken ? 'imp.back.changedBack' : 'imp.back.changed', { count: look.changed })}</p>}
        {goes && look.staysCount > 0 && <p className="fw-adm-imp-p">{t('imp.back.stay', { count: look.staysCount })}</p>}
        {goes && look.lost.length > 0 && <p className="fw-adm-imp-p">{t('imp.back.lose', { count: look.lost.length })}</p>}
      </div>
      {goes && (
        <div className="fw-adm-actions">
          <Button {...(taken ? {} : { variant: 'danger-outline' as const })} heldReason={held} onClick={() => (taken ? actions?.onBring?.() : actions?.onTake?.())}>
            {t(taken ? 'imp.back.bring' : 'imp.back.take')}
          </Button>
        </div>
      )}
      {look.lost.length > 0 && (
        <>
          <h4 className="fw-adm-imp-h3">{t('imp.back.lostTitle')}</h4>
          <Names key={`lost-${look.state}`} lines={look.lost.map((entry) => ({ key: entry.id, words: named(entry) }))} count={look.lost.length} first={FIRST} open={t('imp.back.all', { count: look.lost.length })} />
        </>
      )}
      {look.staysCount > 0 && (
        <>
          <h4 className="fw-adm-imp-h3">{t('imp.back.staysTitle')}</h4>
          <Names
            key={`stays-${look.state}`}
            lines={look.stays.map((entry) => ({ key: entry.id, words: `${entry.kind === 'LIST' ? t('imp.back.list', { name: entry.name }) : named(entry)}: ${t(`imp.back.why.${entry.why}`)}` }))}
            count={look.staysCount}
            first={FIRST}
            open={t('imp.back.all', { count: look.staysCount })}
          />
        </>
      )}
      {look.names.length > 0 && <Names key={`goes-${look.state}`} lines={look.names.map((entry) => ({ key: entry.id, words: named(entry) }))} count={look.products} first={0} open={t('imp.back.which', { count: look.products })} />}
    </section>
  )
}
