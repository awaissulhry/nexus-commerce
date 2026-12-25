'use client'

import { useState } from 'react'
import { Card, KeyValue } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { SiteEmergency } from '../emergency'
import { EmergencyWindow } from './EmergencyWindow'
import '../../../kit/list.css'

/** The site's number to call when someone is badly hurt, on the site's own page: what the floor shows now, "Yes, it is right" until somebody said so, and "Change…". */
export function EmergencyCard(props: { emergency: SiteEmergency; name: string; editable: boolean; /** The key of what went wrong (`admin`), or null when it is saved. */ onChange?: (number: string) => Promise<string | null> }) {
  return (
    <WithMessages namespaces={['factory-setup']}>
      <Inside {...props} />
    </WithMessages>
  )
}

function Inside({ emergency, name, editable, onChange }: Parameters<typeof EmergencyCard>[0]) {
  const t = useT('factory-setup')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const save = async (number: string, inWindow: boolean) => {
    if (busy || !onChange) return
    setBusy(true)
    setProblem(null)
    const wrong = await onChange(number)
    setBusy(false)
    if (wrong === null) setOpen(false)
    else if (inWindow) setProblem(wrong)
  }
  return (
    <Card header={t('point.emergency')} headingLevel={2} padded>
      <div className="fw-adm-toggles">
        <KeyValue labelCase="sentence" items={[{ label: t('emergency.label'), value: emergency.number, hint: emergency.confirmed ? t('emergency.hint', { start: emergency.start }) : t('emergency.ask') }]} />
        {editable && (
          <span className="fw-adm-inline">
            {!emergency.confirmed && (
              <Button size="sm" variant="primary" disabled={busy} onClick={() => void save(emergency.number, false)}>
                {t('emergency.right')}
              </Button>
            )}
            <Button size="sm" disabled={busy} onClick={() => setOpen(true)}>
              {t('emergency.change')}
            </Button>
          </span>
        )}
      </div>
      {open && <EmergencyWindow site={{ ...emergency, name }} busy={busy} problem={problem} onClose={() => setOpen(false)} onSave={(number) => void save(number, true)} />}
    </Card>
  )
}
