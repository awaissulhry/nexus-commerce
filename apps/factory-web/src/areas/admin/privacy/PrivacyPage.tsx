'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { z } from 'zod'
import { sampleDpiaPaper, type SampleAnswer } from '@nexus/factory-domain/privacy/samples'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { useLocale } from '../../../lib/i18n/provider'
import { companyPrefix } from '../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { downloadText, useCoalesced, useLive } from '../../_shared/buying/hooks'
import { stepUpProblem } from '../shared/model'
import {
  archiveActivity,
  createActivity,
  createDpia,
  createNotice,
  deleteNotice,
  deleteText,
  fileAddress,
  getNotice,
  listActivities,
  listDpia,
  listNotices,
  noticeAcks,
  paperAck,
  patchActivity,
  pickedFile,
  privacyOverview,
  publishNotice,
  putText,
  storeDpia,
  uploadDpiaPdf,
  uploadTextPdf,
  type Activity,
  type CompanyOverview,
  type DpiaList,
  type Notice,
  type NoticeKind,
  peopleRules,
  type PeopleRules,
} from './api'
import {
  activityDraftOf,
  activityErrors,
  activityFields,
  activityPatch,
  asksAdviser,
  publishedWords,
  companyOf,
  csvOf,
  draftDpiaOf,
  emptyActivity,
  languageName,
  languagesInOrder,
  LOADING,
  missingFromRefusal,
  inForceOf,
  newNoticeHeld,
  privacyCan,
  problemOf,
  refusedForSample,
  reviewDefault,
  STEP_UP_SHUT,
  storeHeld,
  suggestedLabel,
  todayIn,
  viewOf,
  withoutLines,
  writeOf,
  writeTarget,
  type DpiaForm,
  type PageNotice,
  type Phrase,
  type PrivacyDialog,
  type PrivacyViewModel,
  type PrivacyViewName,
  type Read,
  type RegisterFilter,
  type StepUpState,
} from './model'
import { PrivacyView, showLists } from './view/PrivacyView'
import { printPaper } from './print-paper'
import { DataRequests } from './requests/DataRequests'
import { DepthDutiesView, depthDutyStates, useDepthDuties } from './requests/DepthDuties'
import { isDepthEvent } from './requests/model'
import { NewRequestButton } from './requests/view/NewRequestButton'
import { RetentionRules } from './retention/RetentionRules'
import { pageTimeZone, SERVER_DAY_ZONE } from '../../../lib/i18n/clock'
import { useUpdates } from '../../../shell/live/use-updates'


/** The person closed the code dialog: the change was not made. */
class StepUpClosed extends Error {}

/**
 * `/w/<company>/admin/privacy` (SCR-086): the duties of the companies privacy.view reaches (`GET /privacy/overview`), and
 * for the company in the address (`?company=`, else the session's) its notices, DPIA and register; the list in the
 * address (`?view=notices|dpia|register`) and the notice open in its dialog (`?open=<noticeId>`; `?write=<kind>`: a link from a page that
 * needs a notice opens its draft, or the window of a first version). Publishing a notice and
 * storing a DPIA ask the API, which asks a fresh code (403 `stepUp`): the code dialog opens, the code goes to
 * `POST /auth/office/step-up`, and the action runs once more. Live privacy.* events read the counts again; a newer
 * version shows behind "N updates · Show".
 */
