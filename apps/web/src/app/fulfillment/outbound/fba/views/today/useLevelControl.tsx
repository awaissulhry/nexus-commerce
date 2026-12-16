'use client'

/**
 * FBA v3 FW-20 — the business level from the header's automation pill (board F30: "Automation: Auto within limits ·
 * next run 02:00 ▾"): Off · Watch · Propose · Auto within limits as menu items, each held with why when it may not be
 * picked (`levelChoices`). Up asks first (a DS Modal; the PUT then carries `confirm: true`); down goes straight. Up to
 * Auto within limits asks in the F33 "Turn on Auto" dialog (FW-21: every requirement, the € named, an "I understand"
 * tick) — the same one from the header pill and from the Rules ladder (`items` and `choices` share this hook's state).
 * One keyed write: PUT /api/fba/inbound/automation/level { mode } (`sendCommand`, one slot per level).
 */
import { useCallback, useState, type ReactNode } from 'react'

import { Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'

import { writeOutcome } from '../../fbaShipments'
import { FBA_RUN_AT_DEFAULT, fbaLevelWords } from '../fbaLevel'
import { TurnOnAutoDialog } from '../rules/TurnOnAutoDialog'
import { errorOf } from '../rules/settingsModel'
import { LEVEL_UP, levelChoices, type BusinessLevel } from './todayModel'

const LEVEL_ROUTE = '/api/fba/inbound/automation/level'
const UNKNOWN = 'The server did not answer in time. It may have done it: look again before you press again.'

export interface LevelMenuItem { id: string; label: string; disabled?: boolean; description?: string; onSelect?: () => void }

/** One step of the F32 ladder: the level, its words, whether it is the level now, why it is held, and the pick. */
export interface LevelStep { level: BusinessLevel; words: string; current: boolean; heldReason: string | null; pick: () => void }

export interface LevelControlOptions {
  level: string | null
  ceiling: string | null | undefined
  autoSwitch: boolean
  isOwner: boolean
  heldReason: string | null
  /** The nightly run time ("02:00"), named in the Turn on Auto dialog. */
  runAt?: string | null
  onChanged: () => void
  onNotice: (n: { tone: 'success' | 'info' | 'warning' | 'danger'; title: string; description?: string } | null) => void
}

export function useLevelControl(o: LevelControlOptions): { items: LevelMenuItem[]; steps: LevelStep[]; confirm: ReactNode } {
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

  const choices = levelChoices(o)
  const pickOf = (c: (typeof choices)[number]) => () => { if (c.needsConfirm) setConfirmTo(c.level); else void send(c.level, false) }
  const items: LevelMenuItem[] = choices.map((c) => ({
    id: `level-${c.level}`,
    label: c.current ? `${c.words} (now)` : `Set ${c.words}`,
    ...(c.heldReason ? { disabled: true, description: c.heldReason } : { onSelect: pickOf(c) }),
  }))
  const steps: LevelStep[] = choices.map((c) => ({ level: c.level, words: c.words, current: c.current, heldReason: c.heldReason, pick: pickOf(c) }))

  const confirm = confirmTo === 'AUTO' ? (
    <TurnOnAutoDialog
      open
      busy={busy}
      autoSwitch={o.autoSwitch}
      runAt={o.runAt || FBA_RUN_AT_DEFAULT}
      onCancel={() => setConfirmTo(null)}
      onConfirm={() => void send('AUTO', true)}
    />
  ) : (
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
  return { items, steps, confirm }
}
