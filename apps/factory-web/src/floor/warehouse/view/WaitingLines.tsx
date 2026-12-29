'use client'

import { CloudOff, CloudUpload, TriangleAlert } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorLanguage } from '../../../lib/floor-words/provider'
import { useT } from '../../../lib/i18n/provider'
import type { PressesSnapshot, WaitingPress } from '../waiting-press'
import { own, WAREHOUSE_NS } from './parts'

/** On every page but its own: a press of the warehouse that the office has not answered yet, or said no to. One tap opens it. */
export function WaitingLines({ waiting, arrived, onOpen }: { readonly waiting: readonly WaitingPress[]; readonly arrived: PressesSnapshot['arrived']; readonly onOpen: (path: string) => void }) {
  const t = useT(WAREHOUSE_NS)
  const locale = useFloorLanguage() ?? 'en'
  return (
    <>
      {arrived ? (
        <p role="status" className="fw-floor-notice" data-tone="success">
          <span className="fw-floor-inline-icon" aria-hidden="true">
            <CloudUpload />
          </span>
          {t('waiting.arrived', { what: t(`waiting.what.${arrived.what}`), name: own(arrived.name, locale) })}
        </p>
      ) : null}
      {waiting.map((press) => (
        <div key={press.key} role="status" className="fw-floor-notice fw-floor-notice-card" data-tone={press.refused === undefined ? 'warning' : 'danger'}>
          <span className="fw-floor-inline-icon" aria-hidden="true">
            {press.refused === undefined ? <CloudOff /> : <TriangleAlert />}
          </span>
          <span className="fw-floor-notice-card-text">
            <strong>{t(press.refused === undefined ? 'waiting.title' : 'waiting.refused', { what: t(`waiting.what.${press.what}`), name: own(press.name, locale) })}</strong>
            <span>{press.refused ?? t(press.needsPage ? 'waiting.opens' : 'waiting.text')}</span>
          </span>
          <FloorButton size="md" variant="secondary" onClick={() => onOpen(press.path)}>
            {t('waiting.open')}
          </FloorButton>
        </div>
      ))}
    </>
  )
}
