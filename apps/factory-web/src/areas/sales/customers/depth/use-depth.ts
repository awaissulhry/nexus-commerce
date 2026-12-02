'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { useLiveBus } from '../../../../shell/live/use-live'
import { isStepUpCancelled, useStepUp } from '../../../admin/shared/step-up'
// B-TH-260: the record's tab as the record reads it (every old `?tab=` mapped: Tax & terms and Requirements are Terms & requirements).
import { partyTabOf } from '../../../parties/_shared/model'
import {
  accessCopy,
  addRequirement,
  endRequirement,
  eraseContact,
  placeHold,
  readCompanyTerms,
  readGlance,
  readHolds,
  readPartyFiles,
  readPrivacy,
  readRequirements,
  recordObjection,
  releaseHold,
  replaceRequirement,
  searchStyles,
  setLawfulBasis,
  type CompanyTerms,
  type Glance,
  type Hold,
  type Holds,
  type PartyFile,
  type Privacy,
  type PrivacyContact,
  type Requirement,
  type Requirements,
  type StyleOption,
} from './api'
import {
  basisBody,
  basisDraftOf,
  basisProblems,
  blankRequirement,
  depthCan,
  endReasonProblem,
  failedAgain,
  failedRead,
  holdDraftProblem,
  holdRefusal,
  LOADING,
  privacyRefusal,
  problemOf,
  ready,
  requirementBody,
  requirementDraftOf,
  requirementProblems,
  requirementRefusal,
  todayOf,
  objectionAt, // F-CA-228
  PLACED_REASON, // owr-s2-20
  wordsProblem,
  type HoldDialog,
  type Notice,
  type PrivacyDialog,
  type Read,
  type RequirementDialog,
} from './model'

/**
 * The customer record's W2b container (B-W2b-324): reads the customer at a glance on the Overview (one call; again on the
 * live events of this customer and on a reconnect), the holds and the PO number per company on Tax & terms, the
 * requirements on their tab, the contacts' privacy on Addresses & contacts; does every write with the version read and one
 * Idempotency-Key per attempt (a 409 reads again and says someone else changed it); an erasure asks a fresh code (the
 * step-up opens on the API's 403 `stepUp` and runs once more). After a write the glance is read again, and the party
 * when a contact changed (the record's own read).
 */
