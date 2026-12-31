'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { isApiError } from '../../../../lib/api/errors'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { useLiveChanges } from '../../../../record-panels/live'
import { newerThanShown } from '../../_shared/someone-else'
import { libraryCan, readProblem, writeProblem, type Notice, type WriteProblem } from '../../library/model'
import { archiveOperation, getOperation, reactivateOperation, updateOperation, useLibraryMinutes, type OperationInput, type OperationView } from '../api'
import { tabOf } from '../model'
import { OperationRecordView, type OperationLoad, type OperationRecordViewModel } from './view/OperationRecordView'
// B-W2b-235: Minutes in depth and Machine & settings.
import { OFFICE_PAGES } from '../../../../shell/nav/office-nav'
import { connectionsOf, pendingOf, smvCanOf } from '../depth/model'
import { useOperationMinutes } from '../depth/use-minutes'
import { useOperationSettings } from '../depth/use-settings'
import { AloneBeside } from '../../../../lib/alone/AloneBeside'

/**
 * `/w/<company>/products/operations/<id>` (SCR-049): reads the operation with where it is used, one write at a time with
 * the version read (COL-078; a 409 reads it again). "Update to the library value" changes each selected draft
 * routing's step through the routing's own route, one by one, each with its revision's version. Live operation.* and
 * style.routing_changed events from someone else show "Changed meanwhile · Reload".
 */
export function OperationRecord({ operationId }: { operationId: string }) {
  return (
    <WithMessages namespaces={['library']}>
      <Container operationId={operationId} />
    </WithMessages>
  )
}

