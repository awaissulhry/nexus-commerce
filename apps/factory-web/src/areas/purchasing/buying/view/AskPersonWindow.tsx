'use client'

import { Hand, Send } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Select } from '@nexus/ui/primitives'
import { Textarea } from '../../../../lib/i18n/ds-parts'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { AskPersonState } from '../ask/use-ask-person'
import { useBuyingWords } from '../words'
import '../buying-now.css'

const TITLE = { BUY: 'person.titleBuy', SALES: 'person.titleSales', REPAIR_PRICE: 'person.titlePrice', REPAIR_SEND: 'person.titleSend' } as const
const NOBODY = { BUY: 'person.nobodyBuy', SALES: 'person.nobodySales', REPAIR_PRICE: 'person.nobodyPrice', REPAIR_SEND: 'person.nobodySend' } as const

/** Who is asked and what: the words are ready, the person may change them. View only. */
export function AskPersonWindow({ model, onPerson, onWords, onSend, onClose }: { readonly model: AskPersonState; readonly onPerson: (id: string) => void; readonly onWords: (words: string) => void; readonly onSend: () => void; readonly onClose: () => void }) {
  const t = useBuyingWords()
  const nobody = model.people !== null && model.people.length === 0 && !model.failed
  const held = model.people === null ? t('window.reading') : model.personId === '' ? t('person.nobodyHeld') : model.words.trim() === '' ? t('person.noWords') : null
  return (
    <WindowShell open onClose={onClose} width={520} icon={Hand} tone="violet" title={t(TITLE[model.act])} subtitle={t('person.hint')} act={nobody ? null : { words: t('person.send'), icon: <Send size={14} aria-hidden />, onAct: onSend, held, busy: model.busy }}>
      <div className="fw-bn-stack">
        {model.failed ? <Banner tone="danger" title={t('person.failed')} /> : null}
        {nobody ? (
          <Banner tone="warning" title={t(NOBODY[model.act])} />
        ) : (
          <>
            <Field label={t('person.who')}>
              <Select value={model.personId} onChange={(event) => onPerson(event.target.value)}>
                {(model.people ?? []).map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('person.what')}>
              <Textarea rows={4} maxLength={1000} value={model.words} onChange={(event) => onWords(event.target.value)} />
            </Field>
          </>
        )}
      </div>
    </WindowShell>
  )
}
