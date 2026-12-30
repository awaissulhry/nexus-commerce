'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { companyPrefix } from '../../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { editWorker, issueBadge, listCompanies, listRoles, listWorkers, resetPin, revokeBadge, setWorkerRoles, setWorkerStatus, type Role, type Worker, type WorkerLanguage } from '../../shared/api'
import { problemKey, problemNotice, type Notice } from '../../shared/model'
import type { RevealModel } from '../../shared/view/OneTimeReveal'
import { writeHref } from '../../privacy/model'
import { isStepUpCancelled, useStepUp } from '../../shared/step-up'
import { isMe, personThreadMounted, workerTabOf, type WorkerDialog, type WorkerProfileDraft } from './model'
import { WorkerRecordView } from './view/WorkerRecordView'
// ---- B-TH-269: the docked thread on the worker (RecordFrame, docked CLOSED — R-10, GDPR art. 4; Activity's tools in its "⋯") ----
import { OfficeRecordThread } from '../../../_shared/record-thread/OfficeRecordThread'
import { readAlone } from '../../../../lib/alone/api'

/**
 * `/w/<company>/admin/users/floor/<id>` (SCR-011 floor): the worker comes from `GET /auth/floor/workers` (no read of one
 * worker exists), the floor roles from `GET /auth/roles`. A badge and a PIN reset take an Idempotency-Key and a fresh
 * code; their secret is shown once (a repeat answers null: ask again). A role change too asks for a fresh code. B-TH-269
 * (`?tab=profile|badge`, the old activity lands on Profile with the thread shown): the worker's thread docked CLOSED beside both tabs
 * (R-10), notes only, mounted with threads.read AND workers.view (B-TH-005; art. 4: notes about a worker never reach every thread reader).
 */
