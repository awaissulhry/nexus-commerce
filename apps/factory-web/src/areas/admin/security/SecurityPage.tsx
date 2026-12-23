'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isApiError } from '../../../lib/api/errors'
import { companyPrefix } from '../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { useCoalesced, useLive } from '../../_shared/buying/hooks'
import { problemKey } from '../shared/model'
import { isStepUpCancelled, useStepUp } from '../shared/step-up'
import { changeTwoFactor, previewTwoFactor, readFingerprint, recordDrill, securityFacts, twoFactorRoles, type FingerprintAnswer, type SecurityFacts, type TwoFactorList } from './api'
import { readPriceHolders, type PriceHolders } from './api' // F-CP-145
import { changesFor, drillFormErrors, emptyDrillForm, LOADING, NO_DIALOG, securityCan, type Dialog, type DrillForm, type Read, type SecurityViewModel } from './model'
import { SecurityView } from './view/SecurityView'
import { useSecuritySettings } from './sessions/use-security-settings'
import { useSecurityEvents } from './events/use-security-events'
import { useJobs } from './jobs/use-jobs'
import { JobsCard } from './jobs/view/JobsCard'
import { useRouter } from 'next/navigation'
import { readAttention, type Attention } from './api'
import { AttentionSection } from './view/AttentionSection'

const LIVE_TYPES = new Set(['security.drill_recorded', 'security.two_factor_changed'])

/** A refusal of a write as one of the page's words (the API's English never shows). */
function writeProblem(error: unknown): string {
  if (isApiError(error) && error.kind === 'invalid') return 'sec.problem.invalid'
  if (isApiError(error) && error.kind === 'conflict') return 'sec.problem.conflict'
  if (isApiError(error) && error.kind === 'forbidden') return 'sec.problem.forbidden'
  return 'sec.problem.failed'
}

/**
 * `/w/<company>/admin/security` (SCR-166): reads the page (`GET /admin/security`, security.view) and, with roles.view, the
 * roles' two-factor rules; reads them again on "Check again", when the tab comes back and on the live events
 * security.drill_recorded and security.two_factor_changed. Writes: a restore drill (its evidence first), the two-factor
 * rule of the ticked roles (preview first, then a fresh code). B-W2b-413: the settings and the security events (their hooks).
 */
