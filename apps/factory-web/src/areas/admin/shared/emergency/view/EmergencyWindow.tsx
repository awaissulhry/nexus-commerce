'use client'

import { useState } from 'react'
import { PhoneCall } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../lib/i18n/provider'
import { numberHeld, type SiteEmergency } from '../emergency'

/**
 * Another number to call when someone is badly hurt: one field, one press. It says where the number shows, and what the site started with.
 * Draws; the page writes.
 */
export function EmergencyWindow({ site, busy, problem, onClose, onSave }: { site: Pick<SiteEmergency, 'number' | 'start'> & { readonly name: string }; busy: boolean; problem: string | null; onClose: () => void; onSave: (number: string) => void }) {
  const t = useT('factory-setup')
  const ta = useT('admin')
  const [number, setNumber] = useState(site.number)
  const bad = numberHeld(number)
  const held = busy ? ta('common.saving') : bad ? t(bad) : null
  const save = () => {
    if (!held) onSave(number)
  }
  return (
    <Modal
      open
      onClose={onClose}
      icon={PhoneCall}
      tone="red"
      size="sm"
      busy={busy}
      title={t('emergency.title', { name: site.name })}
      footer={
        <>
          <Button onClick={onClose}>{ta('common.cancel')}</Button>
          <Button variant="primary" heldReason={held} onClick={save}>
            {t('emergency.save')}
          </Button>
        </>
      }
    >
      <div className="fw-adm-modal-body">
        {problem && <Banner tone="danger" title={ta(problem)} />}
        <Field label={t('emergency.label')} hint={t('emergency.hint', { start: site.start })} error={number !== '' && bad ? t(bad) : undefined}>
          <Input
            type="tel"
            inputMode="tel"
            autoComplete="off"
            maxLength={20}
            value={number}
            disabled={busy}
            onChange={(event) => setNumber(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') save()
            }}
          />
        </Field>
      </div>
    </Modal>
  )
}