export function WorkerRecord({ workerId }: { workerId: string }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  const params = useSearchParams()
  const tab = workerTabOf(params?.get('tab')) // B-TH-269
  const [worker, setWorker] = useState<Worker | null>(null)
  const [alone, setAlone] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [siteName, setSiteName] = useState<string | null>(null)
  const [companyId, setCompanyId] = useState<string | null>(null)
  const [floorRoles, setFloorRoles] = useState<Role[] | null>(null)
  const [dialog, setDialog] = useState<WorkerDialog | null>(null)
  const [busy, setBusy] = useState(false)
  const [dialogProblem, setDialogProblem] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [language, setLanguage] = useState<WorkerLanguage | null>(null)
  const [reveal, setReveal] = useState<RevealModel | null>(null)
  const afterReveal = useRef<RevealModel | null>(null)
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const keys = useRef<{ badge: string | null; pin: string | null }>({ badge: null, pin: null })

  const load = useCallback(async () => {
    try {
      const found = (await listWorkers(api)).find((item) => item.id === workerId) ?? null
      setWorker(found)
      setProblem(found ? null : 'problem.notFound')
      if (found && held.has('companies.view')) {
        const companies = await listCompanies(api).catch(() => [])
        const site = companies.flatMap((company) => company.sites).find((item) => item.id === found.siteId)
        setSiteName(site?.name ?? null)
        setCompanyId(site?.companyId ?? null)
      }
    } catch (error) {
      setProblem(problemKey(error))
    }
    if (held.has('roles.view')) listRoles(api).then((roles) => setFloorRoles(roles.filter((role) => role.audience === 'floor')), () => setFloorRoles(null))
  }, [api, held, workerId])
  useEffect(() => {
    void load()
  }, [load])

  // My own worker: an Owner who is alone, in a company that switched it on, manages their own badge, PIN and roles.
  const mine = isMe(worker, session.user.id)
  useEffect(() => {
    if (!mine || !companyId) return setAlone(false)
    let live = true
    readAlone(api, companyId).then((found) => (live ? setAlone(found.joinsNew) : undefined), () => undefined)
    return () => {
      live = false
    }
  }, [api, companyId, mine])

  const change = async (sentence: string, work: () => Promise<Worker | void>, done: string | null): Promise<boolean> => {
    setBusy(true)
    setDialogProblem(null)
    try {
      const next = await guard(sentence, work)
      if (next) setWorker(next)
      setDialog(null)
      if (done) setNotice({ key: done, tone: 'success' })
      void load()
      return true
    } catch (error) {
      if (!isStepUpCancelled(error)) {
        setDialogProblem(problemNotice(error).key)
        if (isApiError(error) && error.kind === 'conflict') void load()
      }
      return false
    } finally {
      setBusy(false)
    }
  }

  // A badge and a PIN are asked from two places: their own buttons, and the window of a lost badge.
  const issue = (): Promise<boolean> => {
    if (!worker) return Promise.resolve(false)
    keys.current.badge ??= newIdempotencyKey()
    return change(
      'stepUp.sentence.badge',
      async () => {
        const answer = await issueBadge(api, worker.id, keys.current.badge!)
        keys.current.badge = null
        const told = answer.signs ? { kind: 'pin' as const, value: answer.pin, owner: worker.displayName } : null
        setReveal({ kind: 'badge', value: answer.code, printed: answer.printed, owner: worker.displayName })
        afterReveal.current = told
      },
      null,
    )
  }
  const tellPin = (stopBadge: boolean): Promise<boolean> => {
    if (!worker) return Promise.resolve(false)
    keys.current.pin ??= newIdempotencyKey()
    return change(
      'stepUp.sentence.pin',
      async () => {
        const answer = await resetPin(api, worker.id, keys.current.pin!, stopBadge)
        keys.current.pin = null
        setReveal({ kind: 'pin', value: answer.pin, owner: worker.displayName })
      },
      null,
    )
  }

  // B-TH-269: the worker's thread (notes only, docked closed by the view) with threads.read and workers.view.
  const record = worker && personThreadMounted('Worker', held) ? { type: 'Worker', id: worker.id, companyId, siteId: worker.siteId } : null
  const thread = worker && record ? <OfficeRecordThread docked record={record} title={worker.displayName} recordLabel={worker.displayName} party={null} /> : null

  return (
    <WorkerRecordView
      model={{
        prefix,
        tab,
        worker,
        problem: worker ? null : problem,
        siteName,
        floorRoles,
        me: session.user.id,
        alone,
        can: { manage: held.has('workers.manage'), credentials: held.has('workers.credentials'), roles: held.has('workers.roles') },
        dialog,
        busy,
        dialogProblem,
        notice,
        language: language ? { saved: language, letterHref: held.has('privacy.manage') ? writeHref(prefix, companyId, 'WORKER_FLOOR') : null } : null,
        reveal,
        stepUp,
        personId: session.user.id, // B-TH-269
      }}
      thread={thread}
      actions={{
        onDialog: (next) => {
          setDialog(next)
          setDialogProblem(null)
        },
        onSaveProfile: (draft: WorkerProfileDraft) =>
          worker
            ? change('stepUp.sentence.default', async () => {
                const saved = await editWorker(api, worker.id, { version: worker.version, displayName: draft.displayName.trim(), locale: draft.locale, employeeCode: draft.employeeCode.trim() || null })
                setLanguage(saved.language)
                return saved
              }, 'worker.done.saved')
            : Promise.resolve(false),
        onApart: () => (worker ? change('stepUp.sentence.default', () => editWorker(api, worker.id, { version: worker.version, userId: null }), 'worker.done.apart') : Promise.resolve(false)),
        onIssueBadge: issue,
        onResetPin: () => tellPin(false),
        onLost: async (then) => {
          if (!worker?.badge) return false
          // The PIN told in its place stops the badge in the same command; a new badge comes after the old one is written down as lost.
          if (then === 'pin') return tellPin(true)
          const badgeId = worker.badge.id
          const stopped = await change('stepUp.sentence.badge', async () => void (await revokeBadge(api, badgeId, 'LOST')), then === 'none' ? 'worker.done.lost' : null)
          return stopped && then === 'badge' ? issue() : stopped
        },
        onSaveRoles: async (roleIds) => {
          if (!worker) return false
          let answer: Awaited<ReturnType<typeof setWorkerRoles>> | null = null
          const saved = await change('stepUp.sentence.workerRoles', async () => (answer = await setWorkerRoles(api, worker.id, roleIds)), 'worker.done.roles')
          const { startsToSign, pin } = answer ?? { startsToSign: false, pin: null }
          // They sign with the PIN from now on: the old one stopped, the new one is told here, once.
          if (saved && startsToSign && pin) {
            setNotice(null)
            setReveal({ kind: 'pin', value: pin, owner: worker.displayName })
          } else if (saved && startsToSign) setNotice({ key: 'worker.done.rolesNoPin', tone: 'warning' })
          return saved
        },
        onStatus: (action, reason) => (worker ? change('stepUp.sentence.default', () => setWorkerStatus(api, worker.id, action, { version: worker.version, ...(reason ? { reason } : {}) }), `worker.done.${action}`) : Promise.resolve(false)),
        onRevealClose: () => {
          // A new badge is a new PIN: who signs with it hears theirs right after the badge.
          const next = afterReveal.current
          afterReveal.current = null
          if (next) return setReveal(next)
          setReveal(null)
          setNotice({ key: 'worker.done.revealed', tone: 'success' })
        },
        onStepUp: (code) => void submitStepUp(code),
        onStepUpClose: cancelStepUp,
        onRetry: () => {
          setProblem(null)
          setWorker(null)
          void load()
        },
        onDismissNotice: () => setNotice(null),
      }}
    />
  )
}
