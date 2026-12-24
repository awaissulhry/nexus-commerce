'use client'

/**
 * Outbound › FBA shipments › FNSKU labels (`/fulfillment/outbound/fba/labels`, plan U9; board O26FnskuLabels):
 * Amazon barcode labels for the units sent to FBA.
 *
 *   header   A4 sheets (⌘⇧D) · ZPL · Download PDF · N labels (⌘D); ⌘P opens the labels to print; a notice says what came out
 *   above    `?plan=` / `?shipmentId=`: where the list came from, "Back to the plan", Detach; a failed read with Try again
 *   SKUs     the search filters the list and offers catalogue variants to add; per SKU − quantity +; the ONE key hint
 *   Preview  the selected SKU's label as it prints (the template card's settings, white paper in both themes)
 *   Template a saved template, the size, the marketplace, three switches, Save as template
 *
 * Reads: the plan (GET /api/fba/inbound/plans/:id), the inbound shipment (GET /api/fulfillment/inbound/:id), the
 * catalogue (GET /api/products/variant-search), the templates (GET /api/fulfillment/fnsku/templates) and the FNSKU
 * look-up (POST /api/fulfillment/fnsku/lookup: a read of Amazon's FNSKUs that also keeps them on the product; safe to
 * repeat, so it carries no key). The outputs (POST …/fnsku/pdf, …/fnsku/zpl) make a file and change nothing: no key.
 * Writes: a new template (POST, through sendCommand: a second press after a lost answer never makes a twin) and a
 * template saved over (PUT, the same values twice is the same template). A list not read from a plan or shipment is
 * kept in this browser.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Download, FileText, MoreHorizontal, Package, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useSearchParams } from 'next/navigation'

import { Code128, snapModulePx } from '@/design-system/components/LabelPreview'
import { Banner, Card, Disclosure, EmptyState, Field, Menu, Thumbnail, useActionConfirm } from '@/design-system/components'
import { GridDensityProvider, GridKeyHint } from '@/design-system/grid'
import { Button, Checkbox, Input, SegmentedControl, Select, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand, useCommandKey } from '@/lib/command-key'
import Link from '@/lib/workspaces/Link'
import { usePageRouter } from '../../../_area/pageRouter'

import { FBA_ROUTES, readOnePlanAnswer } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { usePageKeys } from '@/lib/page-keys'
import { outboundHref } from '../../_lib/outboundRoutes'
import { OutboundFrame } from '../../_shell/OutboundShell'
import {
  KEY_HINTS, LIST_KEY, MANAGE_COPY, SKU_TOOLS_COPY, addPasted, outputDoubts, pastedSkus, pastedWords, refetchable, removeLines, reorderLines, scanned, setFnsku, SECTION_COPY, copyName, deleteQuestion, manageHeld, type ManageVerb, barsReadout, fillSheets, MARKETS, MARKET_KEY, PAGE_COPY, PREVIEW_MAX_PX, SEARCH_MIN, addVariant, answerFor, claim, defaultTemplate,
  failLookup, filterLines, keepSelection, linesFromPlan, linesFromShipment, markLoading, marketOf, mergeLookup, needsLookup, newHits,
  outputDone, outputFailed, outputFileName, outputHold, outputKey, outputPlan, outputRequest, printableLabels, saveStep, parseLabelsParams, planSource, previewWords, readCatalogue,
  readStoredList, readTemplates, refusal, removeLine, saveName, setQty, shipmentSource, skusTag, stepSelection, stillOwn,
  storedList, templateConfig, templateFailed, templateSaved, totalLabels,
  type BarsReadout, type CatalogueAnswer, type LabelLine, type LookupHit, type Notice, type OutputKind, type PreviewWords, type SavedTemplate,
  type SourceWords, type TemplateLook, type TemplatesRead, type VariantHit,
} from './fnskuLabelsModel'
import { PasteSkus, ScanSku, SkuList } from './SkuList'
import { buildLabelsSvg } from './svgExport'
import { TemplateSections, sizeChange, type LookUpdate } from './TemplateSections'
import s from './fnskuLabels.module.css'

const SEARCH_DEBOUNCE_MS = 200
const JSON_HEADERS = { 'Content-Type': 'application/json' }
const TEMPLATES = '/api/fulfillment/fnsku/templates'

const api = (path: string, init?: RequestInit) => fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', ...init })
const errorOf = (body: unknown, status: number): string =>
  body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string' ? (body as { error: string }).error : `Nexus answered ${status}.`

function storage(): Storage | null {
  try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null }
}

type Source =
  | { kind: 'none' }
  | { kind: 'loading' }
  | { kind: 'ready'; words: SourceWords; market: string | null }
  | { kind: 'failed'; what: 'plan' | 'shipment'; error: string }

export default function FnskuLabelsClient() {
  const search = useSearchParams()
  const params = useMemo(() => parseLabelsParams(search?.toString() ?? ''), [search])
  const { status: authStatus, has } = useAuth()
  const allowed = authStatus !== 'authed' || has('fnsku.generate')

  const [lines, setLines] = useState<LabelLine[]>([])
  const [sel, setSel] = useState<string | null>(null)
  const [source, setSource] = useState<Source>({ kind: 'none' })
  const [look, setLook] = useState<TemplateLook | null>(null)
  const [templates, setTemplates] = useState<SavedTemplate[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [tplName, setTplName] = useState('')
  const [stored, setStored] = useState<string | null>(null)
  const [chosenMarket, setChosenMarket] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState<OutputKind | 'save' | null>(null)
  const busyRef = useRef(false)
  const saveKey = useCommandKey()
  const router = usePageRouter()
  const linesRef = useRef(lines)
  linesRef.current = lines
  const attached = !!(params.plan || params.shipmentId)
  const market = chosenMarket ?? marketOf(source.kind === 'ready' ? source.market : null, stored)
  const active = templates.find((t) => t.id === activeId) ?? null

  // ── The FNSKU look-up: numbered, never aborted; an answer settles only the SKUs still its own ──
  const lookupSeq = useRef(0)
  const lookupOwner = useRef<Record<string, number>>({})
  const lookup = useCallback(async (asked: string[], mp: string) => {
    if (asked.length === 0) return
    const id = ++lookupSeq.current
    lookupOwner.current = claim(lookupOwner.current, asked, id)
    setLines((prev) => markLoading(prev, asked))
    let status: number | null = null
    let hits: LookupHit[] | null = null
    try {
      const res = await api('/api/fulfillment/fnsku/lookup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ skus: asked, marketplace: mp }),
      })
      status = res.status
      const body = await res.json().catch(() => null)
      if (res.ok && Array.isArray(body?.results)) hits = body.results
    } catch { /* no answer: status stays null */ }
    const mine = stillOwn(lookupOwner.current, asked, id)
    if (mine.length === 0) return
    setLines((prev) => (hits ? mergeLookup(prev, mine, hits) : failLookup(prev, mine, status)))
  }, [])

  // ── The list: from the plan, the shipment, or this browser (the newest read wins) ──
  const sourceSeq = useRef(0)
  const dirty = useRef(false)
  const readSource = useCallback(async () => {
    const id = ++sourceSeq.current
    dirty.current = false
    const mp = storage()?.getItem(MARKET_KEY) ?? null
    setStored(mp)
    if (!params.plan && !params.shipmentId) {
      const kept = readStoredList(storage()?.getItem(LIST_KEY) ?? null)
      setLines(kept)
      setSel(kept[0]?.sku ?? null)
      setSource({ kind: 'none' })
      void lookup(needsLookup(kept), marketOf(null, mp))
      return
    }
    setSource({ kind: 'loading' })
    const what = params.plan ? 'plan' : 'shipment'
    try {
      let res: Response
      try { res = await api(params.plan ? FBA_ROUTES.plan(params.plan) : `/api/fulfillment/inbound/${encodeURIComponent(params.shipmentId!)}`) } catch { throw new Error('No answer from the server.') }
      const body = await res.json().catch(() => null)
      if (id !== sourceSeq.current) return
      let next: LabelLine[]
      let words: SourceWords
      let planMarket: string | null = null
      if (params.plan) {
        const plan = readOnePlanAnswer(res.status, body)
        if (!plan) throw new Error(PAGE_COPY.planGone)
        next = linesFromPlan(plan)
        words = planSource(plan, next)
        planMarket = plan.market
      } else {
        if (!res.ok) throw new Error(errorOf(body, res.status))
        next = linesFromShipment(body)
        words = shipmentSource(body, params.shipmentId!, next)
      }
      setLines(next)
      setSel(next[0]?.sku ?? null)
      setSource({ kind: 'ready', words, market: planMarket })
      void lookup(needsLookup(next), marketOf(planMarket, mp))
    } catch (e) {
      if (id !== sourceSeq.current) return
      setSource({ kind: 'failed', what, error: e instanceof Error ? e.message : String(e) })
    }
  }, [params.plan, params.shipmentId, lookup])
  useEffect(() => { if (allowed) void readSource() }, [allowed, readSource])

  /** A person's change to the list: the list kept in this browser is written after it (never right after a restore). */
  const change = useCallback((next: LabelLine[]) => {
    dirty.current = true
    setLines(next)
  }, [])
  useEffect(() => {
    if (attached || source.kind !== 'none' || !dirty.current) return
    try { storage()?.setItem(LIST_KEY, storedList(lines)) } catch { /* full or blocked: the list lives until the tab closes */ }
  }, [attached, source.kind, lines])

  // The saved templates; the business's default one is what the label prints with until another is picked. Save waits
  // for a good read (it decides between saving over a template and making one, never a twin).
  const [tplRead, setTplRead] = useState<TemplatesRead>('reading')
  const unsure = useRef(false)
  const readTemplateList = useCallback(async (first: boolean): Promise<SavedTemplate[] | null> => {
    setTplRead('reading')
    try {
      const r = await api(TEMPLATES)
      const body = r.ok ? await r.json().catch(() => null) : null
      if (!body) throw new Error('unread')
      const list = readTemplates(body)
      setTemplates(list)
      setTplRead('read')
      unsure.current = false
      if (first) {
        const t = defaultTemplate(body)
        if (t) { setActiveId(t.id); setLook(t.config) }
      }
      return list
    } catch {
      setTplRead('failed')
      return null
    }
  }, [])
  useEffect(() => { if (allowed) void readTemplateList(true) }, [allowed, readTemplateList])

  // ── The Template card ──
  const changeMarket = useCallback((mp: string) => {
    setChosenMarket(mp)
    try { storage()?.setItem(MARKET_KEY, mp) } catch { /* blocked: this tab only */ }
    void lookup(needsLookup(linesRef.current), mp)
  }, [lookup])
  const pickTemplate = useCallback((id: string | null) => {
    const t = templates.find((x) => x.id === id) ?? null
    setActiveId(t?.id ?? null)
    setLook(t?.config ?? null)
    setTplName('')
    // A template's market applies to a list of its own; a plan's labels stay on the plan's market.
    const mp = t?.config.marketplace?.toUpperCase()
    if (mp && !params.plan && mp !== market) changeMarket(mp)
  }, [templates, params.plan, market, changeMarket])

  const saveTemplate = useCallback(async () => {
    if (busyRef.current) return
    const name = saveName(tplName, active, look)
    const config = templateConfig(look, market)
    busyRef.current = true
    setBusy('save')
    setNotice(null)
    let unknown = false
    try {
      let step = saveStep(tplRead, unsure.current, templates, name)
      if (step.kind === 'wait') return
      if (step.kind === 'read') {
        const list = await readTemplateList(false)
        if (!list) throw new Error('The saved templates could not be read, so Nexus cannot tell a new name from one it has.')
        step = saveStep('read', false, list, name)
      }
      if (step.kind === 'put') {
        const over = step.target
        let sent: Awaited<ReturnType<typeof sendCommand>>
        try {
          sent = await sendCommand(commandKeyFor(`fnsku-template-save:${over.id}`), `${getBackendUrl()}${TEMPLATES}/${encodeURIComponent(over.id)}`, { method: 'PUT', cache: 'no-store', headers: JSON_HEADERS, body: JSON.stringify({ config }) })
        } catch { unknown = true; throw new Error(refusal(null, '')) }
        if (sent.conflict) { unknown = sent.conflict === 'running'; throw new Error(commandConflictMessage(sent.conflict, 'template save')) }
        if (!sent.response.ok) throw new Error(refusal(sent.response.status, sent.body ? JSON.stringify(sent.body) : ''))
        const saved = readTemplates({ items: [sent.body] })[0] ?? { ...over, config }
        setTemplates((prev) => prev.map((t) => (t.id === over.id ? saved : t)))
        setActiveId(over.id)
        setLook(saved.config)
        setNotice(templateSaved(over.name, true))
      } else if (step.kind === 'post') {
        let sent: Awaited<ReturnType<typeof sendCommand>>
        try {
          sent = await sendCommand(saveKey, `${getBackendUrl()}${TEMPLATES}`, { method: 'POST', cache: 'no-store', headers: JSON_HEADERS, body: JSON.stringify({ name, config }) })
        } catch { unknown = true; throw new Error(refusal(null, '')) }
        if (sent.conflict) { unknown = sent.conflict === 'running'; throw new Error(commandConflictMessage(sent.conflict, 'template save')) }
        if (!sent.response.ok) throw new Error(refusal(sent.response.status, sent.body ? JSON.stringify(sent.body) : ''))
        const saved = readTemplates({ items: [sent.body] })[0]
        if (saved) {
          setTemplates((prev) => [...prev, saved])
          setActiveId(saved.id)
          setLook(saved.config)
        }
        setNotice(templateSaved(name, false))
      }
      setTplName('')
    } catch (e) {
      setNotice(templateFailed(e instanceof Error ? e.message : String(e), unknown))
      if (unknown) { unsure.current = true; void readTemplateList(false) }
    } finally {
      busyRef.current = false
      setBusy(null)
    }
  }, [tplName, active, look, templates, market, saveKey, tplRead, readTemplateList])

  // ── Manage templates (plan PR 6): Save as new, Duplicate, Set as default, Rename, Delete. Each press is one keyed
  // command (a resend after a lost answer replays it); a failure shows in the Manage section, nothing half-done. ──
  const deleteConfirm = useActionConfirm({ cancel: MANAGE_COPY.keep })
  const [manageFailed, setManageFailed] = useState<{ title: string; reason: string } | null>(null)
  const manage = useCallback(async (verb: ManageVerb) => {
    if (busyRef.current) return
    if (manageHeld(verb, active, tplName, templates, undefined)) return
    const target = active
    if (verb === 'delete' && target && !(await deleteConfirm.ask(deleteQuestion(target)))) return
    busyRef.current = true
    setBusy('save')
    setNotice(null)
    setManageFailed(null)
    let unknown = false
    try {
      const send = async (key: string, path: string, method: string, body?: unknown) => {
        let sent: Awaited<ReturnType<typeof sendCommand>>
        try {
          sent = await sendCommand(commandKeyFor(key), `${getBackendUrl()}${path}`, { method, cache: 'no-store', ...(body === undefined ? {} : { headers: JSON_HEADERS, body: JSON.stringify(body) }) })
        } catch { unknown = true; throw new Error(refusal(null, '')) }
        if (sent.conflict) { unknown = sent.conflict === 'running'; throw new Error(commandConflictMessage(sent.conflict, 'template change')) }
        if (!sent.response.ok) throw new Error(refusal(sent.response.status, sent.body ? JSON.stringify(sent.body) : ''))
        return sent.body
      }
      const one = (path: string) => `${TEMPLATES}/${encodeURIComponent(path)}`
      if (verb === 'new' || verb === 'copy') {
        const name = verb === 'new' ? (tplName.trim() || copyName(templates, saveName('', target, look))) : copyName(templates, target!.name)
        const config = verb === 'new' ? templateConfig(look, market) : target!.config
        const saved = readTemplates({ items: [await send(`fnsku-template-${verb}:${target?.id ?? ''}`, TEMPLATES, 'POST', { name, config })] })[0]
        if (saved) { setTemplates((prev) => [...prev, saved]); setActiveId(saved.id); setLook(saved.config) }
        setNotice(MANAGE_COPY.done[verb](name))
      } else if (verb === 'default') {
        await send(`fnsku-template-default:${target!.id}`, one(target!.id), 'PUT', { isDefault: true })
        setTemplates((prev) => prev.map((t) => ({ ...t, isDefault: t.id === target!.id })))
        setNotice(MANAGE_COPY.done.default(target!.name))
      } else if (verb === 'rename') {
        const name = tplName.trim()
        await send(`fnsku-template-rename:${target!.id}`, one(target!.id), 'PUT', { name })
        setTemplates((prev) => prev.map((t) => (t.id === target!.id ? { ...t, name } : t)))
        setNotice(MANAGE_COPY.done.rename(name))
      } else {
        await send(`fnsku-template-delete:${target!.id}`, one(target!.id), 'DELETE')
        setTemplates((prev) => prev.filter((t) => t.id !== target!.id))
        setActiveId(null)
        setNotice(MANAGE_COPY.done.delete(target!.name))
      }
      setTplName('')
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e)
      setManageFailed({ title: MANAGE_COPY.failed[verb], reason: unknown ? `${reason} Look in Saved template before you try again: the list is read again now.` : `${reason} Nothing was changed.` })
      if (unknown) { unsure.current = true; void readTemplateList(false) }
    } finally {
      busyRef.current = false
      setBusy(null)
    }
  }, [active, tplName, templates, look, market, deleteConfirm, readTemplateList])

  // ── The outputs: a file made by the server, downloaded or opened in a new tab; the notice says which ──
  const lookRef = useRef(look)
  lookRef.current = look
  const fileTag = params.plan ? `plan-${params.plan}` : params.shipmentId ? `shipment-${params.shipmentId}` : null
  const doubtConfirm = useActionConfirm()
  const output = useCallback(async (kind: OutputKind) => {
    if (busyRef.current) return
    const chosen = lookRef.current
    const plan = outputPlan(linesRef.current, chosen)
    if (!plan.ok) { setNotice(outputFailed(kind, plan.reason)); return }
    // A malformed FNSKU or a missing title asks first (plan §2); the answer comes before any tab opens.
    const doubts = outputDoubts(linesRef.current, chosen)
    if (doubts.length > 0) {
      if (!(await doubtConfirm.ask({ level: 'confirm', title: 'Print these labels anyway?', confirmLabel: 'Print anyway', consequences: doubts }))) return
    }
    // A4 sheets, Print and the preview open in a new tab: it is opened now, inside the press (or right after the
    // question, still the person's own click), so no pop-up blocker stops it.
    const tab = kind === 'a4' || kind === 'print' || kind === 'preview' ? window.open('', '_blank') : null
    if (tab) tab.opener = null
    busyRef.current = true
    setBusy(kind)
    setNotice(null)
    const req = outputRequest(kind, plan.items, chosen)
    try {
      let res: Response
      try { res = await api(req.path, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(req.body) }) } catch { throw new Error(refusal(null, '')) }
      if (!res.ok) throw new Error(refusal(res.status, await res.text().catch(() => '')))
      const url = URL.createObjectURL(await res.blob())
      const opened = !!tab && !tab.closed
      if (opened) {
        tab!.location.href = url
        setTimeout(() => URL.revokeObjectURL(url), 60_000)
      } else {
        const a = document.createElement('a')
        a.href = url
        a.download = outputFileName(kind, fileTag, new Date().toISOString().slice(0, 10), chosen?.dpi === 300 ? 300 : 203)
        a.click()
        setTimeout(() => URL.revokeObjectURL(url), 1_000)
      }
      setNotice(outputDone(kind, plan.total, chosen, plan.notes, opened))
    } catch (e) {
      tab?.close()
      setNotice(outputFailed(kind, e instanceof Error ? e.message : String(e)))
    } finally {
      busyRef.current = false
      setBusy(null)
    }
  }, [fileTag, doubtConfirm])

  /** Detach: the list stays, kept in this browser as a list of its own; the address forgets the plan or shipment. */
  const [keepable, setKeepable] = useState(true)
  useEffect(() => {
    try { const st = storage(); if (!st) throw new Error('none'); st.setItem(`${LIST_KEY}-probe`, '1'); st.removeItem(`${LIST_KEY}-probe`) } catch { setKeepable(false) }
  }, [])
  const detach = useCallback(() => {
    try {
      const st = storage()
      if (!st) throw new Error('none')
      st.setItem(LIST_KEY, storedList(linesRef.current))
      st.setItem(MARKET_KEY, market)
    } catch {
      // Not kept: the plan stays in the address, so its list is not lost.
      setKeepable(false)
      return
    }
    router.replace(outboundHref('fnskuLabels'), { scroll: false })
  }, [market, router])

  // ── Search: filters the list, and offers catalogue variants to add (an answer shows only for its own query) ──
  const [q, setQ] = useState('')
  const [answer, setAnswer] = useState<CatalogueAnswer | null>(null)
  useEffect(() => {
    const needle = q.trim()
    if (needle.length < SEARCH_MIN) return
    let live = true
    const t = setTimeout(() => {
      api(`/api/products/variant-search?search=${encodeURIComponent(needle)}&limit=12`)
        .then(async (r) => readCatalogue(needle, r.status, await r.json().catch(() => null)))
        .catch(() => readCatalogue(needle, null, null))
        .then((a) => { if (live) setAnswer(a) })
    }, SEARCH_DEBOUNCE_MS)
    return () => { live = false; clearTimeout(t) }
  }, [q])

  const shown = useMemo(() => filterLines(lines, q), [lines, q])
  const answered = answerFor(answer, q)
  const searching = q.trim().length >= SEARCH_MIN && !answered
  const offers = useMemo(() => (answered && 'hits' in answered ? newHits(answered.hits, lines) : null), [answered, lines])
  const total = totalLabels(lines)
  const selected = lines.find((l) => l.sku === sel) ?? null
  const preview = selected ? previewWords(selected, look, market) : null
  const printing = printableLabels(lines)
  // One thing at a time: while a file is made Save waits, and while a save runs the outputs wait, each saying why. With
  // nothing that could print (no SKU, every quantity 0, no FNSKU yet) the outputs are held with that reason too.
  const outputsHeld = busy === 'save' ? PAGE_COPY.saving : busy ? PAGE_COPY.making : outputHold(lines, look)
  const saveHeld = busy === 'save' ? PAGE_COPY.saving : busy ? PAGE_COPY.making : tplRead === 'reading' ? PAGE_COPY.readingTemplates : undefined

  const add = useCallback((v: VariantHit) => {
    const next = addVariant(linesRef.current, v)
    change(next)
    setSel(v.sku)
    setQ('')
    void lookup(needsLookup(next.filter((l) => l.sku === v.sku)), market)
  }, [change, lookup, market])
  const remove = useCallback((sku: string) => {
    const next = removeLine(linesRef.current, sku)
    change(next)
    setSel((prev) => keepSelection(next, prev === sku ? null : prev))
  }, [change])
  const quantity = useCallback((sku: string, n: number) => {
    const next = setQty(linesRef.current, sku, n)
    change(next)
    setSel((prev) => keepSelection(next, prev))
  }, [change])

  // ── The SKU tools (plan PR 7): Add by Search / Paste / Scan; checks for the bulk tools; print order; typed FNSKUs ──
  const [addMode, setAddMode] = useState<'search' | 'paste' | 'scan'>('search')
  const [pasteSaid, setPasteSaid] = useState<string | null>(null)
  const [scanSaid, setScanSaid] = useState<string | null>(null)
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  const listConfirm = useActionConfirm()
  const paste = useCallback((text: string) => {
    const { next, added, skipped } = addPasted(linesRef.current, pastedSkus(text))
    change(next)
    setPasteSaid(pastedWords(added.length, skipped))
    if (added[0]) setSel(added[0])
    void lookup(added, market)
  }, [change, lookup, market])
  const scan = useCallback((code: string) => {
    const got = scanned(linesRef.current, code)
    if (!got) return
    change(got.next)
    setSel(got.sku)
    setScanSaid(got.words)
    if (got.read) void lookup([got.read], market)
  }, [change, lookup, market])
  const check = useCallback((sku: string, on: boolean) => {
    setChecked((prev) => { const n = new Set(prev); if (on) n.add(sku); else n.delete(sku); return n })
  }, [])
  const order = useCallback((skus: string[]) => change(reorderLines(linesRef.current, skus)), [change])
  const typeFnsku = useCallback((sku: string, value: string) => {
    const next = setFnsku(linesRef.current, sku, value)
    change(next)
    if (!value.trim()) void lookup([sku], market)
  }, [change, lookup, market])
  const deleteChecked = useCallback(async () => {
    const gone = new Set([...checked].filter((k) => linesRef.current.some((l) => l.sku === k)))
    if (gone.size === 0) return
    if (!(await listConfirm.ask({ level: 'confirm', title: `Delete ${gone.size === 1 ? '1 SKU' : `${gone.size} SKUs`} from the list?`, confirmLabel: 'Delete from the list', consequences: ['Only this list changes: nothing at Amazon, no plan and no shipment.'] }))) return
    const next = removeLines(linesRef.current, gone)
    change(next)
    setChecked(new Set())
    setSel((prev) => keepSelection(next, prev && gone.has(prev) ? null : prev))
  }, [checked, change, listConfirm])
  const clearAll = useCallback(async () => {
    if (linesRef.current.length === 0) return
    if (!(await listConfirm.ask({ level: 'confirm', title: 'Clear the whole list?', confirmLabel: 'Clear all', consequences: [`${linesRef.current.length === 1 ? 'The SKU' : `All ${linesRef.current.length} SKUs`} leave this list. Nothing at Amazon, no plan and no shipment changes.`] }))) return
    change([])
    setChecked(new Set())
    setSel(null)
  }, [change, listConfirm])
  const refetch = useCallback(() => { void lookup(refetchable(linesRef.current), market) }, [lookup, market])
  const downloadSvg = useCallback(() => {
    const chosen = lookRef.current
    const ready = linesRef.current.filter((l) => l.quantity > 0 && l.fnsku && !l.loading)
    if (ready.length === 0) { setNotice(outputFailed('pdf', outputHold(linesRef.current, chosen) ?? 'No labels to print.')); return }
    const svg = buildLabelsSvg(ready.map((l) => previewWords(l, chosen, market)))
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = outputFileName('pdf', fileTag, new Date().toISOString().slice(0, 10)).replace(/-label\.pdf$/, '.svg')
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1_000)
    setNotice({ tone: 'success', title: `SVG file: ${ready.length === 1 ? '1 label' : `${ready.length} labels`}`, description: 'One label per SKU, in millimetres, for a designer or a print shop. Print from the PDF: an SVG app may set the text in another font.' })
  }, [market, fileTag])
  const allChecked = lines.length > 0 && lines.every((l) => checked.has(l.sku))
  const someChecked = lines.some((l) => checked.has(l.sku))

  // ── Keys (the ONE info icon in the SKUs card lists them) ──
  usePageKeys(allowed ? KEY_HINTS : null)
  const footRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const keys = useRef({ shown, sel, remove, output })
  keys.current = { shown, sel, remove, output }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey) return
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      const k = keys.current
      // ⌘D the PDF, ⌘⇧D the A4 sheets, ⌘P the labels to print (Ctrl on Windows and Linux), also from a field. The
      // area's own ⌘P (go to Products, on window) never sees a press this page took.
      if (event.metaKey || event.ctrlKey) {
        const kind = outputKey(event, /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent))
        if (kind) {
          event.preventDefault(); event.stopPropagation()
          if (event.repeat) return
          // From a field (the FNSKU being typed): blur commits it first, and the output runs once that has rendered, so
          // the file never carries the barcode the field held before.
          const field = typingIn(event.target) ? (document.activeElement as HTMLElement | null) : null
          if (field) { field.blur(); setTimeout(() => void keys.current.output(kind), 0) } else void k.output(kind)
        }
        return
      }
      if (typingIn(event.target)) return
      if (event.key === '/') { event.preventDefault(); setAddMode('search'); setTimeout(() => searchRef.current?.focus(), 0) }
      else if (event.key === 'j' || event.key === 'k' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        // ↑ ↓ walk the list like j / k, except on a control that uses them (a grip, a stepper, a radio group).
        if (event.key.startsWith('Arrow') && (event.target as HTMLElement | null)?.closest?.('button, [role="radiogroup"], [role="menu"], select')) return
        event.preventDefault(); setSel(stepSelection(k.shown, k.sel, event.key === 'j' || event.key === 'ArrowDown' ? 1 : -1))
      }
      else if (event.key === '?') { event.preventDefault(); footRef.current?.querySelector<HTMLElement>('button, [tabindex]')?.focus() }
      else if (event.key === 'Delete' && k.sel) { event.preventDefault(); k.remove(k.sel) }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const actions = (
    <>
      {printing < total && <span className={s.muted}>{PAGE_COPY.notPrinting(total - printing)}</span>}
      <Button size="sm" className={s.touch} heldReason={outputsHeld} onClick={() => void output('a4')}><FileText size={13} aria-hidden /> {PAGE_COPY.a4}</Button>
      <Button size="sm" className={s.touch} heldReason={outputsHeld} onClick={() => void output('zpl')}><Download size={13} aria-hidden /> {PAGE_COPY.zpl}</Button>
      <Button size="sm" variant="primary" className={s.touch} heldReason={outputsHeld} onClick={() => void output('pdf')}><Download size={13} aria-hidden /> {PAGE_COPY.pdf(printing)}</Button>
      <Menu
        label={<><MoreHorizontal size={13} aria-hidden /> {SKU_TOOLS_COPY.more}</>}
        align="right"
        triggerProps={{ 'aria-label': SKU_TOOLS_COPY.moreLabel }}
        items={[
          { id: 'print', label: SKU_TOOLS_COPY.print, disabled: !!outputsHeld, description: outputsHeld ?? SKU_TOOLS_COPY.printHint, onSelect: () => void output('print') },
          { id: 'svg', label: SKU_TOOLS_COPY.svg, disabled: !!outputsHeld, description: outputsHeld, onSelect: downloadSvg },
          { id: 'preview', label: SKU_TOOLS_COPY.preview, disabled: !!outputsHeld, description: outputsHeld, onSelect: () => void output('preview') },
        ]}
      />
    </>
  )

  if (!allowed) {
    return (
      <OutboundFrame kind="page" title={PAGE_COPY.title} subtitle={PAGE_COPY.subtitle}>
        <EmptyState title={PAGE_COPY.forbidden} description={PAGE_COPY.noPermission} />
      </OutboundFrame>
    )
  }

  return (
    <OutboundFrame kind="page" title={PAGE_COPY.title} subtitle={PAGE_COPY.subtitle} actions={actions}>
      <div className={s.page}>
        {notice && <Banner tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}>{notice.description}</Banner>}
        {deleteConfirm.element}
        {doubtConfirm.element}
        {listConfirm.element}
        <SourceBanner source={source} onRetry={() => void readSource()} onDetach={detach} detachHeld={keepable ? undefined : PAGE_COPY.cannotDetach} />
        <div className={s.columns}>
          <Card header={PAGE_COPY.skus} headerAction={<Tag tone="neutral">{skusTag(lines)}</Tag>}>
            <div className={s.addMode}>
              <SegmentedControl
                size="sm"
                ariaLabel={SKU_TOOLS_COPY.addMode}
                options={[{ value: 'search', label: SKU_TOOLS_COPY.search }, { value: 'paste', label: SKU_TOOLS_COPY.paste }, { value: 'scan', label: SKU_TOOLS_COPY.scan }]}
                value={addMode}
                onChange={(v) => setAddMode(v === 'paste' ? 'paste' : v === 'scan' ? 'scan' : 'search')}
              />
            </div>
            {addMode === 'paste' && <PasteSkus onAdd={paste} said={pasteSaid} />}
            {addMode === 'scan' && <ScanSku onScan={scan} said={scanSaid} />}
            {addMode === 'search' && <Input
              ref={searchRef}
              type="search"
              size="sm"
              fieldClassName={s.search}
              leadingIcon={<Search size={13} aria-hidden />}
              aria-label={PAGE_COPY.search}
              placeholder={PAGE_COPY.search}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && offers?.[0]) { e.preventDefault(); add(offers[0]) } }}
            />}
            {source.kind === 'loading' ? <p className={s.muted}>{PAGE_COPY.readingSource}</p> : lines.length === 0 ? (
              <EmptyState icon={<Package size={20} aria-hidden />} title={PAGE_COPY.empty.title} description={PAGE_COPY.empty.description} />
            ) : (
              <SkuList lines={shown} sel={sel} onPick={setSel} onQty={quantity} checked={checked} onCheck={check} onOrder={order} onFnsku={typeFnsku} />
            )}
            {lines.length > 0 && (
              <div className={s.bulk}>
                <Checkbox
                  label={SKU_TOOLS_COPY.selectAll}
                  checked={allChecked}
                  ref={(el) => { if (el) el.indeterminate = someChecked && !allChecked }}
                  onChange={(e) => setChecked(e.target.checked ? new Set(lines.map((l) => l.sku)) : new Set())}
                />
                <Button size="sm" variant="danger-outline" heldReason={someChecked ? undefined : SKU_TOOLS_COPY.noneSelected} onClick={() => void deleteChecked()}>
                  <Trash2 size={13} aria-hidden /> {SKU_TOOLS_COPY.deleteSelected([...checked].filter((k) => lines.some((l) => l.sku === k)).length)}
                </Button>
                <Button size="sm" heldReason={refetchable(lines).length > 0 ? undefined : SKU_TOOLS_COPY.refetchHeld} onClick={refetch}>
                  <RefreshCw size={13} aria-hidden /> {SKU_TOOLS_COPY.refetch}
                </Button>
                <Button size="sm" variant="quiet" onClick={() => void clearAll()}>{SKU_TOOLS_COPY.clear}</Button>
              </div>
            )}
            {lines.length > 0 && shown.length === 0 && <p className={s.muted}>{PAGE_COPY.noMatch}</p>}
            {(searching || answered) && (
              <Offers hits={offers} failed={answered && 'failed' in answered ? answered.failed : null} searching={searching} onAdd={add} />
            )}
            <div className={s.foot} ref={footRef}><GridKeyHint placement="pager" hints={KEY_HINTS} /></div>
          </Card>
          <Card className={s.previewCard} header={preview?.heading ?? 'Preview'} headerAction={preview ? <span className={s.muted}>{preview.meta}</span> : undefined}>
            {preview ? <LabelFace words={preview} /> : (
              <EmptyState title={PAGE_COPY.pick.title} description={PAGE_COPY.pick.description} />
            )}
          </Card>
          <TemplateCard
            templates={templates}
            active={active}
            look={look}
            market={market}
            name={tplName}
            held={saveHeld}
            onPick={pickTemplate}
            onLook={setLook}
            readout={preview ? barsReadout(preview.geometry) : null}
            onFill={(n) => change(fillSheets(linesRef.current, lookRef.current, n))}
            onManage={(v) => void manage(v)}
            manageWhy={(v) => manageHeld(v, active, tplName, templates, saveHeld)}
            manageFailed={manageFailed}
            onManageDismiss={() => setManageFailed(null)}
            fillHeld={printing > 0 ? undefined : SECTION_COPY.fillHeld}
            onMarket={changeMarket}
            onName={setTplName}
            onSave={() => void saveTemplate()}
          />
        </div>
      </div>
    </OutboundFrame>
  )
}

