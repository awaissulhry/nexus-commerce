'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Package } from 'lucide-react'
import { useConfirmFeedback } from '@nexus/ui/floor'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { Department } from '../../../lib/department/model'
import { useDepartments } from '../../../lib/department/use-departments'
import { baseLocaleOf } from '../../../lib/i18n/locales'
import { useT } from '../../../lib/i18n/provider'
import { useWhenGone } from '../../queue/when-gone'
import { useFloor } from '../../FloorApp'
import { FLOOR_ROUTE_KIND, recordDeptOf } from '../../me/record'
import type { TaskProblem } from '../../tasks/shared/task-api'
import { FloorDoItAnyway } from '../../tasks/shared/view/FloorDoItAnyway'
import type { OverrideWarning } from '../../../lib/window-shell/override'
import type { SentNote } from '../../me/sent-log'
import { changeRoute, fetchBasket, fetchTeam, moveBaskets, moveBasketsOnline, movedNoteOf, normalRoute, type BasketPicture, type MoveAnswer, type MoveBody, type RouteTarget } from '../api'
import { orderScopes, teamOrderCountOf } from '../../leader/model'
import { basketNameOf, deptEnglishOf, deptOf, heldOf, rowPictureOf, viewOf, type BasketView } from '../model'
import { BASKET_NS } from '../parts'
import { problemWordsOf, stayWordsOf } from '../refusal'
import { undoStore } from '../undo/store'
import { addableOf, chosenOf, editsOf, EMPTY_DRAFT, hereDepartmentOf, hereIndexOf, manyRowsOf, offRouteOf, packFirstWarningsOf, piecesOfBasket, planMany, planOne, READY_KEY, routeStepsOf, routeViewOf, savedLinesOf, sentBasketsOfGroup, stepRowsOf, turnStep, type BackWhy, type Choice, type ManyBasket, type RouteDraft, type StepRow } from './model'
import { addSent, sentEntryOf } from '../../me/sent-log' // owr-s5-f2: My record keeps a route change (device only)
import { newIdempotencyKey } from '../../../lib/api/client'
import type { RouteEditorAction } from '../route/view/RouteEditorView'
import { StepsWindowView, type StepsHead, type StepsWindowAction } from './view/StepsWindowView'

/**
 * owb-fl6 steps 1–2 — the Steps window's container: one basket (from its page: the read it has; from the leader's list: read here by its
 * code) or many (Change all on an order: each basket read here, at once). A tap sends fl2's move (`POST /production/baskets/move`; many =
 * one call per target step, as each work order has its own steps), puts the Undo bar's entry, and closes. The route editor sends
 * `POST /production/baskets/route` (or `/route/normal`), online only. A refusal stays in the window, in words.
 * owb-fl-lm7 (P/fsteps.js fsEditModal `sibs`): the route window of ONE basket offers "Only this basket · All baskets of the order (n)"
 * only when the team has more than one basket of that order — n from the leader's row (`orderBaskets`), else read once from the team
 * read when the route window opens; a failed read offers both with no count (as before).
 * owr-s5-ov-c4-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C42; build/notes/owr-s5-ov-c4-web-design.md, main's yes of
 * 2026-12-04): "Ready to ship anyway" — one basket's Ready to ship before its last report, for a reader who may pass it (the read's
 * can.route) and online: sent online only; the API's 409 `override/PACK_FIRST` puts BASE's FloorDoItAnyway in the window's place (never a
 * sheet over a sheet; Cancel brings the Steps window back, nothing sent); its act sends the SAME body under the SAME client id with
 * `override`, then closes as a move does (My record, the Undo bar, read again). Change all keeps "stay" for the unpacked ones (left out).
 */

export type StepsTarget =
  | { readonly kind: 'view'; readonly view: BasketView; readonly orderBaskets?: number | null }
  | { readonly kind: 'code'; readonly code: string; readonly orderBaskets?: number | null }
  /**
   * Change all on an order: `label` the customer's code (the head), `number` the order's number (the window's title, as P fsteps.js).
   * owr-s5-17 (look row W-94 (4); P/fsteps.js fsHead for an order: its picture, its name in bold, "SEED-C1 · 2 baskets"): `subject` the
   * order's name and `picture` its picture as the leader's group head has them (absent or null: none).
   */
  | { readonly kind: 'order'; readonly salesOrderId: string | null; readonly label: string; readonly number?: string | null; readonly subject?: string | null; readonly picture?: BasketPicture | null; readonly codes: readonly string[] }