export function SecurityPage() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const can = securityCan(held)
  const prefix = companyPrefix(session.company?.code ?? '')
  const [facts, setFacts] = useState<Read<SecurityFacts>>(can.view ? LOADING : { state: 'no-right' })
  const [twoFactor, setTwoFactor] = useState<Read<TwoFactorList>>(can.roles ? LOADING : { state: 'no-right' })
  // F-CP-145: "Who sees prices" — read only by a person who sees prices (and may see users); anyone else: no card, no call.
  const [priceHolders, setPriceHolders] = useState<Read<PriceHolders>>(can.prices ? LOADING : { state: 'no-right' })
  const [attention, setAttention] = useState<Read<Attention>>(LOADING)
  const router = useRouter()
  const [fingerprint, setFingerprint] = useState<Read<FingerprintAnswer> | null>(null)
  const [dialog, setDialog] = useState<Dialog>(NO_DIALOG)
  const [notice, setNotice] = useState<SecurityViewModel['notice']>(null)
  const evidence = useRef<File | null>(null)
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  // B-W2b-413: Session lengths and Actions that ask for a fresh code (one read), Security events (security.events.view).
  const settings = useSecuritySettings(api, can.view)
  const events = useSecurityEvents(api, held.has('security.events.view'))
  // B-W2b-415: Jobs and integrations (security.view; Run now with security.jobs.run).
  const jobs = useJobs(api, { canView: can.view, prefix })

  const load = useCallback(async () => {
    if (can.view) {
      readAttention(api).then(
        (value) => setAttention({ state: 'ok', value }),
        (error: unknown) => setAttention({ state: 'failed', problem: problemKey(error) }),
      )
      securityFacts(api).then(
        (value) => setFacts({ state: 'ok', value }),
        (error: unknown) => setFacts({ state: 'failed', problem: problemKey(error) }),
      )
    }
    if (can.roles) {
      twoFactorRoles(api).then(
        (value) => setTwoFactor({ state: 'ok', value }),
        (error: unknown) => setTwoFactor({ state: 'failed', problem: problemKey(error) }),
      )
    }
    // F-CP-145: the price holders, read again with the page (a role given or ended elsewhere shows on "Check again").
    if (can.prices) {
      readPriceHolders(api).then(
        (value) => setPriceHolders({ state: 'ok', value }),
        (error: unknown) => setPriceHolders({ state: 'failed', problem: problemKey(error) }),
      )
    }
  }, [api, can.view, can.roles, can.prices])

  useEffect(() => {
    void load()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [load])
  const reload = useCoalesced(() => void load())
  // B-W2b-413: a settings change elsewhere reads the settings again (a draft being typed stays).
  const live = useLive((change) => (LIVE_TYPES.has(change.type) ? reload() : change.type === 'security.settings_changed' ? settings.refresh() : undefined), reload, can.view || can.roles)

  // The drill dialog: this database's fingerprint at the backup's time, read again whenever that time changes.
  const backupAt = dialog.kind === 'drill' ? dialog.form.backupAt : null
  useEffect(() => {
    if (backupAt === null || backupAt === '') return
    let stale = false
    setDialog((current) => (current.kind === 'drill' ? { ...current, source: LOADING } : current))
    readFingerprint(api, backupAt).then(
      (value) => !stale && setDialog((current) => (current.kind === 'drill' ? { ...current, source: { state: 'ok', value } } : current)),
      (error: unknown) => !stale && setDialog((current) => (current.kind === 'drill' ? { ...current, source: { state: 'failed', problem: problemKey(error) } } : current)),
    )
    return () => {
      stale = true
    }
  }, [api, backupAt])

  const saveDrill = async () => {
    if (dialog.kind !== 'drill' || dialog.busy) return
    const form = dialog.form
    if (Object.keys(drillFormErrors(form, new Date())).length > 0) {
      setDialog({ ...dialog, tried: true })
      return
    }
    setDialog({ ...dialog, tried: true, busy: true, problem: null })
    try {
      const answer = await recordDrill(
        api,
        {
          drilledOn: form.drilledOn,
          environment: form.environment.trim(),
          backupAt: new Date(form.backupAt).toISOString(),
          restored: form.restored.trim(),
          ...(form.durationMinutes !== '' ? { durationMinutes: Number(form.durationMinutes) } : {}),
          ...(form.notes.trim() !== '' ? { notes: form.notes.trim() } : {}),
        },
        evidence.current,
      )
      evidence.current = null
      setDialog(NO_DIALOG)
      setNotice({ key: answer.drill.result === 'PASSED' ? 'sec.notice.drillPassed' : 'sec.notice.drillFailed', tone: answer.drill.result === 'PASSED' ? 'success' : 'warning' })
      void load()
    } catch (error) {
      setDialog((current) => (current.kind === 'drill' ? { ...current, busy: false, problem: writeProblem(error) } : current))
    }
  }

  const openTwoFactor = (roleIds: readonly string[], requireMfa: boolean) => {
    if (twoFactor.state !== 'ok') return
    const changes = changesFor(twoFactor.value.roles, roleIds, requireMfa)
    if (changes.length === 0) return
    setDialog({ kind: 'twoFactor', changes, requireMfa, preview: LOADING, busy: false, problem: null, reason: '' })
    previewTwoFactor(api, changes).then(
      (value) => setDialog((current) => (current.kind === 'twoFactor' ? { ...current, preview: { state: 'ok', value } } : current)),
      (error: unknown) => setDialog((current) => (current.kind === 'twoFactor' ? { ...current, preview: { state: 'failed', problem: problemKey(error) } } : current)),
    )
  }

  const saveTwoFactor = async () => {
    if (dialog.kind !== 'twoFactor' || dialog.busy || dialog.preview.state !== 'ok' || dialog.preview.value.refusals.length > 0) return
    const { changes, requireMfa, reason } = dialog
    setDialog({ ...dialog, busy: true, problem: null })
    try {
      await guard(requireMfa ? 'stepUp.sentence.twoFactorAsk' : 'stepUp.sentence.twoFactorStop', () => changeTwoFactor(api, changes, reason.trim() || undefined))
      setDialog(NO_DIALOG)
      setNotice({ key: requireMfa ? 'sec.notice.asked' : 'sec.notice.stopped', tone: 'success', params: { count: changes.length } })
      void load()
    } catch (error) {
      if (isStepUpCancelled(error)) setDialog((current) => (current.kind === 'twoFactor' ? { ...current, busy: false } : current))
      else setDialog((current) => (current.kind === 'twoFactor' ? { ...current, busy: false, problem: writeProblem(error) } : current))
    }
  }

  return (
    <SecurityView
      model={{
        prefix,
        facts,
        twoFactor,
        fingerprint,
        dialog,
        notice,
        live,
        // F-CP-145: absent for a reader who does not see prices.
        ...(can.prices ? { priceHolders, canMakeRole: can.changeRoles } : {}),
        depth: { lengths: { prefix, read: settings.read, card: settings.lengths }, stepUp: { read: settings.read, card: settings.rules }, events: events.model, freshCode: settings.stepUp },
      }}
      stepUp={stepUp}
      attention={<AttentionSection attention={attention} prefix={prefix} onRetry={() => void load()} onOpen={(href) => router.push(href)} />}
      jobs={jobs.model ? <JobsCard model={jobs.model} actions={jobs.actions} /> : null}
      actions={{
        onRecheck: () => {
          void load()
          jobs.reload()
        },
        onRetry: () => void load(),
        onRetryPrices: () => void load(), // F-CP-145
        onDismissNotice: () => setNotice(null),
        onRecordDrill: () => {
          evidence.current = null
          setDialog({ kind: 'drill', form: emptyDrillForm(new Date()), source: LOADING, busy: false, problem: null, tried: false })
        },
        onDrillChange: (patch: Partial<DrillForm>, file?: File | null) => {
          if (file !== undefined) evidence.current = file
          setDialog((current) => (current.kind === 'drill' ? { ...current, form: { ...current.form, ...patch } } : current))
        },
        onDrillSave: () => void saveDrill(),
        onDialogClose: () => {
          evidence.current = null
          setDialog(NO_DIALOG)
        },
        onTwoFactor: openTwoFactor,
        onTwoFactorReason: (reason) => setDialog((current) => (current.kind === 'twoFactor' ? { ...current, reason } : current)),
        onTwoFactorSave: () => void saveTwoFactor(),
        onFingerprint: (asOf) => {
          setFingerprint(LOADING)
          readFingerprint(api, asOf === '' ? undefined : asOf).then(
            (value) => setFingerprint({ state: 'ok', value }),
            (error: unknown) => setFingerprint({ state: 'failed', problem: problemKey(error) }),
          )
        },
        onCopy: (text) => {
          void navigator.clipboard?.writeText(text).then(
            () => setNotice({ key: 'sec.notice.copied', tone: 'success' }),
            () => setNotice({ key: 'sec.notice.copyFailed', tone: 'warning' }),
          )
        },
        onStepUpSubmit: (code) => void submitStepUp(code),
        onStepUpClose: cancelStepUp,
        depth: {
          lengths: { onRetry: settings.actions.onRetry, ...settings.actions.lengths },
          stepUp: { onRetry: settings.actions.onRetry, ...settings.actions.rules },
          events: events.actions,
          onFreshSubmit: settings.actions.onStepUpSubmit,
          onFreshClose: settings.actions.onStepUpClose,
        },
      }}
    />
  )
}
