'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import type { Department } from '../../../lib/department/model'
import { getProductionCustomers } from '../_shared/customer/use-customers'
import { closeRule, createRule, getRules, getStructures, patchRule, previewRule, type RulePreview, type RuleRow, type StructureRow } from './api'
import { newRuleDraftOf, placeOf, problemKeyOf, ruleBodyOf, ruleDraftOf, ruleHeldOf, ruleNoOf, rulesOf, sameRuleOf, type RuleDraft } from './model'
import type { RuleWindowActions, RuleWindowModel } from './view/Windows'

/**
 * owb-ss8 (8.3 + 8.4) — the window of one rule for its three doors (the page, the customer's part "How its orders are handled", a
 * structure's "New rule with it…"): it uses what the page holds (structures, rules, customers) or reads them, keeps the draft, and
 * saves with ONE call (POST a new rule — the API places it above the first rule that would take all its orders — or PATCH at the read
 * version); "Close this rule" closes it (kept, can open again). Done → `onSaved()`.
 *
 * owr-s3-5 step 3 (walk 122, PL-walks G5): while the draft names a structure and is not a second rule for the same orders, the window reads
 * what the rule as drafted does NOW (`GET /production/structure-rules/preview`, owr-s3-4) — the open orders it would take and the lines
 * that would change their structure — again after each change of the sentence (a short wait first; a later read wins).
 */
const PREVIEW_WAIT_MS = 250

interface Held {
  readonly structures?: readonly StructureRow[] | null
  readonly rules?: readonly RuleRow[] | null
  readonly customers?: readonly { readonly id: string; readonly name: string }[] | null
  readonly manageStructures?: boolean
  readonly onSaved?: (done: 'saved' | 'added' | 'closed') => void
  /** "Open the structure ›" in the window (the page's door; absent: the window offers no such button). */
  readonly onOpenStructure?: (structureId: string) => void
  /** owr-s3-5: the factory's departments (the chosen structure's route said by its steps' names); absent: its words. */
  readonly departments?: readonly Department[]
}

interface RuleState {
  readonly draft: RuleDraft | null
  readonly rule: RuleRow | null
  readonly busy: boolean
  readonly problem: string | null
  readonly structures: readonly StructureRow[] | null
  readonly rules: readonly RuleRow[] | null
  readonly customers: readonly { readonly id: string; readonly name: string }[] | null
  readonly manage: boolean
}

const CLOSED: RuleState = { draft: null, rule: null, busy: false, problem: null, structures: null, rules: null, customers: null, manage: false }

/** What the rule as drafted would do now: the terms it was read for, and the answer (undefined: being read; null: could not be read). */
interface PreviewState {
  readonly terms: string
  readonly value: RulePreview | null | undefined
}