/** The key went to a field: it is the person's typing, not a command. */
function typingIn(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))
}

/* ── parts (exported for the markup test) ─────────────────────────────────────────────────────── */

export function SourceBanner({ source, onRetry, onDetach, detachHeld }: { source: Source; onRetry: () => void; onDetach?: () => void; detachHeld?: string }) {
  if (source.kind === 'failed') {
    return (
      <Banner tone="warning" title={PAGE_COPY.sourceFailed(source.what)} action={<Button size="sm" onClick={onRetry}>Try again</Button>}>
        {source.error} Nothing was changed.
      </Banner>
    )
  }
  if (source.kind !== 'ready') return null
  const { words } = source
  const action = (
    <>
      {words.back && <Button size="sm" asChild><Link href={words.back.href}>{words.back.label}</Link></Button>}
      {onDetach && <Button size="sm" heldReason={detachHeld} onClick={onDetach}>{PAGE_COPY.detach}</Button>}
    </>
  )
  return (
    <Banner tone="info" title={words.title} action={words.back || onDetach ? action : undefined}>
      {words.description}
    </Banner>
  )
}

/**
 * Board O26's third column: a saved template, the marketplace, every option of the old designer in collapsible sections
 * (plan D3: Size & layout · Text & fonts · Barcode · Logo), the name and Save as template.
 */