/** owr-s5-19 step 6 (W-94 (1)): each basket of many also keeps what its Choose row draws — what it is, its pieces, its picture. */
type ManyLoaded = ManyBasket & { readonly own: boolean; readonly addable?: readonly string[]; readonly label?: string | null; readonly pieces?: number | null; readonly picture?: BasketPicture | null }

type Loaded = { readonly state: 'loading' } | { readonly state: 'failed' } | { readonly state: 'one'; readonly view: BasketView } | { readonly state: 'many'; readonly baskets: readonly ManyLoaded[] }

type Mode = { readonly kind: 'steps' } | { readonly kind: 'why'; readonly key: string } | { readonly kind: 'route' } | { readonly kind: 'done'; readonly lines: readonly string[] }

/** owr-s5-ov-c4-web (C42): the Ready to ship the window holds — the body and client id as sent, what the Undo bar and My record keep. */
type PackAnyway = { readonly body: MoveBody; readonly clientEventId: string; readonly note: SentNote; readonly row: StepRow; readonly from: StepRow | null; readonly warnings: readonly OverrideWarning[] }

/**
 * owr-s5-17 (look row W-94 (4); P/fsteps.js fsHead for an order: `orderPics` · the order's subject in bold · "SEED-C1 · 2 baskets") —
 * the Change all window's head: the order's picture, its name in bold over "customer code · n baskets"; an order with no name says its
 * customer's code in bold over "n baskets" (as before); no picture: the picture part's own mark.
 */
export function orderHeadOf(target: Extract<StepsTarget, { readonly kind: 'order' }>, count: number, now: number): StepsHead {
  const id = target.salesOrderId ?? target.label
  const name = target.subject?.trim() || null
  const picture = target.picture ?? null
  return { id, code: target.label, label: name ?? target.label, customerCode: name ? target.label || null : null, picture: rowPictureOf({ id, code: target.label, label: name }, picture), held: heldOf(picture, now), count }
}