function Container({ operationId }: { operationId: string }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const pathname = usePathname()
  const params = useSearchParams()
  const can = useMemo(() => libraryCan(session.permissions), [session.permissions])
  const prefix = pathname.replace(/\/products\/operations\/[^/]+\/?$/, '')
  const tab = tabOf(params?.get('tab'))
  const [operation, setOperation] = useState<OperationLoad>({ status: 'loading' })
  const [save, setSave] = useState<OperationRecordViewModel['save']>({ state: 'idle', at: null })
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [changed, setChanged] = useState<{ at: string } | null>(null)
  const [refused, setRefused] = useState<WriteProblem | null>(null)
  const [dialog, setDialog] = useState<OperationRecordViewModel['dialog']>(null)
  const writing = useRef(false)
  const current = operation.status === 'ready' ? operation.value : null
  const latest = useRef(current)
  latest.current = current

  const load = useCallback(async () => {
    try {
      setOperation({ status: 'ready', value: await getOperation(api, operationId) })
      setChanged(null)
    } catch (error) {
      if (isApiError(error) && error.kind === 'not_found') setOperation({ status: 'notFound' })
      else if (isApiError(error) && error.kind === 'forbidden') setOperation({ status: 'forbidden' })
      else setOperation({ status: 'error', problem: readProblem(error) })
    }
  }, [api, operationId])

  useEffect(() => {
    void load()
  }, [load])

  useLiveChanges({
    onChange: (change) => {
      if (writing.current) return
      if (change.type.startsWith('operation.') && change.fields.operationId === operationId) {
        // The word of one's own press can come after its answer: only what the page does not show yet is somebody else's.
        const at = new Date().toISOString()
        getOperation(api, operationId).then((now) => (!writing.current && newerThanShown(now, latest.current) ? (change.own || setChanged({ at })) : undefined), () => undefined)
      } else if (change.type === 'style.routing_changed' && current?.whereUsed.some((use) => use.style.id === change.fields.styleId)) void (change.own || setChanged({ at: new Date().toISOString() }))
    },
  })

  const write = async (run: (value: OperationView) => Promise<OperationView>, success?: Notice): Promise<boolean> => {
    if (!current || writing.current) return false
    writing.current = true
    setBusy(true)
    setSave({ state: 'saving', at: save.at })
    setRefused(null)
    try {
      setOperation({ status: 'ready', value: await run(current) })
      setSave({ state: 'idle', at: new Date().toISOString() })
      if (success) setNotice(success)
      return true
    } catch (error) {
      const problem = writeProblem(error)
      setRefused(problem)
      setSave({ state: 'failed', at: save.at })
      setNotice({ key: problem.key, tone: 'danger' })
      if (problem.reload) void load()
      return false
    } finally {
      writing.current = false
      setBusy(false)
    }
  }

  const updateRoutings = async (stepIds: string[]): Promise<boolean> => {
    if (!current || writing.current) return false
    writing.current = true
    setBusy(true)
    let done = 0
    try {
      for (const stepId of stepIds) {
        const use = current.whereUsed.find((entry) => entry.stepId === stepId)
        if (!use) continue
        await useLibraryMinutes(api, use, current.standardMinutes)
        done++
      }
      setNotice({ key: 'operation.notice.updated', tone: 'success', params: { count: done } })
      return true
    } catch (error) {
      setNotice({ key: writeProblem(error).key, tone: 'danger', params: { count: done } })
      return false
    } finally {
      writing.current = false
      setBusy(false)
      void load()
    }
  }

  // B-W2b-235: the Minutes tab's W2b parts (read while it shows) and Machine & settings (read while it shows); a change that
  // took effect or new settings read the operation again.
  const smvCan = useMemo(() => smvCanOf(session.permissions), [session.permissions])
  const connections = useMemo(() => connectionsOf(prefix, OFFICE_PAGES, session.permissions), [prefix, session.permissions])
  const minutes = useOperationMinutes({ api, operationId, enabled: tab === 'minutes' && smvCan.view, userId: session.user.id, can: smvCan, connections, onChanged: () => void load() })
  const settings = useOperationSettings({ api, operationId, enabled: tab === 'machine' && smvCan.view, classesReadable: smvCan.machineClasses, onChanged: () => void load() })

  // The operation moved (W1's typed SMV saved, a change took effect, someone else): the minutes are read again.
  const seenVersion = useRef<number | null>(null)
  const reloadMinutes = minutes.reload
  useEffect(() => {
    const version = current?.version ?? null
    if (seenVersion.current !== null && version !== null && version !== seenVersion.current) reloadMinutes()
    seenVersion.current = version
  }, [current?.version, reloadMinutes])

  const model: OperationRecordViewModel = { prefix, can, tab, operation, save, busy, notice, changed, refused, dialog, minutes: smvCan.view ? minutes.model : undefined, settings: smvCan.view ? settings.model : undefined }
  // Minutes they proposed wait for a decision: another person gives it, or they do while they are alone.
  const waiting = minutes.model.part.status === 'ready' && minutes.model.part.value.may.decide ? pendingOf(minutes.model.part.value) : null
  const ownMinutes = waiting?.proposedBy.id === session.user.id ? waiting : null
  // An operation of the whole group: the Owner says yes for each company.
  const minutesOf = minutes.model.part.status === 'ready' ? minutes.model.part.value.operation.companyId : null
  return (
    <OperationRecordView
      model={model}
      alone={<AloneBeside right="product.smv.approve" of={ownMinutes ? (minutesOf ?? session.company?.id) : null} everywhere={minutesOf === null} version={ownMinutes?.id} onSwitched={() => void minutes.reload()} />}
      actions={{
        onRetry: () => void load(),
        onReload: () => void load(),
        onSave: (patch: Partial<OperationInput> & { code?: string }) => write((value) => updateOperation(api, value, patch)),
        onArchive: (reason) => write((value) => archiveOperation(api, value, reason || undefined), { key: 'operation.notice.archived', tone: 'success' }),
        onReactivate: () => void write((value) => reactivateOperation(api, value), { key: 'operation.notice.reactivated', tone: 'success' }),
        onUpdateRoutings: updateRoutings,
        onDialog: setDialog,
        onDismissNotice: () => setNotice(null),
        // B-W2b-235
        minutes: minutes.actions,
        settings: settings.actions,
      }}
    />
  )
}