export function TemplateCard({ templates, active, look, market, name, held, readout, onPick, onLook, onMarket, onName, onSave, onFill, fillHeld, onManage, manageWhy, manageFailed, onManageDismiss }: {
  templates: readonly SavedTemplate[]
  active: SavedTemplate | null
  look: TemplateLook | null
  market: string
  name: string
  /** Why Save waits (a save or a file on its way, the templates being read), else undefined. */
  held: string | undefined
  /** The barcode readout of the label in the preview, else null. */
  readout: BarsReadout | null
  onPick: (id: string | null) => void
  onLook: LookUpdate
  onMarket: (code: string) => void
  onName: (name: string) => void
  onSave: () => void
  onFill?: (sheets: number) => void
  fillHeld?: string
  /** Manage templates (plan PR 6): a press, why each button waits, the last failure. */
  onManage?: (verb: ManageVerb) => void
  manageWhy?: (verb: ManageVerb) => string | undefined
  manageFailed?: { title: string; reason: string } | null
  onManageDismiss?: () => void
}) {
  const markets = MARKETS.some((m) => m.code === market) ? MARKETS : [{ code: market, label: `Amazon ${market}` }, ...MARKETS]
  return (
    <Card header={PAGE_COPY.template}>
      <div className={s.settings}>
        <Field label={PAGE_COPY.savedTemplate}>
          <Select size="sm" value={active?.id ?? ''} onChange={(e) => onPick(e.target.value || null)}>
            <option value="">{PAGE_COPY.noTemplate}</option>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.isDefault ? `★ ${t.name}` : t.name}</option>)}
          </Select>
        </Field>
        <Field label={PAGE_COPY.market} hint={PAGE_COPY.marketHint}>
          <Select size="sm" value={market} onChange={(e) => onMarket(e.target.value)}>
            {markets.map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}
          </Select>
        </Field>
        <TemplateSections look={look} onLook={onLook} readout={readout} onSize={(v) => sizeChange(onLook, v)} onFill={onFill} fillHeld={fillHeld} />
        <Field label={PAGE_COPY.name} hint={PAGE_COPY.nameHint}>
          <Input size="sm" value={name} placeholder={saveName('', active, look)} onChange={(e) => onName(e.target.value)} />
        </Field>
        <Button size="sm" className={s.save} heldReason={held} onClick={onSave}>{PAGE_COPY.save}</Button>
        {onManage && (
          <Disclosure summary={SECTION_COPY.manage} open={!!manageFailed || undefined}>
            <div className={s.settings}>
              <span className={s.muted}>{MANAGE_COPY.hint}</span>
              {manageFailed && <Banner tone="danger" title={manageFailed.title} onDismiss={onManageDismiss}>{manageFailed.reason}</Banner>}
              <div className={s.manage}>
                {(['new', 'copy', 'default', 'rename'] as const).map((v) => (
                  <Button key={v} size="sm" heldReason={manageWhy?.(v)} onClick={() => onManage(v)}>
                    {v === 'new' ? MANAGE_COPY.saveNew : v === 'copy' ? MANAGE_COPY.copy : v === 'default' ? `★ ${MANAGE_COPY.setDefault}` : MANAGE_COPY.rename}
                  </Button>
                ))}
                <Button size="sm" variant="danger-outline" heldReason={manageWhy?.('delete')} onClick={() => onManage('delete')}>{MANAGE_COPY.remove}</Button>
              </div>
            </div>
          </Disclosure>
        )}
      </div>
    </Card>
  )
}

