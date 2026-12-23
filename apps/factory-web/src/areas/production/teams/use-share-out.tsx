'use client'

import { useCallback, useRef, useState, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi } from '../../../lib/session/context'
import { ActKeys } from '../../../lib/team-hand/act-keys'
import { namedWarnings, shareOutRequest, stoppedBasketsOf, type ShareGiveBody, type SharedOut, type StoppedBasket } from '../../../lib/team-hand/give-many'
import { undoGiveOrderRequest } from '../../../lib/team-hand/requests'
import { useUndo } from '../../../lib/undo/use-undo'
import { overrideWarningsOf, type OverrideWarning } from '../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../lib/window-shell/view/DoItAnywayWindow'
import { sendHand } from '../hand/api'
import { handLost, handRefusalWords, handWarningWords, HAND_NS } from '../hand/model'
import { TEAMS_NOW_NS } from './now-model'

/**
 * Baskets to people in ONE press with ONE Undo, for the Teams page's "Give…" (one person) and "Share out…" (many). All or nothing: a basket
 * taken meanwhile stops the press, and `stopped` names it for its row. The warnings of all of them are asked in one window, each with its
 * person. The Undo says when something of it had to stay.
 */
export interface ShareOut {
  readonly busy: boolean
  readonly problem: string | null
  readonly send: (gives: readonly ShareGiveBody[], say: { readonly button: string; readonly done: string }) => void
  readonly clear: () => void
  readonly window: ReactNode
}

export function useShareOut({ onDone, onChanged, onStopped }: { readonly onDone: () => void; readonly onChanged: () => void; readonly onStopped: (stopped: readonly StoppedBasket[]) => void }): ShareOut {
  const api = useOfficeApi()
  const locale = useLocale()
  const t = useT(TEAMS_NOW_NS)
  const th = useT(HAND_NS)
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [held, setHeld] = useState<{ readonly button: string; readonly warnings: readonly OverrideWarning[]; readonly go: (override: OverrideInput) => void } | null>(null)
  const keys = useRef(new ActKeys())

  const send = useCallback(
    async (gives: readonly ShareGiveBody[], say: { readonly button: string; readonly done: string }, override: OverrideInput | null = null): Promise<void> => {
      const request = keys.current.keyed(shareOutRequest(gives, {}, override))
      setBusy(true)
      setProblem(null)
      try {
        const answer: SharedOut = await sendHand(api, request)
        keys.current.answered(request, false)
        setHeld(null)
        onDone()
        doneWithUndo({
          message: say.done,
          undo: async (key) => {
            const back = await sendHand(api, { ...undoGiveOrderRequest(answer.groupId), idempotencyKey: key })
            if (back.changed.length === 0) return 'undone'
            toast(t('said.undonePart', { count: back.changed.length }), 'warning')
            return 'said'
          },
          refusal: (error) => handRefusalWords(error, th),
          onAnswer: onChanged,
        })
        onChanged()
      } catch (error) {
        const lost = handLost(error)
        keys.current.answered(request, lost)
        const warnings = overrideWarningsOf(error)
        if (warnings) {
          const codes = [...new Set([...(override?.codes ?? []), ...warnings.map((warning) => warning.code)])]
          // One person is named by the window's own button; several are named one by one.
          const words = handWarningWords(warnings, th)
          setHeld({ button: say.button, warnings: gives.length > 1 ? namedWarnings(error, words) : words, go: (next) => void send(gives, say, { ...next, codes }) })
          return
        }
        setHeld(null)
        const stopped = stoppedBasketsOf(error)
        if (stopped) onStopped(stopped)
        setProblem(stopped ? [...stopped.map((one) => one.words[locale === 'it' ? 'it' : 'en']), t('share.nothingGiven')].join(' ') : handRefusalWords(error, th))
        if (!lost) onChanged()
      } finally {
        setBusy(false)
      }
    },
    [api, doneWithUndo, locale, onChanged, onDone, onStopped, t, th, toast],
  )

  return {
    busy,
    problem,
    send: (gives, say) => void send(gives, say),
    clear: () => setProblem(null),
    window: held ? <DoItAnywayWindow open onClose={() => setHeld(null)} warnings={held.warnings} act={{ words: held.button, run: held.go, busy }} /> : null,
  }
}
