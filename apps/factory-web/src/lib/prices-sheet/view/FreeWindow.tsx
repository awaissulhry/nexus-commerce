'use client'

import { useState } from 'react'
import { Gift } from 'lucide-react'
import { Field } from '@nexus/ui/components'
import { Input } from '@nexus/ui/primitives'
import type { Translate } from '../../i18n/messages'
import { WindowShell } from '../../window-shell/view/WindowShell'

/**
 * "Why is it free?": a price of 0 is invoiced at 0, so its words are asked before it is saved, here as in the order's own price window. They
 * stand in the history beside the price. Sends nothing itself.
 */
export const WHY_MIN = 3
export function FreeWindow({ name, t, busy, onSave, onClose }: { readonly name: string; readonly t: Translate; readonly busy: boolean; readonly onSave: (why: string) => void; readonly onClose: () => void }) {
  const [why, setWhy] = useState('')
  const words = why.trim()
  return (
    <WindowShell
      open
      onClose={onClose}
      width={520}
      icon={Gift}
      tone="yellow"
      title={t('free.title')}
      subtitle={name}
      act={{ words: t('free.save'), onAct: () => onSave(words), busy, ...(words.length < WHY_MIN ? { held: t('free.held') } : {}) }}
    >
      <Field label={t('free.label')} hint={t('free.hint')} required>
        <Input autoFocus value={why} maxLength={300} placeholder={t('free.example')} onChange={(event) => setWhy(event.target.value)} />
      </Field>
    </WindowShell>
  )
}