export function Offers({ hits, failed, searching, onAdd }: {
  hits: readonly VariantHit[] | null
  failed: string | null
  searching: boolean
  onAdd: (v: VariantHit) => void
}) {
  return (
    <div className={s.offers} aria-live="polite">
      <span className={s.offersHead}>{PAGE_COPY.addFrom}</span>
      {searching ? <p className={s.muted}>{PAGE_COPY.searching}</p> : failed ? <p className={s.warn}>{failed}</p> : !hits || hits.length === 0 ? <p className={s.muted}>{PAGE_COPY.noHits}</p> : (
        <GridDensityProvider value="compact">
          <ul className={s.list}>
            {hits.map((h) => (
              <li key={h.sku} className={s.line}>
                <Thumbnail src={h.imageUrl} alt={h.productName ?? h.sku} hoverPreview={false} />
                <span className={s.pickText}>
                  <span className={s.title}>{h.productName ?? h.sku}</span>
                  <span className={`${s.muted} nds-cell-sku`}>{h.sku}</span>
                </span>
                <Button size="sm" aria-label={PAGE_COPY.add(h.sku)} onClick={() => onAdd(h)}>Add</Button>
              </li>
            ))}
          </ul>
        </GridDensityProvider>
      )}
    </div>
  )
}

/** The screen's device pixels per CSS px, kept current when the window moves to another screen or zooms. */
function usePixelRatio(): number {
  const [ratio, setRatio] = useState(1)
  useEffect(() => {
    if (typeof window === 'undefined') return
    let mq: MediaQueryList | null = null
    const update = () => {
      setRatio(window.devicePixelRatio || 1)
      mq?.removeEventListener('change', update)
      mq = window.matchMedia?.(`(resolution: ${window.devicePixelRatio || 1}dppx)`) ?? null
      mq?.addEventListener('change', update)
    }
    update()
    return () => mq?.removeEventListener('change', update)
  }, [])
  return ratio
}