export function PrivacyPage() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const locale = useLocale()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const can = useMemo(() => privacyCan(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  const view = viewOf(params?.get('view'))
  const asked = params?.get('company') ?? null
  const openId = params?.get('open') ?? null
  const asksToWrite = writeOf(params?.get('write'))
  const today = useMemo(() => todayIn(SERVER_DAY_ZONE), [])
  // Opened by a link to one of the lists (not to a notice's own window): the page shows that list.
  const [toLists] = useState(() => params?.get('view') != null && openId === null && asksToWrite === null)

  const [overview, setOverview] = useState<Read<CompanyOverview[]>>(LOADING)
  const [notices, setNotices] = useState<Read<Notice[]>>(LOADING)
  const [dpia, setDpia] = useState<Read<DpiaList>>(LOADING)
  const [register, setRegister] = useState<Read<Activity[]>>(LOADING)
  const [rules, setRules] = useState<Read<PeopleRules>>(LOADING)
  const [registerFilter, setRegisterFilter] = useState<RegisterFilter>('ACTIVE')
  const [selectedNotices, setSelectedNotices] = useState<readonly string[]>([])
  const [selectedActivities, setSelectedActivities] = useState<readonly string[]>([])
  const [dpiaForm, setDpiaForm] = useState<DpiaForm>({ signedByName: '', signedOn: '', reviewDueOn: '' })
  const [uploading, setUploading] = useState(false)
  const [dpiaProblem, setDpiaProblem] = useState<PrivacyViewModel['dpiaProblem']>(null)
  const [dialog, setDialog] = useState<PrivacyDialog | null>(null)
  const [stepUp, setStepUp] = useState<StepUpState>(STEP_UP_SHUT)
  const [asOf, setAsOf] = useState<string | null>(null)
  const [updates, setUpdates, news] = useUpdates()
  const [notice, setNotice] = useState<PageNotice | null>(null)
  // The public address uses this web's origin, known only in the browser (set after the first paint: no hydration gap).
  const [origin, setOrigin] = useState('')
  useEffect(() => setOrigin(window.location.origin), [])
  const waiting = useRef<{ resolve: () => void; reject: (error: unknown) => void } | null>(null)
  /** This page was opened by a link for one paper (`?write=`), and that was done. */
  const wrote = useRef(false)
  const keys = useRef<Record<string, string>>({})
  const keyFor = (name: string) => (keys.current[name] ??= newIdempotencyKey())
  const forget = (name: string) => delete keys.current[name]

  const companies = overview.value?.map((entry) => entry.company) ?? []
  const companyId = companyOf(companies, asked, session.company?.id ?? null)
  const depthCompanies = useMemo(() => (overview.value ?? []).map((entry) => ({ id: entry.company.id, name: entry.company.name })), [overview.value])
  const depthDuties = useDepthDuties(companyId)

  const go = useCallback(
    (change: { view?: PrivacyViewName; company?: string | null; open?: string | null }) => {
      const next = new URLSearchParams(params?.toString() ?? '')
      if (change.view !== undefined) (change.view === 'notices' ? next.delete('view') : next.set('view', change.view))
      // B-W2b-414: Data requests' own terms leave with the list.
      if (change.view !== undefined && change.view !== 'requests') for (const name of ['requests', 'f', 'kind', 'request', 'new']) next.delete(name)
      if (change.company !== undefined) (change.company ? next.set('company', change.company) : next.delete('company'))
      if (change.open !== undefined) (change.open ? next.set('open', change.open) : next.delete('open'))
      if (change.open !== undefined || change.view !== undefined) next.delete('write')
      const query = next.toString()
      router.replace(query ? `${pathname}?${query}` : (pathname ?? ''), { scroll: false })
    },
    [params, pathname, router],
  )

  // ---- reads ----
  const loadOverview = useCallback(async () => {
    if (!can.view) return
    try {
      setOverview({ value: await privacyOverview(api), problem: null })
      setAsOf(new Date().toISOString())
    } catch (error) {
      setOverview({ value: null, problem: problemOf(error) })
    }
  }, [api, can.view])

  const loadCompany = useCallback(async () => {
    if (!can.view || !companyId) return
    const [n, d, r] = await Promise.allSettled([listNotices(api, companyId), listDpia(api, companyId), listActivities(api, companyId)])
    setNotices(n.status === 'fulfilled' ? { value: n.value, problem: null } : { value: null, problem: problemOf(n.reason) })
    setDpia(d.status === 'fulfilled' ? { value: d.value, problem: null } : { value: null, problem: problemOf(d.reason) })
    setRegister(r.status === 'fulfilled' ? { value: r.value, problem: null } : { value: null, problem: problemOf(r.reason) })
    setUpdates(0)
  }, [api, can.view, companyId])

  const loadAll = useCallback(async () => {
    await Promise.all([loadOverview(), loadCompany()])
  }, [loadOverview, loadCompany])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])
  const loadRules = useCallback(async () => {
    if (!can.peopleRules) return
    try {
      setRules({ value: await peopleRules(api), problem: null })
    } catch {
      setRules({ value: null, problem: 'pv.rules.failed' })
    }
  }, [api, can.peopleRules])
  useEffect(() => {
    void loadRules()
  }, [loadRules])
  useEffect(() => {
    setNotices(LOADING)
    setDpia(LOADING)
    setRegister(LOADING)
    void loadCompany()
  }, [loadCompany])

  // The DPIA form starts from the draft's own facts (a re-opened page keeps what is stored on it).
  const dpiaDraftId = draftDpiaOf(dpia.value)?.id ?? null
  useEffect(() => {
    const draft = draftDpiaOf(dpia.value)
    if (!draft) return
    setDpiaForm((current) => ({
      signedByName: current.signedByName || draft.signedByName || '',
      signedOn: current.signedOn || draft.signedOn || '',
      reviewDueOn: current.reviewDueOn || draft.reviewDueOn || '',
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dpiaDraftId])

  // ---- the notice open in its dialog (`?open=`) ----
  const readNotice = useCallback(
    async (noticeId: string, keep?: Partial<Extract<PrivacyDialog, { kind: 'notice' }>>) => {
      const base = { kind: 'notice' as const, noticeId, notice: LOADING, acks: LOADING, texts: {}, adding: null, paper: { workerId: '', locale: 'it' }, confirmDelete: false, askSample: false, busy: false, problem: null, done: null }
      setDialog((current) => (current?.kind === 'notice' && current.noticeId === noticeId ? { ...current, ...keep } : { ...base, ...keep }))
      try {
        const found = await getNotice(api, noticeId)
        const acks = found.status !== 'DRAFT' && found.kind !== 'PRIVACY_PUBLIC' ? await noticeAcks(api, noticeId).then((value) => ({ value, problem: null }), (error: unknown) => ({ value: null, problem: problemOf(error) })) : { value: null, problem: null }
        setDialog((current) =>
          current?.kind === 'notice' && current.noticeId === noticeId
            ? { ...current, notice: { value: found, problem: null }, acks, paper: { ...current.paper, locale: languagesInOrder(found.languages)[0] ?? 'it' } }
            : current,
        )
      } catch (error) {
        setDialog((current) => (current?.kind === 'notice' && current.noticeId === noticeId ? { ...current, notice: { value: null, problem: problemOf(error) } } : current))
      }
    },
    [api],
  )
  useEffect(() => {
    if (openId) void readNotice(openId)
    else setDialog((current) => (current?.kind === 'notice' ? null : current))
  }, [openId, readNotice])

  // ---- live ----
  const refresh = useCoalesced(() => {
    void loadOverview()
    void loadCompany()
  }, 800)
  const live = useLive(
    (change) => {
      // B-W2b-414: Data requests and Retention rules read their own events.
      if (!change.type.startsWith('privacy.') || isDepthEvent(change.type)) return
      if (change.type === 'privacy.notice_acknowledged') refresh()
      else news(change)
    },
    () => void loadAll(),
    can.view,
  )

  // ---- the step-up (asked only when the API asks it) ----
  const withStepUp = useCallback(async <T,>(sentence: string, work: () => Promise<T>): Promise<T> => {
    try {
      return await work()
    } catch (error) {
      if (!isApiError(error) || error.kind !== 'step_up') throw error
      await new Promise<void>((resolve, reject) => {
        waiting.current = { resolve, reject }
        setStepUp({ open: true, busy: false, sentence, problem: null })
      })
      return work()
    }
  }, [])
  const submitStepUp = useCallback(
    async (code: string) => {
      setStepUp((current) => ({ ...current, busy: true, problem: null }))
      try {
        await api.post('/auth/office/step-up', { body: { code }, schema: z.object({ stepUpUntil: z.string() }) })
        setStepUp(STEP_UP_SHUT)
        waiting.current?.resolve()
        waiting.current = null
      } catch (error) {
        setStepUp((current) => ({ ...current, busy: false, problem: stepUpProblem(error) }))
      }
    },
    [api],
  )
  const closeStepUp = useCallback(() => {
    setStepUp(STEP_UP_SHUT)
    waiting.current?.reject(new StepUpClosed())
    waiting.current = null
  }, [])

  // ---- notice dialog writes ----
  const noticeDialog = dialog?.kind === 'notice' ? dialog : null
  const patchNotice = (change: Partial<Extract<PrivacyDialog, { kind: 'notice' }>>) => setDialog((current) => (current?.kind === 'notice' ? { ...current, ...change } : current))
  const afterNotice = (found: Notice, done: Phrase | null) => {
    setDialog((current) => (current?.kind === 'notice' && current.noticeId === found.id ? { ...current, notice: { value: found, problem: null }, busy: false, problem: null, done } : current))
    void loadCompany()
  }

  const saveText = async (locale: string) => {
    const current = noticeDialog?.notice.value
    if (!noticeDialog || !current) return
    const text = noticeDialog.texts[locale] ?? ''
    patchNotice({ busy: true, problem: null, done: null })
    try {
      const found = await putText(api, current.id, locale, text, current.version)
      setDialog((now) => {
        if (now?.kind !== 'notice') return now
        const { [locale]: _saved, ...rest } = now.texts
        return { ...now, texts: rest, adding: now.adding?.locale === locale ? null : now.adding }
      })
      afterNotice(found, { key: 'pv.done.textSaved', params: { language: languageName(locale) } })
    } catch (error) {
      patchNotice({ busy: false, problem: { key: problemOf(error) } })
    }
  }

  /** "Our adviser read it": the line "Sample …" goes out of every language, one after the other (each write has the version of the one before). */
  const takeOutLine = async () => {
    const current = noticeDialog?.notice.value
    if (!noticeDialog || !current) return
    patchNotice({ busy: true, problem: null, done: null })
    let found = current
    try {
      for (const { locale, body } of withoutLines(current, noticeDialog.texts)) {
        found = await putText(api, current.id, locale, body, found.version)
        setDialog((now) => {
          if (now?.kind !== 'notice') return now
          const { [locale]: _saved, ...rest } = now.texts
          return { ...now, texts: rest }
        })
      }
      afterNotice(found, { key: 'pv.done.lineOut' })
    } catch (error) {
      // What went out is saved: the window goes on from there.
      patchNotice({ busy: false, notice: { value: found, problem: null }, problem: { key: problemOf(error) } })
    }
  }

  const removeText = async (locale: string) => {
    const current = noticeDialog?.notice.value
    if (!noticeDialog || !current) return
    patchNotice({ busy: true, problem: null, done: null })
    try {
      afterNotice(await deleteText(api, current.id, locale, current.version), { key: 'pv.done.textRemoved', params: { language: languageName(locale) } })
    } catch (error) {
      patchNotice({ busy: false, problem: { key: problemOf(error) } })
    }
  }

  const uploadPdf = async (locale: string, file: File) => {
    const current = noticeDialog?.notice.value
    if (!noticeDialog || !current) return
    setUploading(true)
    patchNotice({ problem: null, done: null })
    try {
      const found = await uploadTextPdf(api, current.id, locale, await pickedFile(file))
      patchNotice({ adding: null })
      afterNotice(found, { key: 'pv.done.pdfAdded', params: { language: languageName(locale) } })
    } catch (error) {
      patchNotice({ problem: { key: problemOf(error) } })
    } finally {
      setUploading(false)
    }
  }

  const publish = async (sample?: SampleAnswer) => {
    const current = noticeDialog?.notice.value
    if (!noticeDialog || !current) return
    // A sample has legal force once it is published: one question first, in the same window.
    if (sample === undefined && asksAdviser(current)) return patchNotice({ askSample: true, problem: null, done: null })
    patchNotice({ busy: true, problem: null, done: null })
    const key = keyFor(`publish:${current.id}:${sample ?? ''}`)
    try {
      const answer = await withStepUp('pv.stepUp.publish', () => publishNotice(api, current.id, { version: current.version, ...(sample ? { sample } : {}) }, key))
      forget(`publish:${current.id}:${sample ?? ''}`)
      patchNotice({ askSample: false })
      if (wrote.current) {
        // Somebody came here for this one paper: it is in force, and the page says so and what is next.
        setDialog(null)
        go({ open: null })
        const words = publishedWords(answer.notice, answer.languagesOn)
        if (words) setNotice({ tone: 'success', words })
        void loadCompany()
      } else afterNotice(answer.notice, publishedWords(answer.notice, answer.languagesOn))
      void loadOverview()
    } catch (error) {
      if (error instanceof StepUpClosed) return patchNotice({ busy: false, problem: { key: 'pv.problem.stepUpClosed' } })
      if (refusedForSample(error)) return patchNotice({ busy: false, askSample: true })
      const missing = missingFromRefusal(error)
      patchNotice({ busy: false, problem: missing ? { key: 'pv.notice.missing', params: { languages: missing.map(languageName).join(', ') } } : { key: problemOf(error) } })
    }
  }

  const removeDraft = async (confirm: boolean) => {
    const current = noticeDialog?.notice.value
    if (!noticeDialog || !current) return
    if (!confirm) return patchNotice({ confirmDelete: !noticeDialog.confirmDelete })
    patchNotice({ busy: true, problem: null })
    try {
      await deleteNotice(api, current.id, current.version)
      setDialog(null)
      go({ open: null })
      setNotice({ tone: 'success', words: { key: 'pv.done.draftDeleted', params: { label: current.label } } })
      void loadCompany()
    } catch (error) {
      patchNotice({ busy: false, problem: { key: problemOf(error) } })
    }
  }

  const recordPaper = async () => {
    const current = noticeDialog?.notice.value
    if (!noticeDialog || !current) return
    patchNotice({ busy: true, problem: null, done: null })
    try {
      const answer = await paperAck(api, current.id, noticeDialog.paper, keyFor(`paper:${current.id}:${noticeDialog.paper.workerId}`))
      forget(`paper:${current.id}:${noticeDialog.paper.workerId}`)
      patchNotice({ paper: { workerId: '', locale: noticeDialog.paper.locale } })
      afterNotice(current, { key: answer.changed ? 'pv.done.paper' : 'pv.done.paperAgain' })
      void readNotice(current.id)
    } catch (error) {
      patchNotice({ busy: false, problem: { key: problemOf(error) } })
    }
  }

  // ---- new notice version ----
  const newDraftOf = (kind: NoticeKind) => ({ kind, label: suggestedLabel((notices.value ?? []).filter((row) => row.kind === kind).map((row) => row.label), today), copyTexts: true })
  const openNewNotice = (kind: NoticeKind = 'WORKER_FLOOR') => {
    go({ open: null })
    setDialog({ kind: 'newNotice', draft: newDraftOf(kind), busy: false, problem: null })
  }
  // A link from a page that misses this notice: its window opens once, when the company's notices are read.
  useEffect(() => {
    if (!asksToWrite || wrote.current || !can.manage || notices.value === null) return
    wrote.current = true
    const target = writeTarget(notices.value, asksToWrite)
    if ('open' in target) return go({ view: 'notices', open: target.open })
    // The press that led here asked for this very paper: its draft is made at once, with our sample, and opens. Nobody sees a draft.
    void createNoticeNow(newDraftOf(target.fresh))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asksToWrite, can.manage, notices.value])
  const createNoticeNow = async (asked?: ReturnType<typeof newDraftOf>) => {
    const draft = asked ?? (dialog?.kind === 'newNotice' ? dialog.draft : null)
    if (!draft || !companyId) return
    if (newNoticeHeld(draft, notices.value ?? [], can)) return
    // Its window stands while it is made: what goes wrong is said there.
    setDialog({ kind: 'newNotice', draft, busy: true, problem: null })
    try {
      const created = await createNotice(api, { companyId, kind: draft.kind, label: draft.label.trim(), copyTexts: draft.copyTexts, sample: draft.copyTexts && inForceOf(notices.value ?? [], draft.kind) === null }, keyFor('newNotice'))
      forget('newNotice')
      setDialog(null)
      await loadCompany()
      go({ view: 'notices', open: created.id })
    } catch (error) {
      setDialog((current) => (current?.kind === 'newNotice' ? { ...current, busy: false, problem: { key: problemOf(error) } } : current))
    }
  }

  // ---- the DPIA ----
  const createDpiaNow = async () => {
    if (dialog?.kind !== 'newDpia' || !companyId) return
    setDialog({ ...dialog, busy: true, problem: null })
    try {
      await createDpia(api, { companyId, ...(dialog.scope.trim() ? { scope: dialog.scope.trim() } : {}) }, keyFor('newDpia'))
      forget('newDpia')
      setDialog(null)
      setDpiaForm({ signedByName: '', signedOn: '', reviewDueOn: '' })
      void loadCompany()
    } catch (error) {
      setDialog((current) => (current?.kind === 'newDpia' ? { ...current, busy: false, problem: { key: problemOf(error) } } : current))
    }
  }
  const uploadDpia = async (file: File) => {
    if (!companyId) return
    setUploading(true)
    setDpiaProblem(null)
    try {
      // The first paper has no draft yet: the upload begins it.
      const draft = draftDpiaOf(dpia.value) ?? (await createDpia(api, { companyId }, keyFor('newDpia')))
      forget('newDpia')
      await uploadDpiaPdf(api, draft.id, await pickedFile(file))
      setNotice({ tone: 'success', words: { key: 'pv.done.dpiaPdf' } })
      void loadCompany()
    } catch (error) {
      setDpiaProblem({ key: problemOf(error) })
      // The draft may be there already, and only its paper is not.
      void loadCompany()
    } finally {
      setUploading(false)
    }
  }
  const storeDpiaNow = async () => {
    const draft = draftDpiaOf(dpia.value)
    if (!draft || storeHeld(draft, dpiaForm, can, today)) return
    setDpiaProblem(null)
    const key = keyFor(`dpia:${draft.id}`)
    try {
      await withStepUp('pv.stepUp.dpia', () => storeDpia(api, draft.id, { signedByName: dpiaForm.signedByName.trim(), signedOn: dpiaForm.signedOn, reviewDueOn: dpiaForm.reviewDueOn, version: draft.version }, key))
      forget(`dpia:${draft.id}`)
      setNotice({ tone: 'success', words: { key: 'pv.done.dpiaStored', params: { n: draft.versionNo } } })
      setDpiaForm({ signedByName: '', signedOn: '', reviewDueOn: '' })
      void loadAll()
    } catch (error) {
      if (error instanceof StepUpClosed) return setDpiaProblem({ key: 'pv.problem.stepUpClosed' })
      setDpiaProblem({ key: problemOf(error) })
    }
  }

  // ---- the register ----
  const openActivity = (activityId: string | null) => {
    const found = activityId ? (register.value ?? []).find((row) => row.id === activityId) : null
    setDialog({ kind: 'activity', activityId, draft: found ? activityDraftOf(found) : emptyActivity(), busy: false, problem: null, showErrors: false })
  }
  const saveActivity = async () => {
    if (dialog?.kind !== 'activity' || !companyId) return
    const isNew = dialog.activityId === null
    if (Object.keys(activityErrors(dialog.draft, isNew)).length > 0) return setDialog({ ...dialog, showErrors: true })
    setDialog({ ...dialog, busy: true, problem: null })
    try {
      if (isNew) {
        await createActivity(api, { companyId, code: dialog.draft.code.trim().toUpperCase(), ...activityFields(dialog.draft) }, keyFor('newActivity'))
        forget('newActivity')
      } else {
        const found = (register.value ?? []).find((row) => row.id === dialog.activityId)
        const patch = found ? activityPatch(found, dialog.draft) : null
        if (found && patch) await patchActivity(api, found.id, { ...patch, version: found.version })
      }
      setDialog(null)
      setNotice({ tone: 'success', words: { key: isNew ? 'pv.done.activityAdded' : 'pv.done.activitySaved', params: { name: dialog.draft.name.trim() } } })
      void loadAll()
    } catch (error) {
      setDialog((current) => (current?.kind === 'activity' ? { ...current, busy: false, problem: { key: problemOf(error) } } : current))
    }
  }
  const archiveNow = async () => {
    if (dialog?.kind !== 'archive') return
    const found = (register.value ?? []).find((row) => row.id === dialog.activityId)
    if (!found) return
    setDialog({ ...dialog, busy: true, problem: null })
    try {
      await archiveActivity(api, found.id, found.version)
      setDialog(null)
      setNotice({ tone: 'success', words: { key: 'pv.done.archived', params: { name: found.name } } })
      void loadAll()
    } catch (error) {
      setDialog((current) => (current?.kind === 'archive' ? { ...current, busy: false, problem: { key: problemOf(error) } } : current))
    }
  }

  // ---- files and exports ----
  const openFile = async (fileId: string) => {
    try {
      window.open(await fileAddress(api, fileId), '_blank', 'noopener')
    } catch (error) {
      setNotice({ tone: 'danger', words: { key: problemOf(error) } })
    }
  }
  const exportNotices = (ids: string[]) => {
    const rows = (notices.value ?? []).filter((row) => ids.includes(row.id))
    const header = ['version', 'label', 'state', 'languages', 'published', 'acknowledged', 'active']
    downloadText(
      `worker-notices-${today}.csv`,
      csvOf(header, rows.map((row) => [row.versionNo, row.label, row.status, languagesInOrder(row.languages).join(' '), row.publishedAt ?? '', row.acknowledgements?.acknowledged ?? '', row.acknowledgements?.active ?? ''])),
    )
  }
  const exportActivities = (ids: string[]) => {
    const rows = (register.value ?? []).filter((row) => ids.includes(row.id))
    const header = ['code', 'name', 'purpose', 'legalBasis', 'dataSubjects', 'dataCategories', 'recipients', 'processors', 'transfers', 'retention', 'security', 'status']
    downloadText(
      `processing-register-${today}.csv`,
      csvOf(header, rows.map((row) => [row.code, row.name, row.purpose, row.legalBasis, row.dataSubjects.join(' | '), row.dataCategories.join(' | '), row.recipients.join(' | '), row.processors.join(' | '), row.transfers, row.retention, row.security, row.status])),
    )
  }

  const model: PrivacyViewModel = {
    prefix,
    can,
    view,
    overview,
    companyId,
    notices,
    dpia,
    register,
    peopleRules: rules,
    registerFilter,
    selectedNotices,
    selectedActivities,
    dpiaForm,
    uploading,
    dpiaProblem,
    dialog,
    stepUp,
    asOf,
    live,
    updates,
    notice,
    origin,
    today,
    timeZone: pageTimeZone(),
    moreDuties: depthDutyStates(depthDuties),
    toLists,
  }

  return (
    <PrivacyView
      model={model}
      slots={{
        requests: <DataRequests companyId={companyId} companies={depthCompanies} />,
        retention: <RetentionRules companyId={companyId} companies={depthCompanies} />,
        duties: (
          <DepthDutiesView
            model={depthDuties}
            onView={(next) => {
              go({ view: next })
              window.requestAnimationFrame(showLists)
            }}
          />
        ),
        newRequest: can.requests && session.permissions.includes('privacy.requests.manage') ? <NewRequestButton /> : undefined,
      }}
      actions={{
        onPeopleRulesRetry: () => void loadRules(),
        onCompany: (id) => go({ company: id, open: null }),
        onView: (next) => go({ view: next }),
        onPrintDpiaSample: () => printPaper(sampleDpiaPaper(locale, overview.value?.find((entry) => entry.company.id === companyId)?.company.name ?? '')),
        onRetry: () => void loadAll(),
        onShowUpdates: () => void loadAll(),
        onDismissNotice: () => setNotice(null),
        onOpenNotice: (id) => go({ open: id }),
        onNewNotice: openNewNotice,
        onSelectNotices: setSelectedNotices,
        onExportNotices: exportNotices,
        onCopyAddress: (address) => {
          void navigator.clipboard?.writeText(address).then(
            () => setNotice({ tone: 'success', words: { key: 'pv.done.copied' } }),
            () => setNotice({ tone: 'warning', words: { key: 'pv.problem.copy' } }),
          )
        },
        onStartDpia: () => setDialog({ kind: 'newDpia', scope: '', busy: false, problem: null }),
        onUploadDpia: (file) => void uploadDpia(file),
        onDpiaForm: (change) =>
          setDpiaForm((current) => {
            const next = { ...current, ...change }
            if (change.signedOn && !current.reviewDueOn) next.reviewDueOn = reviewDefault(change.signedOn)
            return next
          }),
        onStoreDpia: () => void storeDpiaNow(),
        onSignedByMe: () => setDpiaForm((current) => ({ signedByName: session.user.displayName, signedOn: today, reviewDueOn: current.reviewDueOn || reviewDefault(today) })),
        onOpenFile: (fileId) => void openFile(fileId),
        onRegisterFilter: setRegisterFilter,
        onSelectActivities: setSelectedActivities,
        onExportActivities: exportActivities,
        onNewActivity: () => openActivity(null),
        onOpenActivity: (id) => openActivity(id),
        onArchive: (id) => setDialog({ kind: 'archive', activityId: id, busy: false, problem: null }),
        onStepUpSubmit: (code) => void submitStepUp(code),
        onStepUpClose: closeStepUp,
        onCloseDialog: () => {
          if (dialog?.kind === 'notice') go({ open: null })
          setDialog(null)
        },
        onNewNoticeDraft: (change) =>
          setDialog((current) => {
            if (current?.kind !== 'newNotice') return current
            // Another notice has versions of its own: its label is suggested anew.
            const label = change.kind && change.kind !== current.draft.kind ? { label: suggestedLabel((notices.value ?? []).filter((row) => row.kind === change.kind).map((row) => row.label), today) } : {}
            return { ...current, draft: { ...current.draft, ...label, ...change }, problem: null }
          }),
        onCreateNotice: () => void createNoticeNow(),
        onText: (locale, text) => setDialog((current) => (current?.kind === 'notice' ? { ...current, texts: { ...current.texts, [locale]: text }, done: null } : current)),
        onSaveText: (locale) => void saveText(locale),
        onRemoveText: (locale) => void removeText(locale),
        onTakeOutLine: () => void takeOutLine(),
        onWriteNotice: (kind) => {
          const target = writeTarget(notices.value ?? [], kind)
          if ('open' in target) go({ view: 'notices', open: target.open })
          else openNewNotice(target.fresh)
        },
        onAddLanguage: (adding) =>
          setDialog((current) => {
            if (current?.kind !== 'notice') return current
            // Added as text: an empty field for it appears with the others (saved with Save).
            const texts = adding?.as === 'text' ? { ...current.texts, [adding.locale]: current.texts[adding.locale] ?? '' } : current.texts
            return { ...current, adding, texts }
          }),
        onUploadTextPdf: (locale, file) => void uploadPdf(locale, file),
        onPublish: (sample) => void publish(sample),
        onDeleteDraft: (confirm) => void removeDraft(confirm),
        onNewVersionFrom: (kind) => openNewNotice(kind),
        onPaper: (change) => setDialog((current) => (current?.kind === 'notice' ? { ...current, paper: { ...current.paper, ...change } } : current)),
        onRecordPaper: () => void recordPaper(),
        onDpiaScope: (scope) => setDialog((current) => (current?.kind === 'newDpia' ? { ...current, scope } : current)),
        onCreateDpia: () => void createDpiaNow(),
        onActivityDraft: (change) => setDialog((current) => (current?.kind === 'activity' ? { ...current, draft: { ...current.draft, ...change } } : current)),
        onSaveActivity: () => void saveActivity(),
        onConfirmArchive: () => void archiveNow(),
      }}
    />
  )
}
