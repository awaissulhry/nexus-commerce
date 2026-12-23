'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { NoReportReason } from '@nexus/factory-domain/safety/incidents/hurt-calls'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useOfficeApi } from '../../../../lib/session/context'
import { useUndo } from '../../../../lib/undo/use-undo'
import { problemOf } from '../model'
import { useWhen, useWords } from '../view/parts'
import { closeHurtCall, readHurtCalls, sayNoReport, setReportCall, takeBackNoReport, type HurtCall, type HurtCalls } from './api'
import { HurtCallWindow } from './HurtCallWindow'
import { cameWords, HurtCallsView } from './HurtCallsView'

/**
 * The calls for a hurt person without a report, above the list of incidents. "No report" and "It is this one" are one press each, with an
 * Undo; "Make the report" opens the window of the page, filled with what the call knows. A read that fails shows nothing: the bell and
 * Today say it too. `version` of a report: the list row's.
 */
export function HurtCallsBlock({ siteId, turn, onReport, onChanged }: { siteId: string | null; /** Goes up when the page reads again. */ turn: number; /** `came`: who came to help, in words for the draft. */ onReport: (call: HurtCall, came: string) => void; onChanged: () => void }) {
  const api = useOfficeApi()
  const t = useWords()
  const when = useWhen()
  const { doneWithUndo } = useUndo()
  const [found, setFound] = useState<HurtCalls>({ calls: [], more: false })
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [opened, setOpened] = useState<string | null>(null)
  const asked = useRef(0)

  const read = useCallback(() => {
    const mine = ++asked.current
    return readHurtCalls(api, siteId).then(
      (value) => {
        if (mine === asked.current) setFound(value)
      },
      () => undefined,
    )
  }, [api, siteId])
  useEffect(() => {
    void read()
  }, [read, turn])

  const press = async (call: HurtCall, act: () => Promise<() => Promise<unknown>>, said: string) => {
    if (busy) return
    setBusy(call.id)
    setProblem(null)
    try {
      const back = await act()
      doneWithUndo({
        message: said,
        undo: async () => {
          await back()
        },
        onAnswer: () => {
          void read()
          onChanged()
        },
      })
      onChanged()
    } catch (error) {
      setProblem(problemOf(error).key)
    }
    await read()
    setBusy(null)
  }

  return (
    <>
      <HurtCallsView
        model={{ calls: found.calls, more: found.more, busy, problem, now: new Date().toISOString() }}
        actions={{
          onOpen: (call) => setOpened(call.id),
          onReport: (call) => onReport(call, call.came.some((one) => !one.withdrew) ? t('hurtCall.cameInReport', { people: cameWords(call.came, t, when.time) }) : ''),
          onClose: (call) => {
            if (busy) return
            setBusy(call.id)
            setProblem(null)
            void closeHurtCall(api, call.id, newIdempotencyKey())
              .then(onChanged, (error: unknown) => setProblem(problemOf(error).key))
              .then(read)
              .finally(() => setBusy(null))
          },
          onNoReport: (call, reason: NoReportReason) =>
            void press(
              call,
              async () => {
                await sayNoReport(api, call.id, reason, newIdempotencyKey())
                return () => takeBackNoReport(api, call.id, newIdempotencyKey())
              },
              t('hurtCall.saidNone'),
            ),
          onIsReport: (call, report) =>
            void press(
              call,
              async () => {
                const now = await setReportCall(api, report.id, { version: report.version, callId: call.id }, newIdempotencyKey())
                return () => setReportCall(api, report.id, { version: now.version, callId: null }, newIdempotencyKey())
              },
              t('hurtCall.saidIs', { number: report.number }),
            ),
        }}
      />
      {opened ? <HurtCallWindow callId={opened} onClose={() => setOpened(null)} /> : null}
    </>
  )
}