/** The stage's width in CSS px (the label is drawn across it), measured as it changes. */
function useWidth(fallback: number): [(el: HTMLDivElement | null) => void, number] {
  const [width, setWidth] = useState(fallback)
  const observer = useRef<ResizeObserver | null>(null)
  const ref = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect()
    observer.current = null
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => { const w = entry.contentRect.width; if (w > 0) setWidth(w) })
    ro.observe(el)
    observer.current = ro
  }, [])
  return [ref, width]
}

/**
 * The label, white paper and black print in both themes, laid out from the template as the PDF does (two columns, or
 * stacked from the shared `stackedLayout`). Every size is in label millimetres, drawn in container units of the stage,
 * so the label keeps its proportions at any width. The bars are drawn TO SCALE (plan §3.5): one module is a whole number
 * of device pixels (`snapModulePx`), so equal bars draw equal and nothing shimmers on a resize; the Code128 is drawn
 * again only when that module size changes.
 */
export function LabelFace({ words }: { words: PreviewWords }) {
  const g = words.geometry
  const u = (mm: number) => `calc(${(mm / g.widthMm).toFixed(5)} * 100cqw)`
  const maxPx = Math.round(Math.min(PREVIEW_MAX_PX, g.widthMm * 6))
  const stage: CSSProperties = { width: `min(100%, ${maxPx}px)` }
  const [stageRef, stageWidth] = useWidth(maxPx)
  const ratio = usePixelRatio()
  const pxPerMm = stageWidth / g.widthMm
  const modulePx = g.bars
    ? snapModulePx({ moduleMm: g.bars.moduleMm, pxPerMm, pixelRatio: ratio, totalModules: g.bars.totalModules, maxPx: g.barcode.width * pxPerMm })
    : undefined
  const barsH = u(g.barcode.height)
  const bars = useMemo(() => (words.fnsku ? (
    <Code128
      value={words.fnsku}
      label={words.fnsku}
      showText={false}
      modulePx={modulePx}
      style={{ '--nds-code128-h': barsH } as CSSProperties}
    />
  ) : null), [words.fnsku, modulePx, barsH])
  const readout = barsReadout(g)
  const noCode = (
    <span className={`${s.noCode} ${s.mmFs}`} style={{ width: u(g.barcode.width), height: u(g.barcode.height), '--fs': u(g.heightMm * 0.06) } as CSSProperties}>No FNSKU</span>
  )
  return (
    <div className={s.paper}>
      <div className={s.stage} style={stage} ref={stageRef}>
        {g.stacked ? <StackedFace words={words} u={u} bars={bars} noCode={noCode} /> : (
          <figure className={s.label} style={{
            aspectRatio: `${g.widthMm} / ${g.heightMm}`, borderRadius: u(g.radius), fontFamily: g.font,
            gridTemplateColumns: `${(g.leftCol / g.widthMm) * 100}% ${(g.rightCol / g.widthMm) * 100}%`,
          }} aria-label={words.name} data-layout="two-column">
            <div className={s.labLeft} style={{ padding: u(g.pad), borderRightStyle: g.divider ? 'solid' : 'none' }}>
              {g.logo && (
                <div className={s.logo} style={{ height: g.logo.url ? u(g.logo.height) : undefined, marginBottom: u(g.pad) }}>
                  {g.logo.url
                    ? <img src={g.logo.url} alt="" style={{ maxHeight: u(g.logo.height) }} />
                    : <span className={`${s.logoWord} ${s.mmFs}`} style={{ '--fs': u(g.heightMm * 0.1) } as CSSProperties}>LOGO</span>}
                </div>
              )}
              <div className={s.rows} style={{ gap: u(g.rowGap) }}>
                {g.rows.map((r, i) => (
                  <div key={`${r.badge}-${i}`} className={s.labRow} style={{ gap: u(g.colGap) }}>
                    <span className={`${s.badge} ${s.mmFs}`} style={{ '--fs': u(r.badgeFs), height: u(r.badgeH), width: u(r.badgeW) } as CSSProperties}>{r.badge}</span>
                    <span className={`${r.placeholder ? s.placeholder : s.value} ${s.mmFs}`} style={{ '--fs': u(r.placeholder ? r.badgeFs : r.valueFs), fontWeight: r.placeholder ? 400 : r.weight } as CSSProperties}>{r.value}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className={s.labRight} style={{ padding: u(g.pad) }}>
              {g.size && (
                <div className={s.sizeBox} style={{ padding: `${u(g.size.padV)} ${u(g.size.padH)}`, marginBottom: u(g.pad) }}>
                  <span className={`${s.sizeHead} ${s.mmFs}`} style={{ '--fs': u(g.size.hdrFs), padding: `${u(g.size.hdrPadV)} 0` } as CSSProperties}>{g.size.label}</span>
                  <span className={`${s.sizeValue} ${s.mmFs}`} style={{ '--fs': u(g.size.valFs), marginTop: u(g.size.valMt) } as CSSProperties}>{g.size.value}</span>
                </div>
              )}
              <div className={s.code}>
                {words.fnsku ? (
                  <>
                    {bars}
                    <span className={`${s.fnskuText} ${s.mmFs}`} style={{ '--fs': u(g.fnskuFs), maxWidth: u(g.barcode.width) } as CSSProperties}>{words.fnsku}</span>
                    {g.title && (
                      <span
                        className={`${g.title.smart ? s.titleOne : s.titleLines} ${s.mmFs}`}
                        style={{ '--fs': u(g.title.fs), maxWidth: u(g.barcode.width), WebkitLineClamp: g.title.lines } as CSSProperties}
                      >{g.title.text}</span>
                    )}
                    {g.condition && <span className={`${s.condition} ${s.mmFs}`} style={{ '--fs': u(g.condition.fs) } as CSSProperties}>{g.condition.text}</span>}
                  </>
                ) : noCode}
              </div>
            </div>
          </figure>
        )}
      </div>
      {readout && <span className={s.readout}>{readout.text}</span>}
      {readout?.warn && <Banner tone="warning" title="These bars may not scan">{readout.warn}</Banner>}
      <span className={s.caption}>{readout ? readout.caption : PAGE_COPY.paper}</span>
    </div>
  )
}

/** The stacked label (plan D1): every part placed where the shared `stackedLayout` puts it, the same as the PDF. */
function StackedFace({ words, u, bars, noCode }: { words: PreviewWords; u: (mm: number) => string; bars: ReactNode; noCode: ReactNode }) {
  const g = words.geometry
  const st = g.stacked!
  const innerW = g.widthMm - 2 * g.pad
  const band = st.band
  const sizeBox = band?.sizeBox && g.size ? band.sizeBox : null
  const at = (x: number, y: number, w: number, h?: number): CSSProperties => ({ left: u(x), top: u(y), width: u(w), ...(h !== undefined ? { height: u(h) } : {}) })
  return (
    <figure className={`${s.label} ${s.stackedLabel}`} style={{ aspectRatio: `${g.widthMm} / ${g.heightMm}`, borderRadius: u(g.radius), fontFamily: g.font }} aria-label={words.name} data-layout="stacked">
      {band && (
        <div className={`${s.abs} ${s.band}`} style={at(g.pad, band.y, innerW - (sizeBox ? sizeBox.w + 1 : 0), band.h)}>
          {g.rows.slice(0, band.rows).map((r, i) => (
            <div key={`${r.badge}-${i}`} className={s.labRow} style={{ height: u(band.rowLine), gap: u(1) }}>
              <span className={`${s.badge} ${s.mmFs}`} style={{ '--fs': u(band.rowFs * 0.75), height: u(band.rowLine * 0.85), padding: `0 ${u(0.6)}` } as CSSProperties}>{r.badge}</span>
              <span className={`${r.placeholder ? s.placeholder : s.value} ${s.mmFs}`} style={{ '--fs': u(band.rowFs), fontWeight: r.placeholder ? 400 : r.weight } as CSSProperties}>{r.value}</span>
            </div>
          ))}
        </div>
      )}
      {band && sizeBox && g.size && (
        <div className={`${s.abs} ${s.sizeBox}`} style={at(sizeBox.x, band.y, sizeBox.w, band.h)}>
          <span className={`${s.sizeHead} ${s.mmFs}`} style={{ '--fs': u(Math.min(band.h * 0.3, 2)) } as CSSProperties}>{g.size.label}</span>
          <span className={`${s.sizeValue} ${s.mmFs}`} style={{ '--fs': u(band.h * 0.5) } as CSSProperties}>{g.size.value}</span>
        </div>
      )}
      <div className={`${s.abs} ${s.code}`} style={at(g.barcode.x, st.bars.y, g.barcode.width, st.bars.h)}>
        {words.fnsku ? bars : noCode}
      </div>
      {words.fnsku && (
        <span className={`${s.abs} ${s.fnskuText} ${s.mmFs}`} style={{ ...at(g.pad, st.fnsku.y, innerW), '--fs': u(st.fnsku.fs) } as CSSProperties}>{words.fnsku}</span>
      )}
      {st.title && g.title && (
        <span
          className={`${s.abs} ${g.title.smart ? s.titleOne : s.titleLines} ${s.mmFs}`}
          style={{ ...at(g.pad, st.title.y, innerW, st.title.h), '--fs': u(st.title.fs), WebkitLineClamp: st.title.lines } as CSSProperties}
        >{g.title.text}</span>
      )}
      {st.condition && g.condition && (
        <span className={`${s.abs} ${s.condition} ${s.mmFs}`} style={{ ...at(g.pad, st.condition.y, innerW), '--fs': u(st.condition.fs) } as CSSProperties}>{g.condition.text}</span>
      )}
    </figure>
  )
}