export function useCustomerDepth(partyId: string) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const params = useSearchParams()
  const tab = partyTabOf('customers', params?.get('tab')) // B-TH-260
  const can = useMemo(() => depthCan(session.permissions), [session.permissions])
  const readsCustomer = session.permissions.includes('parties.view') // F-CA-fx5 (walk W-05): the record's own right — without it the page refuses
  const today = useMemo(() => todayOf(), [])
  const companyId = session.company?.id ?? null
  const companies = useMemo(() => session.companies.map((company) => ({ id: company.id, name: company.name })), [session.companies])
  const reloadParty = useRef<() => void>(() => undefined)
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)

  // ---- reads ----
  const [glance, setGlance] = useState<Read<Glance>>(LOADING)
  const [holds, setHolds] = useState<Read<Holds>>(LOADING)
  const [terms, setTerms] = useState<Read<CompanyTerms>>(LOADING)
  const [requirements, setRequirements] = useState<Read<Requirements>>(LOADING)
  const [privacy, setPrivacy] = useState<Read<Privacy>>(LOADING)

  const readOne = useCallback(async <T,>(work: () => Promise<T>, set: (read: Read<T> | ReturnType<typeof failedAgain>) => void) => {
    try {
      set(ready(await work()))
    } catch (error) {
      set(failedAgain(problemOf(error)))
    }
  }, [])
  const loadGlance = useCallback(() => readOne(() => readGlance(api, partyId, companyId), setGlance), [api, companyId, partyId, readOne])
  const loadHolds = useCallback(() => readOne(() => readHolds(api, partyId), setHolds), [api, partyId, readOne])
  const loadTerms = useCallback(() => readOne(() => readCompanyTerms(api, partyId), setTerms), [api, partyId, readOne])
  const loadRequirements = useCallback(() => readOne(() => readRequirements(api, partyId), setRequirements), [api, partyId, readOne])
  const loadPrivacy = useCallback(() => (readsCustomer ? readOne(() => readPrivacy(api, partyId), setPrivacy) : Promise.resolve()), [api, partyId, readOne, readsCustomer]) // F-CA-fx5 (walk W-05): only who may read the customer — the refused page sends no People read

  const loadTab = useCallback(() => {
    // ct-fx3 G-W07 (walk W-07; P0-B3, Z43): a reader without parties.view gets the refused page — no read of any tab is sent (403 × 3).
    if (!readsCustomer) return
    // F-SA-271: the glance also on Money (the credit) and People & addresses (riders and profiles).
    // F-CT-525 (customer Terms & requirements, ct-w2 W2.3; Z32): the Overview also reads the terms per company (its Payment fact).
    if (tab === 'overview') void Promise.all([loadGlance(), loadTerms()])
    // F-CM-301 (customer MONEY tab, 13-backend §4.2): Money also reads the holds — Release… needs the hold's version (the glance has none).
    else if (tab === 'money') void Promise.all([loadGlance(), loadHolds()])
    // B-TH-260: Terms & requirements reads the hold, the PO-number terms and the requirements in force together.
    else if (tab === 'terms') void Promise.all([loadHolds(), loadTerms(), loadRequirements()])
    // F-CA-228 (ca-w2 W2.5): People reads the contacts' privacy only — its riders and profiles are its own reads now (the glance stays the
    // Overview's and Money's).
    else if (tab === 'people') void loadPrivacy() // F-SA-271: Addresses & contacts → People & addresses
  }, [loadGlance, loadHolds, loadPrivacy, loadRequirements, loadTerms, readsCustomer, tab])

  useEffect(() => {
    loadTab()
  }, [loadTab])

  // Live: a change of this customer (or one that names no customer) reads the tab shown again, a burst once.
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null)
  const live = useLiveBus({
    onChange: (change) => {
      const about = change.fields.partyId ?? change.fields.customerId
      if (typeof about === 'string' && about !== partyId) return
      if (!/^(party\.|sample_round\.|repair|sales_order\.|credit_|payment\.|invoice\.|quote\.)/.test(change.type)) return
      if (pending.current) clearTimeout(pending.current)
      pending.current = setTimeout(() => loadTab(), 400)
    },
    onReconnect: () => loadTab(),
  })
  useEffect(() => () => (pending.current ? clearTimeout(pending.current) : undefined), [])

  const [notice, setNotice] = useState<Notice>(null)
  // F-CT-401 (customer Terms & requirements, ct-w1 W1.4; 18-lead-settles Z5): the notice of the hold, PO and requirement acts made on
  // Terms — drawn in the record's ONE notice area there (TermsNotices); `notice` is then the personal-data acts' only (People's line).
  const [termsNotice, setTermsNotice] = useState<Notice>(null)
  const actNotice = (next: Notice) => {
    if (tab === 'terms') setTermsNotice(next)
  }
  // F-CT-401: end

  // ---- Tax & terms › Hold ----
  const [holdDialog, setHoldDialog] = useState<HoldDialog | null>(null)
  // owr-s2-20 (the Owner's "One hold"): the design's window — no reason to pick (PLACED_REASON); the why optional: none typed sends the
  // window's words for it (`noWhy`, the reader's language). owr-s2-29: the company is the caller's — the customer's own company, or null
  // (every company) for a customer of every company (the design's hold is the customer's: no company to pick); none named: the session's.
  const openPlace = (company?: string | null) => setHoldDialog({ kind: 'place', draft: { companyId: company === undefined ? companyId : company, words: '' }, busy: false, failed: null, tried: false })
  const confirmHold = async (noWhy?: string) => {
    const dialog = holdDialog
    if (!dialog || dialog.busy) return
    if (holdDraftProblem(dialog.draft)) {
      setHoldDialog({ ...dialog, tried: true })
      return
    }
    setHoldDialog({ ...dialog, busy: true, failed: null, tried: true })
    try {
      const answer = await placeHold(api, partyId, { companyId: dialog.draft.companyId, reason: PLACED_REASON, words: dialog.draft.words.trim() || (noWhy ?? '').trim() }, newIdempotencyKey())
      setHolds(ready(answer))
      setHoldDialog(null)
      actNotice({ tone: 'success', words: { key: 'hold.placed' } }) // F-CT-401 (Z5)
      if (tab !== 'terms') void loadGlance() // F-CT-401: the glance is Money's and the Overview's (Terms draws the holds read itself)
    } catch (error) {
      setHoldDialog({ ...dialog, busy: false, failed: holdRefusal(error), tried: true })
      if (isApiError(error) && error.kind === 'conflict') void loadHolds()
    }
  }
  // owr-s2-29 (prototype rec.js:477 "You lift the hold with one button"; Terms' "Lift the hold" = `custHold`, no window): ONE press lifts
  // the hold; the server keeps words with a release, so the reader's "No reason given" goes with it (`words`). One lift at a time; a
  // refusal is the notice (a 409 reads the holds again).
  const lifting = useRef(false)
  const liftHold = async (hold: Hold, words: string) => {
    if (lifting.current) return
    lifting.current = true
    try {
      setHolds(ready(await releaseHold(api, partyId, hold.id, { version: hold.version, words: words.trim() }, newIdempotencyKey())))
      actNotice({ tone: 'success', words: { key: 'hold.released' } })
      if (tab !== 'terms') void loadGlance()
    } catch (error) {
      actNotice({ tone: 'danger', words: { key: holdRefusal(error) } })
      if (isApiError(error) && error.kind === 'conflict') void loadHolds()
    } finally {
      lifting.current = false
    }
  }
  // F-CT-401 (ct-w1 W1.4): the hold's on/off switch went (Put on hold… / Release… are the acts, S1); the PO rule is ONE PUT per act and
  // company from the tab's own company window (record/terms/use-terms-tab.ts) — its answer lands here (`terms.onAnswer`), no loop.

  // ---- Requirements ----
  const [reqDialog, setReqDialog] = useState<RequirementDialog | null>(null)
  const [styles, setStyles] = useState<Read<readonly StyleOption[]> | null>(null)
  const [files, setFiles] = useState<Read<readonly PartyFile[]> | null>(null)
  // F-CT-502 (customer Terms & requirements, ct-w2 W2.1; S1): the style picker searches on the server — our own styles and THIS customer's
  // (`forCustomer`), one search per typed pause (300 ms; an older answer never lands over a newer one); the styles picked stay chosen.
  const [styleQuery, setStyleQuery] = useState('')
  const pickingStyles = reqDialog !== null && reqDialog.kind !== 'end' && can.styles
  useEffect(() => {
    if (!pickingStyles) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setStyles(LOADING)
      searchStyles(api, styleQuery, partyId, controller.signal)
        .then((rows) => {
          if (!controller.signal.aborted) setStyles(ready(rows))
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) setStyles(failedRead(problemOf(error)))
        })
    }, 300)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [api, partyId, pickingStyles, styleQuery])
  const loadPickers = () => {
    setStyleQuery('')
    if (can.files && files === null) {
      setFiles(LOADING)
      void readOne(() => readPartyFiles(api, partyId), setFiles)
    }
  }
  // F-CT-502: end
  const openAdd = () => {
    loadPickers()
    setReqDialog({ kind: 'add', target: null, draft: blankRequirement(companyId), busy: false, failed: null, tried: false })
  }
  const openReplace = (row: Requirement) => {
    loadPickers()
    setReqDialog({ kind: 'replace', target: row, draft: requirementDraftOf(row), busy: false, failed: null, tried: false })
  }
  const openEnd = (row: Requirement) => setReqDialog({ kind: 'end', target: row, reason: '', busy: false, failed: null, tried: false })
  const confirmRequirement = async () => {
    const dialog = reqDialog
    if (!dialog || dialog.busy) return
    if (dialog.kind === 'end' ? endReasonProblem(dialog.reason) : Object.keys(requirementProblems(dialog.draft)).length > 0) {
      setReqDialog({ ...dialog, tried: true })
      return
    }
    setReqDialog({ ...dialog, busy: true, failed: null, tried: true })
    try {
      const answer =
        dialog.kind === 'end'
          ? await endRequirement(api, partyId, dialog.target.id, { version: dialog.target.version, reason: dialog.reason.trim() }, newIdempotencyKey())
          : dialog.kind === 'replace'
            ? await replaceRequirement(api, partyId, dialog.target!.id, { ...requirementBody(dialog.draft), version: dialog.target!.version, reason: dialog.draft.reason.trim() || null }, newIdempotencyKey())
            : await addRequirement(api, partyId, requirementBody(dialog.draft), newIdempotencyKey())
      setRequirements(ready(answer))
      setReqDialog(null)
      actNotice({ tone: 'success', words: { key: `req.done.${dialog.kind}` } }) // F-CT-401 (Z5)
      if (tab !== 'terms') void loadGlance() // F-CT-401
    } catch (error) {
      setReqDialog({ ...dialog, busy: false, failed: requirementRefusal(error), tried: true })
      if (isApiError(error) && error.kind === 'conflict') void loadRequirements()
    }
  }

  // ---- contacts: lawful basis, objection, access copy, erasure ----
  const [privacyDialog, setPrivacyDialog] = useState<PrivacyDialog | null>(null)
  const openPrivacy = (kind: PrivacyDialog['kind'], contact: PrivacyContact) => {
    if (kind === 'basis') setPrivacyDialog({ kind, contact, draft: basisDraftOf(contact), busy: false, failed: null, portal: false, tried: false })
    else setPrivacyDialog({ kind, contact, words: '', busy: false, failed: null, portal: false, tried: false, copy: null, kept: null, ...(kind === 'objection' ? { day: today } : {}) }) // F-CA-228: the objection's day, today to start
  }
  const confirmPrivacy = async () => {
    const dialog = privacyDialog
    if (!dialog || dialog.busy) return
    const problem = dialog.kind === 'basis' ? Object.keys(basisProblems(dialog.draft, today)).length > 0 : wordsProblem(dialog.words) !== null
    if (problem) {
      setPrivacyDialog({ ...dialog, tried: true })
      return
    }
    setPrivacyDialog({ ...dialog, busy: true, failed: null, portal: false, tried: true })
    const contact = dialog.contact
    try {
      if (dialog.kind === 'basis') {
        setPrivacy(ready(await setLawfulBasis(api, partyId, contact.id, basisBody(dialog.draft, contact.version), newIdempotencyKey())))
        setPrivacyDialog(null)
        setNotice({ tone: 'success', words: { key: 'privacy.done.basis', params: { name: contact.name } } })
      } else if (dialog.kind === 'objection') {
        setPrivacy(ready(await recordObjection(api, partyId, contact.id, { version: contact.version, words: dialog.words.trim(), at: objectionAt(dialog.day) /* F-CA-228 (R-B7): the real day */ }, newIdempotencyKey())))
        setPrivacyDialog(null)
        setNotice({ tone: 'success', words: { key: 'privacy.done.objection', params: { name: contact.name } } })
      } else if (dialog.kind === 'copy') {
        const copy = await accessCopy(api, partyId, contact.id, { words: dialog.words.trim() }, newIdempotencyKey())
        setPrivacyDialog({ ...dialog, busy: false, copy })
      } else {
        const erased = await guard('erase.stepUp', () => eraseContact(api, partyId, contact.id, { version: contact.version, words: dialog.words.trim() }, newIdempotencyKey()))
        setPrivacy(ready(erased.privacy))
        setPrivacyDialog({ ...dialog, busy: false, kept: erased.kept })
        reloadParty.current()
      }
    } catch (error) {
      if (isStepUpCancelled(error)) {
        setPrivacyDialog({ ...dialog, busy: false, failed: 'erase.notErased' })
        return
      }
      const refusal = privacyRefusal(error)
      setPrivacyDialog({ ...dialog, busy: false, failed: refusal.key, portal: refusal.portal })
      if (isApiError(error) && error.kind === 'conflict' && !refusal.portal) void loadPrivacy()
    }
  }

  return {
    can,
    today,
    companyId,
    companies,
    live,
    notice,
    onDismissNotice: () => setNotice(null),
    setReloadParty: (reload: () => void) => {
      reloadParty.current = reload
    },
    glance: { read: glance, onRetry: () => void loadGlance() },
    // F-CT-401 (Z5): the notice of the acts made on Terms.
    termsNotice,
    onDismissTermsNotice: () => setTermsNotice(null),
    holds: {
      read: holds,
      dialog: holdDialog,
      onPlace: openPlace,
      onRelease: (hold: Hold, words: string) => void liftHold(hold, words), // owr-s2-29: one press, no window
      onDraft: (dialog: HoldDialog) => setHoldDialog(dialog),
      onConfirm: (noWhy?: string) => void confirmHold(noWhy), // owr-s2-20: the window's "No reason given" in the reader's words
      onClose: () => setHoldDialog(null),
      onRetry: () => void loadHolds(),
    },
    // F-CT-401 (ct-w1 W1.4): the terms per company — the ONE read (Terms; W2.3: Money and the Overview), and a write's answer kept.
    terms: {
      read: terms,
      onAnswer: (answer: CompanyTerms) => setTerms(ready(answer)),
      onRetry: () => void loadTerms(),
    },
    requirements: {
      read: requirements,
      dialog: reqDialog,
      styles,
      files,
      styleQuery, // F-CT-502
      onStyleSearch: setStyleQuery, // F-CT-502
      onAdd: openAdd,
      onReplace: openReplace,
      onEnd: openEnd,
      onDraft: (dialog: RequirementDialog) => setReqDialog(dialog),
      onConfirm: () => void confirmRequirement(),
      onClose: () => setReqDialog(null),
      onRetry: () => void loadRequirements(),
    },
    privacy: {
      read: privacy,
      dialog: privacyDialog,
      stepUp,
      onOpen: openPrivacy,
      onDraft: (dialog: PrivacyDialog) => setPrivacyDialog(dialog),
      onConfirm: () => void confirmPrivacy(),
      onClose: () => setPrivacyDialog(null),
      onRetry: () => void loadPrivacy(),
      onStepUpCode: (code: string) => void submitStepUp(code),
      onStepUpClose: cancelStepUp,
    },
  }
}

export type CustomerDepthState = ReturnType<typeof useCustomerDepth>