export function StepsWindowOf({ open, onClose, target, leader, onChanged }: { readonly open: boolean; readonly onClose: () => void; readonly target: StepsTarget | null; readonly leader: boolean; readonly onChanged: () => void }) {
  const { api, me, floorLocale: locale, sessionEnded, queue, queueSnapshot, online } = useFloor()
  const tb = useT(BASKET_NS)
  const feedback = useConfirmFeedback()
  // owr-s5-39 step 3: the departments in the floor's own language (Urdu: their nameI18n.ur), as its steps
  const { departments } = useDepartments(api, { locale })
  // owr-s5-n1 (look17b L17b-2 (1); P/fsteps.js:30 sNameL): on an Urdu floor each row's small English line (the same departments in English)
  const { departments: inBase } = useDepartments(api, { locale: baseLocaleOf(locale) })
  const english = useMemo(() => deptEnglishOf(locale, departments, inBase), [locale, departments, inBase])
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' })
  const [mode, setMode] = useState<Mode>({ kind: 'steps' })
  // "Saved here" is true until it went: then the window has nothing more to say.
  const [keptIds, setKeptIds] = useState<readonly string[]>([])
  useWhenGone(queueSnapshot.items, keptIds, () => {
    setKeptIds([])
    onChanged()
    onClose()
  })
  const [choice, setChoice] = useState<Choice>({ mode: 'all' })
  const [draft, setDraft] = useState<RouteDraft>(EMPTY_DRAFT)
  const [addOpen, setAddOpen] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // owr-s5-ov-c4-web (C42): "Ready to ship anyway" — the move it holds, and its own busy.
  const [anyway, setAnyway] = useState<PackAnyway | null>(null)
  const [anywayBusy, setAnywayBusy] = useState(false)
  // The team's baskets of this basket's order, read here when the opener did not say (undefined: not read; null: unknown).
  const [counted, setCounted] = useState<number | null | undefined>(undefined)

  const load = useCallback(async () => {
    if (!target) return
    if (target.kind === 'view') return setLoaded({ state: 'one', view: target.view })
    setLoaded({ state: 'loading' })
    if (target.kind === 'code') {
      const answer = await fetchBasket(api, target.code, false)
      const view = answer.ok ? viewOf(answer.value) : null
      return setLoaded(view ? { state: 'one', view } : { state: 'failed' })
    }
    const answers = await Promise.all(target.codes.map((code) => fetchBasket(api, code, false)))
    const baskets = answers.flatMap((answer) => {
      const view = answer.ok ? viewOf(answer.value) : null
      return view ? [{ bundleId: view.basket.id, code: view.basket.code, steps: view.route.steps, own: view.route.own, addable: view.route.addable, label: view.basket.words.label, pieces: piecesOfBasket(view.basket), picture: view.picture }] : []
    })
    setLoaded(baskets.length > 0 ? { state: 'many', baskets } : { state: 'failed' })
  }, [api, target])

  // Each opening starts afresh and reads once (the parent's target is a new object at each of its renders).
  const loadNow = useRef(load)
  loadNow.current = load
  useEffect(() => {
    if (!open) return
    setMode({ kind: 'steps' })
    setChoice({ mode: 'all' })
    setDraft(EMPTY_DRAFT)
    setAddOpen(false)
    setSaid(null)
    setCounted(undefined)
    setAnyway(null)
    void loadNow.current()
  }, [open])

  const one = loaded.state === 'one' ? loaded.view : null
  const many = loaded.state === 'many' ? loaded.baskets : null
  const given = target && target.kind !== 'order' ? (target.orderBaskets ?? null) : null
  const orderId = one?.basket.salesOrderId ?? null
  const wantCount = open && leader && mode.kind === 'route' && orderId !== null && given === null && counted === undefined
  useEffect(() => {
    if (!wantCount || !orderId) return
    let live = true
    fetchTeam(api)
      .then((answer) => live && setCounted(answer.ok ? teamOrderCountOf(answer.value, { salesOrderId: orderId }) : null))
      .catch(() => live && setCounted(null))
    return () => {
      live = false
    }
  }, [wantCount, orderId, api])
  const chosen = useMemo(() => (many ? chosenOf(many, choice) : []), [many, choice])
  const rows = useMemo(() => (one ? stepRowsOf(one.route.steps, locale) : []), [one, locale])
  const manyRows = useMemo(() => (many ? manyRowsOf(chosen, locale) : []), [many, chosen, locale])
  // The route editor's base: this basket, or the chosen basket with the most steps still to come (design fsEditModal).
  const base = one ? one.route.steps : [...chosen].sort((a, b) => b.steps.length - hereIndexOf(b.steps) - (a.steps.length - hereIndexOf(a.steps)))[0]?.steps ?? []
  const routeView = routeViewOf(base, draft, locale)
  // owb-fl-lm2b: the picture row on top (P fsHead): one basket's picture, label, customer and number; an order's label and how many.
  const head = useMemo((): StepsHead | null => {
    if (one) {
      const basket = { id: one.basket.id, code: one.basket.code, label: one.basket.words.label }
      return { id: basket.id, code: basket.code, label: basket.label, customerCode: one.basket.customerCode, picture: rowPictureOf(basket, one.picture), held: heldOf(one.picture, Date.now()) }
    }
    if (many && target?.kind === 'order') return orderHeadOf(target, many.length, Date.now())
    return null
  }, [one, many, target])
  if (!me || !target) return null

  // owr-s5-24 step 9 (b): a refusal in the floor's own words (../refusal.ts), never the office's English or a card code.
  const said$ = (found: TaskProblem): string => problemWordsOf(found, tb)
  const deptById = (id: string): Department | null => departments.find((dept) => dept.id === id) ?? null

  const act = async (run: () => Promise<TaskProblem | null>) => {
    if (busy) return
    setBusy(true)
    setSaid(null)
    try {
      const found = await run()
      if (found?.kind === 'signedOut') return void sessionEnded()
      if (found) {
        feedback('error')
        setSaid(said$(found))
      }
    } catch {
      feedback('error')
      setSaid(tb('dock.failed'))
    } finally {
      setBusy(false)
    }
  }

  const moveOne = (key: string, why: BackWhy | null) =>
    act(async () => {
      if (!one) return null
      const row = rows.find((candidate) => candidate.key === key)
      if (!row) return null
      const plan = planOne(one.route.steps, rows, row, { leader, why, passPackFirst: one.can.route && online })
      if (plan.kind === 'none') return null
      if (plan.kind === 'refused') return { kind: 'refused', code: plan.why, message: tb(plan.why === 'leaderBack' ? 'steps.leaderBack' : 'steps.packFirst'), fix: null }
      if (plan.kind === 'ask') {
        setMode({ kind: 'why', key })
        return null
      }
      const from = rows.find((candidate) => candidate.state === 'here')
      // owb-fl-f1c: online first, kept on the phone with no network (floor-sync production.baskets.move). owr-s5-26 step 2 (look F6 (3);
      // P/core.js:584 move() logs 'Basket' from → to): My record keeps the basket's code and the two departments the window showed.
      const note = { code: one.basket.code, fromDept: recordDeptOf(from?.dept ?? null), toDept: recordDeptOf(row.dept, row.key === READY_KEY) }
      // owr-s5-ov-c4-web (C42): Ready to ship before the last report goes online only; the 409 opens "Ready to ship anyway" (same body, same id).
      if (plan.packFirst) {
        const body: MoveBody = { bundleIds: [one.basket.id], toOperationId: null, kind: 'FORWARD' }
        const clientEventId = newIdempotencyKey()
        const answer = await moveBasketsOnline(api, body, clientEventId)
        if (!answer.ok) {
          const warnings = packFirstWarningsOf(answer.problem, tb)
          if (!warnings) return answer.problem
          feedback('warning')
          setAnyway({ body, clientEventId, note, row, from: from ?? null, warnings })
          return null
        }
        return movedOnline(answer.value, { body, clientEventId, note, row, from: from ?? null })
      }
      const sent = await moveBaskets(api, queue, online, { bundleIds: [one.basket.id], toOperationId: plan.move.toOperationId, kind: plan.move.kind, ...(plan.move.reason ? { reason: plan.move.reason } : {}) }, note)
      let groupId: string | null = null
      if (!sent.kept) {
        if (!sent.answer.ok) {
          // A warning the team leader may pass (a new count waits for them): the window asks why, then the same move goes with the reason.
          const warnings = packFirstWarningsOf(sent.answer.problem, tb)
          if (!warnings) return sent.answer.problem
          feedback('warning')
          const body: MoveBody = { bundleIds: [one.basket.id], toOperationId: plan.move.toOperationId, kind: plan.move.kind, ...(plan.move.reason ? { reason: plan.move.reason } : {}) }
          setAnyway({ body, clientEventId: newIdempotencyKey(), note, row, from: from ?? null, warnings })
          return null
        }
        if (sent.answer.value.moved === 0) return { kind: 'refused', code: 'STAY', message: stayWordsOf(sent.answer.value.stayWords[0], tb), fix: null }
        groupId = sent.answer.value.groupId
      }
      putUndoOne(row, from ?? null, groupId, sent.kept?.clientEventId ?? null)
      feedback('success')
      // Kept: nothing changed at the office yet (nothing to read again); the window says it is saved on this phone.
      if (sent.kept) {
        setKeptIds([sent.kept.clientEventId])
        setMode({ kind: 'done', lines: [tb('homePage.flash.saved', { code: basketNameOf(one.basket.code) })] })
        return null
      }
      onChanged()
      onClose()
      return null
    })

  /** One basket's move: the Undo bar offers it back (a kept move by its client id: its group comes later). */
  const putUndoOne = (row: StepRow, from: StepRow | null, groupId: string | null, kept: string | null) => {
    if (!me || !one) return
    undoStore.put(me.worker.id, { kind: 'move', groupIds: groupId ? [groupId] : [], ...(kept ? { kept: [kept] } : {}), code: one.basket.code, count: 1, from: from?.dept ?? null, to: row.dept, toReady: row.key === READY_KEY, pic: { id: one.basket.id, label: one.basket.words.label, picture: one.picture, at: Date.now() } })
  }

  /** owr-s5-ov-c4-web (C42): an online-only move the office took — My record, the Undo bar, read again, close (a stay is said, as before). */
  const movedOnline = (answer: MoveAnswer, sent: Omit<PackAnyway, 'warnings'>): TaskProblem | null => {
    if (answer.moved === 0) return { kind: 'refused', code: 'STAY', message: stayWordsOf(answer.stayWords[0], tb), fix: null }
    queue.remember?.('production.baskets.move', sent.body, sent.clientEventId, movedNoteOf({ ok: true, value: answer }, sent.note))
    putUndoOne(sent.row, sent.from, answer.groupId, null)
    feedback('success')
    onChanged()
    onClose()
    return null
  }

  /** owr-s5-ov-c4-web (C42): "Ready to ship anyway" — the held move again with the reason (online only); the window closes first. */
  const sendAnyway = async (override: OverrideInput) => {
    const held = anyway
    if (!held || anywayBusy) return
    if (!online) {
      setAnyway(null)
      feedback('error')
      return setSaid(tb('dock.needsNetwork'))
    }
    setAnywayBusy(true)
    const answer = await moveBasketsOnline(api, held.body, held.clientEventId, override)
    setAnywayBusy(false)
    setAnyway(null)
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      feedback('error')
      return setSaid(said$(answer.problem))
    }
    const stays = movedOnline(answer.value, held)
    if (stays) {
      feedback('error')
      setSaid(said$(stays))
    }
  }

  const moveMany = (key: string, why: BackWhy | null) =>
    act(async () => {
      if (!many) return null
      const plan = planMany(chosen, key, { leader, why })
      if (plan.ask) {
        setMode({ kind: 'why', key })
        return null
      }
      if (plan.groups.length === 0) return { kind: 'refused', code: 'STAY', message: tb('steps.stay', { count: plan.stay }), fix: null }
      const groupIds: string[] = []
      // owb-fl-f1c: a group sent with no network is kept on the phone (its client id; the Undo reads its group after the sync).
      const kept: string[] = []
      let moved = 0
      let saved = 0
      let stay = plan.stay
      const to = key === READY_KEY ? null : deptById(key) ?? deptOf(chosen.flatMap((basket) => basket.steps).find((step) => step.department?.id === key)?.department ?? null, locale)
      // owr-s5-26 step 12 (look F6 (3); P/fsteps.js:104 fMoveOne: one line per basket): My record keeps each basket of a group — its code and
      // where it was — and where they go (only when every basket of the group moved: basket/api.ts movedNoteOf)
      const toDept = recordDeptOf(to, key === READY_KEY)
      for (const group of plan.groups) {
        const note = { baskets: sentBasketsOfGroup(chosen, group.bundleIds, locale), toDept }
        const sent = await moveBaskets(api, queue, online, { bundleIds: group.bundleIds, toOperationId: group.toOperationId, kind: group.kind, ...(group.reason ? { reason: group.reason } : {}) }, note)
        if (sent.kept) {
          kept.push(sent.kept.clientEventId)
          saved += group.bundleIds.length
          continue
        }
        if (!sent.answer.ok) {
          // owr-s5-ov-c4-web (C42): a basket the read took for packed meets the API's Pack it first (the whole group answers 409 since PR 1):
          // the group stays and is counted, as the API's own stay said before (Change all never passes it: one path, the one basket's window).
          if (packFirstWarningsOf(sent.answer.problem, tb)) {
            stay += group.bundleIds.length
            continue
          }
          if (groupIds.length === 0 && kept.length === 0) return sent.answer.problem
          continue
        }
        groupIds.push(sent.answer.value.groupId)
        moved += sent.answer.value.moved
        stay += sent.answer.value.stay
      }
      if (groupIds.length > 0 || kept.length > 0) undoStore.put(me.worker.id, { kind: 'move', groupIds, ...(kept.length > 0 ? { kept } : {}), code: null, count: moved + saved, from: null, to, toReady: key === READY_KEY })
      feedback('success')
      if (groupIds.length > 0) onChanged()
      const went = tb('steps.moved', { count: moved, dept: key === READY_KEY ? tb('state.READY') : to ? `${to.no} ${to.shortName}` : '' })
      if (stay > 0 || saved > 0) {
        const lines = [...(moved > 0 || saved === 0 ? [went] : []), ...(saved > 0 ? [tb('homePage.flash.saved', { code: tb('undo.baskets', { count: saved }) })] : []), ...(stay > 0 ? [tb('steps.stay', { count: stay })] : [])]
        // Some of them stay where they are: that is read, so the window stays then.
        if (stay === 0 && moved === 0) setKeptIds(kept)
        setMode({ kind: 'done', lines })
        return null
      }
      onClose()
      return null
    })

  const routeTarget = (): RouteTarget | null => {
    if (one) return draft.scope === 'order' && one.basket.salesOrderId ? { salesOrderId: one.basket.salesOrderId } : { bundleIds: [one.basket.id] }
    if (target.kind === 'order' && draft.scope === 'order' && target.salesOrderId) return { salesOrderId: target.salesOrderId }
    return chosen.length > 0 ? { bundleIds: chosen.map((basket) => basket.bundleId) } : null
  }

  const onEdit = (action: RouteEditorAction) => {
    switch (action.type) {
      case 'turn':
        return setDraft(turnStep(draft, routeView, action.operationId))
      case 'addOpen':
        return setAddOpen((now) => !now)
      case 'add':
        setAddOpen(false)
        return setDraft({ ...draft, adds: [...draft.adds, action.departmentId] })
      case 'takeOut':
        return setDraft({ ...draft, adds: draft.adds.filter((_, index) => index !== action.index) })
      case 'why':
        return setDraft({ ...draft, why: action.why })
      case 'scope':
        // Other baskets have other steps to come: the turns start again.
        return setDraft({ ...draft, scope: action.scope, turned: [] })
      case 'back':
        return setMode({ kind: 'steps' })
      case 'normal':
        return void act(async () => {
          const to = routeTarget()
          if (!to) return null
          const answer = await normalRoute(api, to)
          if (!answer.ok) return answer.problem
          feedback('success')
          onChanged()
          setMode({ kind: 'done', lines: [tb('route.normalDone')] })
          return null
        })
      case 'save':
        return void act(async () => {
          const to = routeTarget()
          if (!to || !routeView.canSave || !draft.why) return null
          const answer = await changeRoute(api, to, editsOf(base, draft), draft.why)
          if (!answer.ok) return answer.problem
          feedback('success')
          // owr-s5-f2 (FLOOR finish audit row 4; P fsteps.js:101 "Route changed · ‹steps› → ‹steps›"): a change of THIS basket is kept in
          // My record, on this device only (the route goes to the server at once, never through the queue).
          if (one && draft.scope === 'one')
            addSent(sentEntryOf(FLOOR_ROUTE_KIND, {}, newIdempotencyKey(), me.worker.id, new Date(), { code: one.basket.code, routeFrom: routeStepsOf(routeViewOf(base, EMPTY_DRAFT, locale), [], deptById), routeTo: routeStepsOf(routeView, draft.adds, deptById) }))
          onChanged()
          const lines = savedLinesOf(answer.value).map((line) => (line === 'saved' ? tb('route.saved') : line === 'stay' ? tb('steps.stay', { count: answer.value.stay }) : tb('route.noQuality')))
          if (lines.length > 1) setMode({ kind: 'done', lines })
          else onClose()
          return null
        })
    }
  }

  const onAction = (action: StepsWindowAction) => {
    switch (action.type) {
      case 'close':
        return onClose()
      case 'retry':
        return void load()
      case 'row':
        return void (one ? moveOne(action.key, null) : moveMany(action.key, null))
      case 'why':
        return mode.kind === 'why' ? void (one ? moveOne(mode.key, action.why) : moveMany(mode.key, action.why)) : undefined
      case 'whyBack':
        return setMode({ kind: 'steps' })
      case 'choice':
        return setChoice(action.choice)
      case 'tick':
        return setChoice((now) => {
          const ids = now.mode === 'chosen' ? now.ids : []
          return { mode: 'chosen', ids: ids.includes(action.bundleId) ? ids.filter((id) => id !== action.bundleId) : [...ids, action.bundleId] }
        })
      case 'route':
        setDraft({ ...EMPTY_DRAFT, scope: one ? 'one' : 'chosen' })
        return setMode({ kind: 'route' })
      case 'edit':
        return onEdit(action.action)
    }
  }

  const whyRow = mode.kind === 'why' ? (one ? rows.find((row) => row.key === mode.key) : manyRows.find((row) => row.key === mode.key)) : null
  const atDepartments = many
    ? [...new Map(many.map((basket) => [hereDepartmentOf(basket), basket] as const)).keys()]
        .filter((id): id is string => id !== null)
        .map((id) => ({ id, dept: deptById(id) ?? deptOf(many.flatMap((basket) => basket.steps).find((step) => step.department?.id === id)?.department ?? null, locale), count: many.filter((basket) => hereDepartmentOf(basket) === id).length }))
    : []
  // owr-s5-16 (look W-94; P/fsteps.js fstepsModal "Steps · SEED-SO-0100"): many baskets of an order: the order's number (the customer's code
  // only when the read named none).
  const orderWord = target.kind === 'order' ? target.number || target.label : ''
  // owr-s5-19 step 2 (look rows W-14 (t), W-98 (t); P/fsteps.js fstepsModal "Steps · B-0405"): one basket's window says the basket's NAME
  // (model basketNameOf), never its card code — the title and the route editor's title alike.
  const title = one ? tb('steps.title', { code: basketNameOf(one.basket.code) }) : target.kind === 'order' ? tb('steps.title', { code: orderWord }) : target.kind === 'code' ? tb('steps.title', { code: basketNameOf(target.code) }) : tb('steps.titleNone')

  return (
    <>
      <StepsWindowView
        model={{
          open: open && anyway === null,
          title: mode.kind === 'route' ? tb('route.titleOf', { code: one ? basketNameOf(one.basket.code) : orderWord }) : title,
          head,
          state: loaded.state === 'loading' ? 'loading' : loaded.state === 'failed' ? 'failed' : 'ready',
          mode: mode.kind,
          // owr-s5-n1 (look17b L17b-N1): "Not on its route" from the basket's OWN place on its route, never the reader's department
          one: one ? { rows, offRoute: offRouteOf(one.route.steps, one.place.operationId) } : null,
          many: many
            ? {
                rows: manyRows,
                baskets: many.map((basket) => {
                  const here = hereDepartmentOf(basket)
                  // owr-s5-19 step 6 (W-94 (1); P fwrow): the Choose row's picture (or the picture part's shirt mark), what it is and its pieces.
                  const picture = basket.picture ?? null
                  return {
                    bundleId: basket.bundleId,
                    code: basket.code,
                    here: here ? (deptById(here) ?? deptOf(basket.steps.find((step) => step.department?.id === here)?.department ?? null, locale)) : null,
                    chosen: choice.mode === 'chosen' && choice.ids.includes(basket.bundleId),
                    label: basket.label ?? null,
                    pieces: basket.pieces ?? null,
                    picture: rowPictureOf({ id: basket.bundleId, code: basket.code, label: basket.label ?? null }, picture),
                    held: heldOf(picture, Date.now()),
                  }
                }),
                choice,
                at: atDepartments,
                chosen: chosen.length,
              }
            : null,
          leader,
          canRoute: leader && routeView.ahead.length + (routeView.last ? 1 : 0) > 0,
          whyTo: whyRow ? { dept: whyRow.dept, ready: whyRow.key === READY_KEY, name: whyRow.name } : null,
          route:
            mode.kind === 'route'
              ? {
                  view: routeView,
                  draft,
                  scopes: one ? (orderScopes(one.basket.salesOrderId, given ?? counted) ? ['one', 'order'] : []) : target.kind === 'order' && target.salesOrderId ? ['chosen', 'order'] : [],
                  orderCount: one ? (given ?? counted ?? null) : target.kind === 'order' ? target.codes.length : null,
                  chosen: chosen.length,
                  addOpen,
                  departments: addableOf(departments, one ? [one.route.addable] : chosen.map((basket) => basket.addable)),
                  added: draft.adds.map((id) => deptById(id)),
                  own: one ? one.route.own : chosen.some((basket) => basket.own),
                  busy,
                }
              : null,
          said,
          done: mode.kind === 'done' ? mode.lines : [],
          busy,
          english,
        }}
        onAction={onAction}
      />
      {/* owr-s5-ov-c4-web (C42): "Ready to ship anyway" in the Steps window's place while it asks why (Cancel: back to the steps). */}
      <FloorDoItAnyway
        open={open && anyway !== null}
        onClose={() => setAnyway(null)}
        warnings={anyway?.warnings ?? []}
        act={{ words: tb(anyway?.body.toOperationId === null ? 'anyway.act.readyToShip' : 'anyway.act.move'), icon: <Package />, busy: anywayBusy, run: (override) => void sendAnyway(override) }}
      />
    </>
  )
}
