'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { RefusedAwayReason } from '@nexus/factory-domain/safety/incidents/refused-reports'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useOfficeApi } from '../../../../lib/session/context'
import { useUndo } from '../../../../lib/undo/use-undo'
import { problemOf, readProblemOf } from '../model'
import { useWords } from '../view/parts'
import { bringRefusedBack, openRefusedReport, putRefusedAway, readRefusedReports, reportFromRefused, type RefusedReport, type RefusedReports } from './api'
import { RefusedActs, RefusedOpenedView, RefusedView, type RefusedActions, type RefusedOpened } from './RefusedView'

/** The reports that did not arrive, above the list: read again when the list is, after each press, and when the page is looked at again. */
export function RefusedBlock({ siteId, prefix, turn, onChanged }: { siteId: string | null; prefix: string; turn: number; onChanged: () => void }) {
  const api = useOfficeApi()
  const t = useWords()
  const router = useRouter()
  const { doneWithUndo } = useUndo()
  const [found, setFound] = useState<RefusedReports>({ reports: [], more: false })
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [open, setOpen] = useState<RefusedReport | null>(null)
  const asked = useRef(0)
  /** The same press again after a lost answer is one press. */
  const keys = useRef(new Map<string, string>())
  const keyOf = (what: string) => keys.current.get(what) ?? (keys.current.set(what, newIdempotencyKey()), keys.current.get(what)!)

  const read = useCallback(() => {
    const mine = ++asked.current
    return readRefusedReports(api, siteId).then(
      (value) => {
        if (mine === asked.current) setFound(value)
      },
      () => undefined,
    )
  }, [api, siteId])
  useEffect(() => {
    void read()
    const again = () => void read()
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [read, turn])

  const press = async (report: RefusedReport, act: () => Promise<void>) => {
    if (busy) return
    setBusy(report.id)
    setProblem(null)
    try {
      await act()
      setOpen(null)
    } catch (error) {
      setProblem(problemOf(error).key)
    }
    await read()
    setBusy(null)
  }

  const actions: RefusedActions = {
    onOpen: setOpen,
    onReport: (report) =>
      void press(report, async () => {
        const incident = await reportFromRefused(api, report.id, keyOf(`report:${report.id}`))
        onChanged()
        router.push(`${prefix}/plant/incidents/${encodeURIComponent(incident.id)}`)
      }),
    onAway: (report, reason: RefusedAwayReason) =>
      void press(report, async () => {
        await putRefusedAway(api, report.id, reason, newIdempotencyKey())
        doneWithUndo({ message: t('refused.saidAway'), undo: async (key) => void (await bringRefusedBack(api, report.id, key)), onAnswer: () => void read() })
      }),
  }

  return (
    <>
      <RefusedView model={{ reports: found.reports, more: found.more, busy, problem: open ? null : problem }} actions={actions} />
      {open ? <RefusedWindow report={open} busy={busy !== null} problem={problem} actions={actions} onClose={() => setOpen(null)} /> : null}
    </>
  )
}

/** It asks once when it opens (the opening is recorded), and forgets everything when it closes. */
function RefusedWindow({ report, busy, problem, actions, onClose }: { report: RefusedReport; busy: boolean; problem: string | null; actions: RefusedActions; onClose: () => void }) {
  const api = useOfficeApi()
  const t = useWords()
  const [opened, setOpened] = useState<RefusedOpened>({ state: 'reading' })
  const asked = useRef<string | null>(null)
  useEffect(() => {
    if (asked.current === report.id) return
    asked.current = report.id
    setOpened({ state: 'reading' })
    openRefusedReport(api, report.id).then(
      (value) => setOpened({ state: 'open', value }),
      (error: unknown) => setOpened({ state: 'error', problem: readProblemOf(error) }),
    )
  }, [api, report.id])
  return (
    <Modal open onClose={onClose} title={t('refused.windowTitle')} subtitle={report.site.name} size="md" footer={<RefusedActs report={report} busy={busy} actions={actions} />}>
      {problem ? <p role="alert">{t(problem)}</p> : null}
      <RefusedOpenedView opened={opened} />
    </Modal>
  )
}
