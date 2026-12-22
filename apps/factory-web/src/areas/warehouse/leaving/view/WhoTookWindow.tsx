'use client'

import { useState, type ReactElement } from 'react'
import { Check, UserRound } from 'lucide-react'
import { Field } from '@nexus/ui/components'
import { Input } from '@nexus/ui/primitives'
import { COLLECTION_LIMITS, PLATE } from '@nexus/factory-domain/shipping/collection/rules'
import { useT } from '../../../../lib/i18n/provider'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { LEAVING_NS, numbers, type LeavingRow } from '../model'

export interface WhoTook {
  readonly name: string
  readonly plate: string
}

/** The customer fetches the goods: who took them (asked once for all they take), and the plate when it is known. The note they signed is added later. */
export function WhoTookWindow({ rows, busy, onClose, onGo }: { readonly rows: readonly LeavingRow[]; readonly busy: boolean; readonly onClose: () => void; readonly onGo: (who: WhoTook) => void }): ReactElement {
  const t = useT(LEAVING_NS)
  const [who, setWho] = useState<WhoTook>({ name: '', plate: '' })
  const plate = who.plate.trim().toUpperCase().replace(/\s+/g, ' ')
  const held = who.name.trim() === '' ? t('took.nameFirst') : plate !== '' && !PLATE.test(plate) ? t('took.plateWrong') : null
  return (
    <WindowShell open onClose={onClose} icon={UserRound} title={t('took.title')} subtitle={[rows[0]?.customer, numbers(rows)].filter(Boolean).join(' · ')} act={{ words: t('took.go', { count: rows.length }), onAct: () => onGo({ name: who.name.trim(), plate }), busy, held, icon: <Check size={14} aria-hidden /> }}>
      <div className="fw-leaving">
        <Field label={t('took.name')}>
          <Input value={who.name} maxLength={COLLECTION_LIMITS.name} autoComplete="off" autoFocus onChange={(event) => setWho({ ...who, name: event.target.value })} />
        </Field>
        <Field label={t('took.plate')} hint={t('took.plateHint')}>
          <Input value={who.plate} maxLength={COLLECTION_LIMITS.plate} autoComplete="off" onChange={(event) => setWho({ ...who, plate: event.target.value })} />
        </Field>
        <p>{t('took.later')}</p>
      </div>
    </WindowShell>
  )
}