export function useRuleWindow(api: ApiClient | null, held: Held = {}): { readonly openNew: (preset?: Parameters<typeof newRuleDraftOf>[0]) => void; readonly openRule: (rule: RuleRow) => void; readonly model: RuleWindowModel; readonly actions: RuleWindowActions } {
  const [state, setState] = useState<RuleState>(CLOSED)
  const latest = useRef(held)
  latest.current = held

  const readWhatIsMissing = useCallback(() => {
    if (!api) return
    if (!latest.current.structures)
      getStructures(api)
        .then((answer) => setState((current) => ({ ...current, structures: answer.structures, manage: answer.may.manage })))
        .catch(() => setState((current) => ({ ...current, structures: [] })))
    if (!latest.current.rules)
      getRules(api)
        .then((answer) => setState((current) => ({ ...current, rules: answer.rules })))
        .catch(() => setState((current) => ({ ...current, rules: [] })))
    if (!latest.current.customers)
      getProductionCustomers(api, 'work-orders')
        .then((answer) => setState((current) => ({ ...current, customers: answer.customers.map((party) => ({ id: party.id, name: party.name })) })))
        .catch(() => setState((current) => ({ ...current, customers: [] })))
  }, [api])

  const openNew = useCallback(
    (preset: Parameters<typeof newRuleDraftOf>[0] = {}) => {
      // owb-ss-lm4b (prototype ruleNew): a new rule starts on the first open structure unless the door names one.
      const first = (latest.current.structures ?? []).find((row) => !row.closed)?.id ?? null
      setState({ ...CLOSED, draft: newRuleDraftOf({ ...preset, structureId: preset.structureId ?? first }) })
      readWhatIsMissing()
    },
    [readWhatIsMissing],
  )
  const openRule = useCallback(
    (rule: RuleRow) => {
      setState({ ...CLOSED, draft: ruleDraftOf(rule), rule })
      readWhatIsMissing()
    },
    [readWhatIsMissing],
  )

  const structures = held.structures ?? state.structures ?? []
  const open = rulesOf(held.rules ?? state.rules ?? []).open
  const heldWords = state.draft ? ruleHeldOf(state.draft, open, structures) : null

  // ---- G5: what the rule as drafted does now ----
  const [preview, setPreview] = useState<PreviewState>({ terms: '', value: undefined })
  const draft = state.draft
  const askable = !!api && !!draft && !!draft.structureId && !sameRuleOf(open, draft)
  const terms = askable && draft ? JSON.stringify([draft.id, draft.partyId, draft.category, draft.structureId]) : ''
  useEffect(() => {
    if (!api || !terms) return
    const [ruleId, partyId, category, structureId] = JSON.parse(terms) as [string | null, string | null, string | null, string]
    const controller = new AbortController()
    const wait = setTimeout(() => {
      previewRule(api, { ruleId, partyId, category, structureId }, controller.signal)
        .then((value) => setPreview({ terms, value }))
        .catch(() => {
          if (!controller.signal.aborted) setPreview({ terms, value: null })
        })
    }, PREVIEW_WAIT_MS)
    return () => {
      clearTimeout(wait)
      controller.abort()
    }
  }, [api, terms])
  const previewNow = preview.terms === terms ? preview.value : undefined
  const set = (patch: Partial<RuleDraft>) => setState((current) => (current.draft && !current.busy ? { ...current, draft: { ...current.draft, ...patch }, problem: null } : current))

  const save = async () => {
    const draft = state.draft
    if (!api || !draft || state.busy || heldWords) return
    setState((current) => ({ ...current, busy: true, problem: null }))
    try {
      if (draft.id === null) await createRule(api, ruleBodyOf(draft))
      else await patchRule(api, draft.id, { version: draft.version, ...ruleBodyOf(draft) })
      setState(CLOSED)
      latest.current.onSaved?.(draft.id === null ? 'added' : 'saved')
    } catch (error) {
      setState((current) => ({ ...current, busy: false, problem: problemKeyOf(error, true) }))
    }
  }
  const closeIt = async () => {
    const rule = state.rule
    if (!api || !rule || state.busy) return
    setState((current) => ({ ...current, busy: true, problem: null }))
    try {
      await closeRule(api, rule.id, false)
      setState(CLOSED)
      latest.current.onSaved?.('closed')
    } catch (error) {
      setState((current) => ({ ...current, busy: false, problem: problemKeyOf(error, true) }))
    }
  }

  const model = useMemo<RuleWindowModel>(
    () => ({
      open: state.draft !== null,
      draft: state.draft,
      rule: state.rule,
      ruleNo: state.rule ? ruleNoOf(open, state.rule.id) : 0,
      structures,
      customers: held.customers ?? state.customers,
      place: state.draft ? placeOf(open, state.draft, state.draft.id) : 0,
      total: open.length,
      under: state.draft ? (open.filter((rule) => rule.id !== state.draft!.id)[placeOf(open, state.draft, state.draft.id) - 1] ?? null) : null,
      openStructure: held.onOpenStructure !== undefined,
      manageStructures: held.manageStructures ?? state.manage,
      held: heldWords,
      busy: state.busy,
      problem: state.problem,
      preview: previewNow,
      departments: held.departments,
    }),
    [state, open, structures, held.customers, held.manageStructures, held.onOpenStructure, heldWords, previewNow, held.departments],
  )

  const actions: RuleWindowActions = {
    onClose: () => setState((current) => (current.busy ? current : CLOSED)),
    onParty: (partyId) => set({ partyId }),
    onCategory: (category) => set({ category }),
    onStructure: (structureId) => set({ structureId }),
    onNote: (note) => set({ note }),
    onSave: () => void save(),
    onCloseRule: () => void closeIt(),
    onOpenStructure: (structureId) => {
      if (state.busy) return
      setState(CLOSED)
      latest.current.onOpenStructure?.(structureId)
    },
  }
  return { openNew, openRule, model, actions }
}
