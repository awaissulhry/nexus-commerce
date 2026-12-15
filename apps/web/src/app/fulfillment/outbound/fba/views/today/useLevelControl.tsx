'use client'

/**
 * FBA v3 FW-20 — the business level from the header's automation pill (board F30: "Automation: Auto within limits ·
 * next run 02:00 ▾"): Off · Watch · Propose · Auto within limits as menu items, each held with why when it may not be
 * picked (`levelChoices`). Up asks first (a DS Modal; the PUT then carries `confirm: true`); down goes straight.
 * One keyed write: PUT /api/fba/inbound/automation/level { mode } (`sendCommand`, one slot per level).
 */
import { useCallback, useState, type ReactNode } from 'react'

import { Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'

import { writeOutcome } from '../../fbaShipments'
import { fbaLevelWords } from '../fbaLevel'
import { errorOf } from '../rules/settingsModel'
import { LEVEL_UP, levelChoices, type BusinessLevel } from './todayModel'

const LEVEL_ROUTE = '/api/fba/inbound/automation/level'
const UNKNOWN = 'The server did not answer in time. It may have done it: look again before you press again.'

export interface LevelMenuItem { id: string; label: string; disabled?: boolean; description?: string; onSelect?: () => void }

export interface LevelControlOptions {
  level: string | null
  ceiling: string | null | undefined
  autoSwitch: boolean
  isOwner: boolean
  heldReason: string | null
  onChanged: () => void
  onNotice: (n: { tone: 'success' | 'info' | 'warning' | 'danger'; title: string; description?: string } | null) => void
}

export function useLevelControl(o: LevelControlOptions): { items: LevelMenuItem[]; confirm: ReactNode } {
  const [confirmTo, setConfirmTo] = useState<BusinessLevel | null>(null)
  const [busy, setBusy] = useState(false)
  const { onChanged, onNotice } = o
  const send = useCallback(async (to: BusinessLevel, confirm: boolean) => {
    setBusy(true)
    try {
      const { response, body } = await sendCommand(commandKeyFor(`fba-auto-level:${to}`), `${getBackendUrl()}${LEVEL_ROUTE}`, {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: to, confirm }),
      })
      const outcome = writeOutcome(response.status, body)
      if (outcome === 'unknown') onNotice({ tone: 'warning', title: 'Not sure the level changed', description: UNKNOWN })
      else if (outcome === 'refused') onNotice({ tone: 'danger', title: 'The level did not change', description: errorOf(response.status, body) })
      else onNotice({ tone: 'success', title: `Automation level: ${fbaLevelWords(to)}`, description: 'It counts from the next run.' })
    } catch {
      onNotice({ tone: 'warning', title: 'Not sure the level changed', description: UNKNOWN })
    } finally {
      setBusy(false); setConfirmTo(null); onChanged()
    }
  }, [onChanged, onNotice])

  const items: LevelMenuItem[] = levelChoices(o).map((c) => ({
    id: `level-${c.level}`,
    label: c.current ? `${c.words} (now)` : `Set ${c.words}`,
    ...(c.heldReason ? { disabled: true, description: c.heldReason } : {
      onSelect: () => { if (c.needsConfirm) setConfirmTo(c.level); else void send(c.level, false) },
    }),
  }))

  const confirm = (
    <Modal
      open={confirmTo !== null}
      onClose={() => setConfirmTo(null)}
      size="sm"
      title={confirmTo ? LEVEL_UP.title(confirmTo) : ''}
      footer={(
        <>
          <Button onClick={() => setConfirmTo(null)}>Cancel</Button>
          <Button variant="primary" heldReason={busy ? 'Saving…' : null} onClick={() => { if (confirmTo) void send(confirmTo, true) }}>
            {confirmTo ? LEVEL_UP.yes(confirmTo) : ''}
          </Button>
        </>
      )}
    >
      <p>{confirmTo ? LEVEL_UP.text(confirmTo) : ''}</p>
    </Modal>
  )
  return { items, confirm }
}
