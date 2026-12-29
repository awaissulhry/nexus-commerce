'use client'

import { useCallback, useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react'
import type { ApiClient } from '../../../../../lib/api/client'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import { getLeathers, type LeathersView, type StyleView } from '../../api'
import { moneyText, revisionInView } from '../../model'
import type { StyleRecordActions, StyleRecordViewModel } from '../../record/record-model'
import { lineWords } from '../components/model'
import { useOfficeReach } from '../../routing/route/office'
import { CS_NS } from '../versions/model'
import { useCostSheets } from '../versions/use-cost-sheets'
import { readVersion, type ComponentsView, type VersionRecord } from '../versions/api'
import { keptAnswerOf, keptLogOf, keptRowsOf, keptVersionsOf, roughRowOf, waitingOf } from '../kept/model'
import { addOtherCost, changeOtherCost, keepCost, readCostLog, readLeatherCosts, readOtherCosts, readPriceAgainstCost, removeOtherCost, type CostLogLine, type LeatherCosts, type OtherCostRow, type PriceAgainstCost } from '../now/api'
import { leatherChipsOf, leatherStandardOf, priceInLeatherOf } from '../now/leathers'
import { addRefusalOf, amountOf, EMPTY_OTHER, isOtherCostLine, kindOf, otherRefusalOf, rowChangeOf, type OtherDraft } from '../now/other'
import { costOfOne, costSizeOf, howOf, keepCostNowOf, keepDoneOf, keepHeldOf, keepsAlone, kindWord, linesOfPart, nowReadOf, overheadOf, priceAgainstCostOpen, problemKeyOf, refusalOf, roughOf, topLineOf, type Kept, type Words } from '../now/model'
import { costGaps, type CostGap } from '../now/gaps'
import { readRates, readSettings, type RateRow } from '../rates/api'
import { deptRatesOf, settingsInForce } from '../rates/model'
import { RatesDoor } from '../rates/RatesDoor'
import { inRouteOrder, lineDepartmentOf, referenceLeatherOf, routeRatesWordsOf, stepDepartmentsOf } from '../now/route-lines'
import { sizeCostsOf } from '../bysize/model'
import type { DepartmentAnswer } from '../../../../../lib/department/model'
import { wantDepartments } from '../../../../../lib/department/use-departments'
import { deptLooksOf } from '../../routing/route/model'
import { whatIf, whatIfBaseOf, type WhatIfInput } from '../whatif/model'
import { CostPageView, type CostPageModel } from './view/CostPageView'
import { AGREED_PATH } from '../../../../finance/prices-by-customer/model'
import { counted } from '@nexus/factory-domain/product/units/words'

/**
 * owb-pd5b step 5.3 (S4) — the container of the product tab "Cost" (mounted by the tab's view, as the Route tab mounts its own): the
 * cost sheets of W2b (versions/use-cost-sheets: the live components, the versions, by size, the target price, the size mix — read ONCE
 * here; the record's `costSheets` slot draws nothing now), the price against cost (pd3), the company's switch for Keep, and Keep itself.
 * After Keep: a notice (kept, version n · sent to Finance), the price against cost read again, the record told (its reads follow).
 * Outside the office (the design index, a test's render) it is not mounted: the tab draws today's sheet (view/CostTab.tsx).
 */

export interface CostPageProps {
  readonly style: StyleView
  readonly model: StyleRecordViewModel
  readonly actions?: StyleRecordActions
  /** Today's sheet line by line (W1), drawn under "More". */
  readonly detail?: ReactNode
  /** What the tab draws outside the office (no session: the design index, a test's render). */
  readonly fallback?: ReactNode
}

export function CostPage(props: CostPageProps): ReactElement | null {
  const { api, companyId, can } = useOfficeReach()
  if (!api) return <>{props.fallback ?? null}</>
  return (
    <WithMessages namespaces={[CS_NS, 'products-cost', /* owr-s4-14a: the section kit's ⓘ (Price against cost) */ 'orders']}>
      <Page {...props} api={api} companyId={props.style.companyId ?? companyId} can={can} />
    </WithMessages>
  )
}

type Read<T> = { status: 'reading' } | { status: 'failed'; problem: string } | { status: 'ready'; value: T }

const NO_INPUT: WhatIfInput = { materialsPct: '', workPct: '', price: '' }
const NO_ROWS: readonly OtherCostRow[] = []

function Page({ style, model, actions, detail, api, companyId, can }: CostPageProps & { api: ApiClient; companyId: string | null; can: (permission: string) => boolean }): ReactElement {
  const t = useT('products-cost')
  const ts = useT(CS_NS)
  const tp = useT('products')
  const locale = useLocale()
  const revision = revisionInView(style.revisions, model.revisionId)
  const revisionId = revision?.id ?? null
  const sheets = useCostSheets({ style, revisionId, cell: model.costCell })
  const [priceRead, setPrice] = useState<Read<PriceAgainstCost>>({ status: 'reading' })
  // owb-pd8b: without the price, cost and margin grains the server refuses (403): not asked, the card says why.
  const pricesOpen = priceAgainstCostOpen(model.grains)
  const price: Read<PriceAgainstCost> = pricesOpen ? priceRead : { status: 'failed', problem: 'problem.forbidden' }
  const [alone, setAlone] = useState(false)
  const [round, setRound] = useState(0)
  const again = useCallback(() => setRound((value) => value + 1), [])
  const [reason, setReason] = useState('')
  const [keeping, setKeeping] = useState(false)
  const [keepProblem, setKeepProblem] = useState<Words | null>(null)
  const [notice, setNotice] = useState<Words | null>(null)
  const [input, setInput] = useState<WhatIfInput>(NO_INPUT)
  // owb-pd-lm6: the product's other costs of one piece (owb-pd-lm7s), read with the cost grain; written with costing.sheets.manage.
  const [otherRead, setOtherRead] = useState<Read<OtherCostRow[]>>({ status: 'reading' })
  const [otherDraft, setOtherDraft] = useState<OtherDraft>(EMPTY_OTHER)
  const [otherBusy, setOtherBusy] = useState(false)
  const [otherProblem, setOtherProblem] = useState<Words | null>(null)
  const [otherRound, setOtherRound] = useState(0)
  const otherCompany = style.companyId ? null : companyId
  // owr-s4-6 (C9): the cost in each leather (the chips with more than one), and the chip pressed (null: the main leather).
  const [leatherRead, setLeatherRead] = useState<Read<LeatherCosts>>({ status: 'reading' })
  const [chip, setChip] = useState<string | null>(null)
  // owr-s4-14c (SP-15; prototype cost.js:61, :89-90): the factory's departments (a Work line is its step's department) and the rates
  // (the rates card's one sentence). owr-s4-15c (SP-15 b): the card's overhead is the live cost's (overheadOf), not the settings'.
  const [deptRows, setDeptRows] = useState<readonly DepartmentAnswer[]>([])
  const [rateRows, setRateRows] = useState<RateRow[] | null>(null)
  // owr-s5-f5 (PRODUCTS row 11; prototype cost.js:84 + :88): the last changes of a price or a rate — read only with the cost grain (the
  // server sends no line without it), again after every write of this tab (`again()`: Keep, an other cost, the rates saved).
  const [logRead, setLogRead] = useState<{ status: 'loading' | 'failed' | 'ready'; lines?: CostLogLine[] | null }>({ status: 'loading' })

  useEffect(() => {
    if (!revisionId || !pricesOpen) return
    const control = new AbortController()
    readPriceAgainstCost(api, style.id, revisionId, control.signal).then(
      (value) => setPrice({ status: 'ready', value }),
      (error: unknown) => {
        if (!control.signal.aborted) setPrice({ status: 'failed', problem: problemKeyOf(error) })
      },
    )
    return () => control.abort()
  }, [api, style.id, revisionId, round, pricesOpen])

  useEffect(() => {
    if (!model.grains.cost) return
    const control = new AbortController()
    readCostLog(api, style.id, control.signal).then(
      (lines) => setLogRead({ status: 'ready', lines }),
      () => {
        if (!control.signal.aborted) setLogRead({ status: 'failed' })
      },
    )
    return () => control.abort()
  }, [api, style.id, round, model.grains.cost])

  useEffect(() => {
    if (!model.grains.cost) return
    const control = new AbortController()
    readOtherCosts(api, style.id, otherCompany, control.signal).then(
      (value) => setOtherRead({ status: 'ready', value }),
      (error: unknown) => {
        if (!control.signal.aborted) setOtherRead({ status: 'failed', problem: problemKeyOf(error) })
      },
    )
    return () => control.abort()
  }, [api, style.id, otherCompany, otherRound, model.grains.cost])

  useEffect(() => {
    if (!revisionId || !model.grains.cost) return
    const control = new AbortController()
    readLeatherCosts(api, style.id, revisionId, otherCompany, control.signal).then(
      (value) => setLeatherRead({ status: 'ready', value }),
      (error: unknown) => {
        if (!control.signal.aborted) setLeatherRead({ status: 'failed', problem: problemKeyOf(error) })
      },
    )
    return () => control.abort()
  }, [api, style.id, revisionId, otherCompany, round, model.grains.cost])

  // The company's switch "one person may keep a cost": the Keep window says before the press who keeps it.
  useEffect(() => {
    const control = new AbortController()
    readSettings(api, companyId, control.signal).then(
      // owb-pd8b: alone only with the company's own switch AND the right to approve cost sheets (the server's rule).
      (read) => setAlone(keepsAlone(settingsInForce(read).oneKeeper, can)),
      () => undefined, // unknown: the window says Finance approves it (the default); the server's answer says what happened
    )
    return () => control.abort()
  }, [api, companyId, round, can])

  // owr-s4-14c (SP-15): the departments (one read for the tab, lib/department) and the rates of the company (the cost grain is the
  // tab's own gate); a failed read leaves the work centre's words on a line and no rates sentence — never a made-up figure.
  useEffect(() => {
    let live = true
    wantDepartments(api).then(
      (rows) => live && setDeptRows(rows),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [api])
  useEffect(() => {
    if (!model.grains.cost) return
    const control = new AbortController()
    readRates(api, companyId, control.signal).then(
      (rows) => setRateRows(rows),
      () => undefined,
    )
    return () => control.abort()
  }, [api, companyId, round, model.grains.cost])
  // owr-s4-20b (look round 4 SP-13 a; prototype js/cost.js:98, :109): the rates window's reference = THE main material by the ONE rule
  // of owr-s4-15b — the leathers read's `mainMaterial` (the Overview, the sheet, the gate and the Tech pack read it). The record's read
  // when it has it (it reads it on Overview and Materials), else this tab's own; not read: the window says nothing of it.
  const recordLeathers = model.leathers?.status === 'ready' ? model.leathers.value : null
  const [ownLeathers, setOwnLeathers] = useState<LeathersView | null>(null)
  const wantLeathers = recordLeathers === null
  useEffect(() => {
    if (!wantLeathers) return
    const control = new AbortController()
    getLeathers(api, style.id, control.signal).then(
      (value) => setOwnLeathers(value),
      () => undefined,
    )
    return () => control.abort()
  }, [api, style.id, wantLeathers])
  const leathersView = recordLeathers ?? ownLeathers
  const looks = useMemo(() => deptLooksOf(deptRows, locale), [deptRows, locale])
  const routeSteps = model.routing.status === 'ready' ? model.routing.value.steps : null
  const stepDepts = useMemo(() => stepDepartmentsOf(routeSteps ?? [], looks), [routeSteps, looks])
  // owr-s4-15c (SP-15 c; cost.js:61): the route's steps in their order — the Work lines follow it.
  const stepIds = useMemo(() => (routeSteps ?? []).map((step) => step.id), [routeSteps])
  const bomItems = model.bom.status === 'ready' ? model.bom.value.lines : null

  // owb-pd-lm6: "Standard cost, kept" — the kept versions (with their yes), each read once for its parts and its why.
  const versionList = sheets.model.versions?.list
  const versionRows = versionList?.status === 'ready' ? versionList.value.versions : null
  const keptKey = useMemo(() => (versionRows ? keptVersionsOf(versionRows).map((row) => `${row.id}:${row.version}`).join(',') : ''), [versionRows])
  // owr-s4-20b (look round 4 SP-15 i): how many kept versions "Standard cost, kept" lists — the line on top and the card's answer read
  // this ONE number (prototype js/cost.js:48 and :86-87 read ONE `last`).
  const keptCount = versionRows ? keptVersionsOf(versionRows).length : 0
  const [keptRecords, setKeptRecords] = useState<Readonly<Record<string, VersionRecord>>>({})
  useEffect(() => {
    const ids = keptKey ? keptKey.split(',').map((entry) => entry.split(':')[0]!) : []
    if (ids.length === 0) return
    const control = new AbortController()
    void Promise.all(ids.map((id) => readVersion(api, id, control.signal).then((record) => [id, record] as const, () => null))).then((list) => {
      if (control.signal.aborted) return
      setKeptRecords((current) => {
        const next: Record<string, VersionRecord> = { ...current }
        for (const entry of list) if (entry) next[entry[0]] = entry[1]
        return next
      })
    })
    return () => control.abort()
  }, [api, keptKey])

  const pacMain = price.status === 'ready' ? price.value : null
  // owr-s4-6 (C11): the rough standard of its kind, while no version is kept (price against cost `standard`).
  const rough = roughOf(pacMain?.standard)
  const kind = pacMain?.standard?.kind ?? ''
  // owr-s4-6 (C9): another leather pressed — the cost now, the standard and Price against cost follow it; Keep stays the main one's.
  const leathers = leatherChipsOf(leatherRead.status === 'ready' ? leatherRead.value : null, chip)
  const inLeather = leathers && !leathers.picked.main && leatherRead.status === 'ready' ? leathers.picked : null
  const pac = pacMain && inLeather ? priceInLeatherOf(pacMain, inLeather) : pacMain
  const currency = pac?.currency ?? 'EUR'
  const money = useCallback((amount: string | null | undefined) => moneyText(amount, currency, locale), [currency, locale])
  const components = sheets.model.steps?.components
  const view = components?.status === 'ready' ? components.value : null
  const size = view ? costSizeOf(view, model.costCell?.size ?? null, style.baseSize) : null
  const cost = view && size ? costOfOne(view, size) : null
  // owr-s4-15c (SP-15 b): the overhead the live cost counts — ONE fact for the rates card and (owr-f1-b) the rates window's Overhead field.
  const overheadNow = view && size ? overheadOf(view, size) : undefined
  const costNow = inLeather ? inLeather.costNow : (pacMain?.costNow ?? cost?.total ?? null)
  // The standard the answer line names: the leather pressed's own (C9), else the kept version, else the rough standard (C11).
  const shownStandard = inLeather && leatherRead.status === 'ready' ? leatherStandardOf(inLeather, leatherRead.value, kind) : { kept: pacMain ? pacMain.kept : null, rough }
  const shownAmount = shownStandard.kept?.amount ?? shownStandard.rough?.amount ?? null
  const kindWords = (kind: string) => tp(`kind.${kind}`)
  const number = (value: string) => new Intl.NumberFormat(locale === 'it' ? 'it-IT' : 'en-GB', { maximumFractionDigits: 3 }).format(Number(value))

  const otherRows = otherRead.status === 'ready' ? otherRead.value : NO_ROWS
  const rows = useMemo(() => {
    if (!view || !size || !cost) return []
    return cost.parts.map((part) => {
      // owb-pd-lm6: an other cost of the product is its own editable row (OtherCostRows), never a line here too. owr-s4-15c (SP-15 c;
      // cost.js:61): the Work lines in the route's order (the other parts keep the biggest first).
      const all = linesOfPart(view, size, part.part).filter((line) => part.part !== 'other' || !isOtherCostLine(line, otherRows))
      const lines = part.part === 'work' ? inRouteOrder(all, stepIds) : all
      // The prototype shows every step of the route under Work ("min × € …"), the three biggest of the other parts. owr-s4-14c (SP-15;
      // cost.js:62): Overhead is its ONE group line — no line under it.
      const limit = part.part === 'work' ? lines.length : part.part === 'overhead' ? 0 : 3
      const shown = lines.slice(0, limit).map((line, index) => {
        const phrase = lineWords(line, kindWords)
        // owr-s4-14c (SP-15; cost.js:60): a material line says the material's name (as the Materials tab), never its code before it.
        const material = line.itemId && (line.category === 'MATERIAL' || line.category === 'LEATHER') ? (bomItems?.find((entry) => entry.item.id === line.itemId)?.item.name ?? null) : null
        const name = line.category === 'LABOUR' && line.workCentreKind ? tp(`department.${line.workCentreKind}`) : (material ?? ts(phrase.key, phrase.params))
        const how =
          line.uom === null && line.category === 'LABOUR'
            ? line.unitCost
              ? t('now.line.minutesAt', { minutes: number(line.quantity), rate: money(line.unitCost) })
              : t('now.line.minutes', { minutes: number(line.quantity) })
            : line.uom
              ? `${counted(number(line.quantity), tp(`uom.${line.uom}`))}`
              : part.part === 'other'
                ? // owr-s4-14c (SP-17): a line of Other costs that is not the product's own (a material's freight, duty or insurance percent,
                  // a carton's share, an outside step) says how it is counted — its percent, else its kind — where an own line has its kind
                  // to pick; it is written where it lives (the material, the packaging, the route), so it stays words here.
                  line.pct
                  ? t('now.line.pctCovers', { pct: number(line.pct) })
                  : t(`other.kind.${kindOf(line.category)}`)
                : ''
        // owr-s4-14c (SP-15; cost.js:61): a Work line is its routing step's department (its flag), never a work centre's name.
        return { key: `${line.category}:${line.sourceRecordId ?? index}`, dept: lineDepartmentOf(line, stepDepts), name, how, amount: line.cost ?? null }
      })
      // owr-s4-15c (SP-15 b): the Overhead line says what the overhead lines really are (a rule's % "on the work", its amounts).
      return { part: part.part, amount: part.amount, share: part.share, how: howOf(view, size, part.part, (amount) => money(amount)), lines: shown, more: part.part === 'overhead' ? 0 : Math.max(0, lines.length - limit) }
    })
    // The words functions follow the language: the language is the dependency.
  }, [view, size, cost, locale, otherRows, money, stepDepts, stepIds, bomItems])

  // owb-pd-lm6: after a write of an other cost the list is the answer; the live components and the price against cost are read
  // again, so "Cost now" moves (walk 101: "Cost now goes up by € 6.50").
  const afterOther = (list: OtherCostRow[]) => {
    setOtherRead({ status: 'ready', value: list })
    sheets.actions.steps?.onRetry?.()
    again()
  }
  const otherWrite = async (run: () => Promise<OtherCostRow[]>, after?: () => void): Promise<boolean> => {
    setOtherBusy(true)
    setOtherProblem(null)
    try {
      afterOther(await run())
      after?.()
      return true
    } catch (error) {
      setOtherProblem(otherRefusalOf(error))
      // A stale version: read the list again, so the next change starts from it.
      if ((error as { kind?: string } | null)?.kind === 'conflict') setOtherRound((value) => value + 1)
      return false
    } finally {
      setOtherBusy(false)
    }
  }
  const otherActions = {
    onDraft: (patch: Partial<OtherDraft>) => {
      setOtherDraft((current) => ({ ...current, ...patch }))
      setOtherProblem(null)
    },
    onAdd: () => {
      if (otherBusy) return
      const refused = addRefusalOf(otherDraft, otherRows)
      if (refused) return setOtherProblem(refused)
      void otherWrite(
        () => addOtherCost(api, style.id, otherCompany, { name: otherDraft.name.trim(), category: otherDraft.category, amount: amountOf(otherDraft.amount)! }),
        () => setOtherDraft(EMPTY_OTHER),
      )
    },
    onChange: async (row: OtherCostRow, field: 'name' | 'category' | 'amount', typed: string): Promise<'refused' | 'sent' | 'same'> => {
      const change = rowChangeOf(row, field, typed, otherRows)
      if (change === null) return 'same'
      if ('refused' in change) {
        setOtherProblem(change.refused)
        return 'refused'
      }
      return (await otherWrite(() => changeOtherCost(api, style.id, row, change.patch))) ? 'sent' : 'refused'
    },
    onRemove: (row: OtherCostRow) => {
      if (!otherBusy) void otherWrite(() => removeOtherCost(api, style.id, row))
    },
    onRetry: () => setOtherRound((value) => value + 1),
  }
  /** What the cost does not know, in words that name it, and the page where it is written. */
  const gapsNow = view && size ? costGaps(view, size, routeSteps ?? [], { material: (itemId) => bomItems?.find((entry) => entry.item.id === itemId)?.item.name ?? null, department: (kind) => tp(`department.${kind}`), step: (stepId) => stepDepts.get(stepId)?.shortName ?? null }) : []
  const gapWords = (gap: CostGap): string => {
    const of = new Intl.ListFormat(locale, { type: 'conjunction' }).format(gap.of)
    if (gap.code === 'NO_MINUTES') return t('now.gap.NO_MINUTES', { of })
    if (gap.code === 'LABOUR_RATE' && of) return t('now.gap.LABOUR_RATE', { of, door: t('rates.open') })
    if (gap.code === 'MATERIAL_PRICE' && of) return t('now.gap.MATERIAL_PRICE', { of })
    return of ? `${of}: ${ts(`stepMissing.${gap.code}`)}` : ts(`stepMissing.${gap.code}`)
  }
  const gapHref = (gap: CostGap): string | null =>
    gap.at === 'material' && gap.itemId ? `${model.prefix}/products/materials/${encodeURIComponent(gap.itemId)}?tab=suppliers` : gap.at === 'route' ? recordHref('made') : gap.at === 'materials' ? recordHref('bom') : null
  const recordHref = (tab: string) => `${model.prefix}/products/styles/${style.id}?tab=${tab}${model.revisionId ? `&rev=${model.revisionId}` : ''}`

  // owb-pd-f4w: the garments per carton typed under More go with Keep (the table counts with them); else the server's cost now.
  const carton = sheets.model.steps?.cartonPieces ?? null
  // Keep keeps ONE total, the main leather's (S4 lead answer 2): it reads the cost sheet's own figures, never the chip's.
  const keepNow = keepCostNowOf({ serverCostNow: pacMain?.costNow ?? null, table: cost, baseSize: style.baseSize, carton })
  const keep = async () => {
    if (!revisionId || !pacMain || keepHeldOf({ costNow: keepNow.costNow, kept: pacMain.kept, reason, busy: keeping })) return
    setKeeping(true)
    setKeepProblem(null)
    try {
      const answer = await keepCost(api, style.id, revisionId, { reason: reason.trim(), expectedTotal: keepNow.costNow!, ...(keepNow.piecesPerCarton !== undefined ? { piecesPerCarton: keepNow.piecesPerCarton } : {}) })
      setNotice(keepDoneOf(answer, money))
      setReason('')
      again()
      actions?.onReload?.()
    } catch (error) {
      setKeepProblem(refusalOf(error))
      // The cost moved meanwhile: read again, so the window shows the new cost before the next press.
      if ((error as { kind?: string } | null)?.kind === 'conflict') again()
    } finally {
      setKeeping(false)
    }
  }

  const newestKept = versionRows ? keptVersionsOf(versionRows)[0] : undefined
  // The standard cost the orders count with: the price against cost names it; not read → the newest kept version.
  const keptNow: Kept | null = pacMain ? pacMain.kept : newestKept?.baseCost && newestKept.approvedAt ? { amount: newestKept.baseCost, version: newestKept.sheetVersion, keptAt: newestKept.approvedAt } : null
  const day = (iso: string) => formatDate(iso, { locale })

  const target = pac?.targetPct ?? '0'
  // owb-pd-lm5: the answer line's tone, as the prototype's: an agreed price under the cost → red; under the target, or the cost now
  // above the standard → yellow; else green.
  const flags = pac ? pac.rows.map((row) => row.flag) : []
  // owr-s4-14c (look round 2 SP-15): the line is yellow too while there is no standard to count with or the cost now is not known
  // (something to do, as the design's yellow says); green only when the standard holds and every agreed price keeps the target.
  const tone: CostPageModel['tone'] = flags.includes('UNDER_COST')
    ? 'danger'
    : flags.includes('UNDER_TARGET') || shownAmount === null || costNow === null || Number(costNow) > Number(shownAmount) + 0.005
      ? 'warning'
      : 'success'
  const pageModel: CostPageModel = {
    tone,
    top: topLineOf({ kept: pac ? shownStandard.kept : undefined, rough: shownStandard.rough, shownKept: keptCount, leather: leathers ? leathers.picked.name : null, costNow, rows: pac ? pac.rows : null, targetPct: target }, (amount) => money(amount)),
    // owr-s4-6 (C9; prototype cost.js:49): "The material of the cost sheet" — only with more than one leather.
    leathers: leathers ? { chips: leathers.chips, picked: leathers.picked.valueId } : null,
    frozen: revision && revision.status !== 'DRAFT' ? { revision: revision.revision } : null,
    notice,
    now: {
      // owr-s4-15c (look round 3 SP-16): a failed read in its own words (nowReadOf) — no colourway = nothing to cost yet, with its door.
      state: components === undefined || components.status === 'idle' || components.status === 'loading' ? 'reading' : components.status === 'error' ? nowReadOf(components.problem).state : cost ? 'ready' : 'empty',
      problem: components?.status === 'error' ? nowReadOf(components.problem).problem : null,
      cost,
      rows,
      missing: view ? view.missing.filter((entry) => entry.size === null || entry.size === size).length : 0,
      gaps: gapsNow.map((gap) => ({ key: gap.key, words: gapWords(gap), href: gapHref(gap) })),
      money,
      tabs: { materials: recordHref('bom'), route: recordHref('routing'), overview: recordHref('overview') },
      mtm: style.mtmAllowed && style.sizes.length === 0, // owr-s4-f10 (W2): costed in its middle size
      keepHeld: pacMain ? keepHeldOf({ costNow: keepNow.costNow, kept: pacMain.kept, reason: '·', busy: keeping }) : !pricesOpen ? { key: 'keep.held.noGrains' } : price.status === 'reading' ? { key: 'keep.held.reading' } : { key: 'keep.held.noPrices' },
    },
    // owr-s4-14a (D3; prototype js/cost.js:69 `sbtn('go', 'office|pricelist', 'Agreed prices', 'tag')`): the door to Finance › Agreed
    // prices, only for a person who may open it (its nav and its server: pricelists.view AND the price grain, agreed-prices officeDoorOf).
    price: { state: price.status, problem: price.status === 'failed' ? price.problem : null, targetPct: target, rows: pac?.rows ?? [], lowest: pac?.lowestPriceForTarget ?? null, money, agreedHref: can('pricelists.view') && model.grains.price ? `${model.prefix}${AGREED_PATH}` : null },
    whatIf: cost ? { input, answer: whatIf(whatIfBaseOf(cost), input, Number(target)), targetPct: Number(target), partial: !cost.complete, money } : null,
    // owr-s4-15c (look round 3 SP-15 e; cost.js:50, :73-76): "By size" from the live cost — only a product whose cost differs by size.
    sizes: sizeCards(view, style.baseSize, money),
    // owb-pd-lm5: the inline Keep row (prototype `ckeep`), whenever the cost now is known.
    keep:
      pacMain && keepNow.costNow !== null
        ? {
            // owr-s4-6 (C11): none kept → "The factory counts with the rough standard of a <kind>: € x." (none typed: it says so).
            counts: pacMain.kept ? { key: 'keep.counts', params: { amount: money(pacMain.kept.amount) } } : rough ? { key: 'keep.countsRoughAmount', params: { kind: kindWord(rough.kind), amount: money(rough.amount) } } : { key: 'keep.countsRough' },
            costNow: money(keepNow.costNow),
            same: pacMain.kept !== null && Math.abs(Number(pacMain.kept.amount) - Number(keepNow.costNow)) < 0.005,
            carton: keepNow.piecesPerCarton ?? null,
            reason,
            alone,
            held: keepHeldOf({ costNow: keepNow.costNow, kept: pacMain.kept, reason, busy: keeping }),
            busy: keeping,
            problem: keepProblem,
          }
        : null,
    sheets: sheets.model,
    // owr-s4-14c (SP-15; cost.js:90): "One minute costs € a to € b on this route · efficiency x % · overhead y % on the work." owr-s4-15c
    // (SP-15 b): the overhead from the live cost's own lines — ONE read with the sheet's Overhead line (not read: no overhead words).
    rates: rateRows && routeSteps ? routeRatesWordsOf({ routeDepartments: [...new Set(routeSteps.flatMap((step) => (step.department ? [step.department.id] : [])))], rows: deptRatesOf(looks, rateRows), overhead: overheadNow }, (amount) => money(amount)) : null,
    kept: {
      state: !versionList || versionList.status === 'idle' || versionList.status === 'loading' ? 'reading' : versionList.status === 'error' ? 'failed' : 'ready',
      answer: keptAnswerOf(keptNow, money, day, rough, keptCount), // owr-s4-11 (bug); owr-s4-20b: the line on top reads the same count
      rough: roughRowOf(rough, keptNow), // owr-s4-6 (C11)
      rows: versionRows ? keptRowsOf(versionRows, keptRecords, keptNow) : [],
      waiting: versionRows ? waitingOf(versionRows) : [],
      money,
      day,
      log: model.grains.cost ? keptLogOf(logRead, locale) : null, // owr-s5-f5 (row 11)
    },
    other: model.grains.cost
      ? {
          state: otherRead.status,
          rows: otherRows,
          change: can('costing.sheets.manage'),
          draft: otherDraft,
          busy: otherBusy,
          problem: otherProblem,
          money,
        }
      : null,
  }

  return (
    <CostPageView
      model={pageModel}
      actions={{
        onLeather: setChip, // owr-s4-6 (C9)
        onKeepReason: (text: string) => {
          setReason(text)
          setKeepProblem(null)
        },
        onKeep: () => void keep(),
        onRetryNow: () => actions?.onReload?.(),
        onRetryPrice: again,
        onWhatIf: setInput,
        onWhatIfClear: () => setInput(NO_INPUT),
        other: otherActions,
        sheets: sheets.actions,
      }}
      ratesDoor={
        <RatesDoor
          companyId={companyId}
          // owr-s4-6 (C10; S4 lead answer 5): the product's main leather is the reference of the leathers' % (0 %). owr-s4-20b (look round
          // 4 SP-13 a): by the ONE main-material rule (the leathers read's `mainMaterial`), never a second rule of this tab.
          reference={referenceLeatherOf(leathersView, bomItems ?? [])}
          // owr-s4-15c (SP-13): from a product — no reference here means the product has no main leather yet (its own words).
          fromProduct
          // owr-f1-b (owr-s4-15c open 2): the same overhead fact as the rates card — the Overhead field says when a rule is in force.
          overhead={overheadNow}
          onSaved={() => {
            again()
            // The table counts with the new rates at once, as the line above it does.
            sheets.actions.steps?.onRetry?.()
            actions?.onReload?.()
          }}
        />
      }
      detail={detail}
    />
  )
}

/** owr-s4-15c (SP-15 e): the "By size" card's model from the live cost; null: not read, or the cost is the same in every size. */
function sizeCards(view: ComponentsView | null, baseSize: string | null, money: (amount: string | null | undefined) => string): CostPageModel['sizes'] {
  const costs = view ? sizeCostsOf(view, baseSize, (amount) => money(amount)) : null
  return costs ? { ...costs, money } : null
}
