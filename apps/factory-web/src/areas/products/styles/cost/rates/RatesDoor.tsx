'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { useToast } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import type { ApiClient } from '../../../../../lib/api/client'
import type { DepartmentAnswer } from '../../../../../lib/department/model'
import { wantDepartments } from '../../../../../lib/department/use-departments'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import { moneyText } from '../../model'
import { countStyles } from '../../api'
import { listMaterials, type MaterialRow } from '../../../materials/api'
import { deptLooksOf } from '../../routing/route/model'
import { useOfficeReach } from '../../routing/route/office'
import { overheadRuleInForce, overheadWordsOf, problemKeyOf, refusalOf, type OverheadFacts, type Words } from '../now/model'
import type { ReferenceLeather } from '../now/route-lines'
import { createRate, readRates, readSettings, saveSettings, updateRate, type CostingSettings, type RateRow } from './api'
import { deptRatesOf, draftOf, draftProblems, effHiddenOf, effToday, leatherPercentsOf, mayChangeRates, overheadHiddenOf, rateInUse, rateDayOf, ratesHeldOf, ratesPressOf, writesOf, type RatesDraft } from './model'
import { RatesWindow, type RatesWindowModel } from './view/RatesWindow'

/**
 * owb-pd5b step 5.4 (S4) — "The factory's rates…": a button and its ONE window, from the Cost tab and from Products › Settings ›
 * Costing defaults (the same window, the same right). It reads on open (the departments, the rates, the overhead, the leathers with
 * their prices), saves only what changed (a department rate: PATCH its own or POST one with `departmentId`; the overhead in a settings
 * write), then closes and tells the host (`onSaved`: the cost now moves). owr-s4-6: the switch "One person may keep a cost" is on
 * Products › Settings › Costing (C8); the leathers say their "% more than" the product's main leather, read only (C10). Outside the
 * office (the design index, a test's render) it draws nothing.
 */

export interface RatesDoorProps {
  /** The company whose rates are read and written (the style's, else the page's). */
  readonly companyId: string | null
  /** After a save: the cost now of every product moved. */
  readonly onSaved?: () => void
  /**
   * owr-s4-6 (C10): the product's main leather, the reference of the leathers' % — absent: no product (Settings). owr-s4-20b (look round 4
   * SP-13 a): the ONE main-material rule's leather (now/route-lines referenceLeatherOf: its material and its name); null: the product has
   * no main leather; undefined from a product: its leathers are not read (yet) — the window says nothing of it.
   */
  readonly reference?: ReferenceLeather | null
  /** owr-s4-15c (SP-13): opened from a product's Cost tab — a null `reference` then means the product has no main leather yet. */
  readonly fromProduct?: boolean
  /**
   * owr-f1-b (owr-s4-15c open 2): the overhead the product's live cost counts (now/model overheadOf — the rates card's own fact). While a
   * rule is in force the Overhead field says so. Absent (Settings; the live cost not read): nothing is said.
   */
  readonly overhead?: OverheadFacts | null
}

export function RatesDoor({ companyId, onSaved, reference, fromProduct = false, overhead }: RatesDoorProps): ReactElement | null {
  const { api, can } = useOfficeReach()
  if (!api) return null
  return (
    <WithMessages namespaces={['products-cost']}>
      <Door api={api} change={mayChangeRates(can)} companyId={companyId} onSaved={onSaved} reference={reference} fromProduct={fromProduct} overhead={overhead} />
    </WithMessages>
  )
}

type Loaded = { status: 'reading' } | { status: 'failed'; problem: string } | { status: 'ready'; departments: readonly DepartmentAnswer[]; rates: RateRow[]; settings: CostingSettings; leathers: readonly MaterialRow[]; products: number | null }

function Door({ api, change, companyId, onSaved, reference, fromProduct, overhead }: { api: ApiClient; change: boolean; companyId: string | null; onSaved?: () => void; reference: ReferenceLeather | null | undefined; fromProduct: boolean; overhead?: OverheadFacts | null }): ReactElement {
  const t = useT('products-cost')
  const locale = useLocale()
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState<Loaded>({ status: 'reading' })
  const [draft, setDraft] = useState<RatesDraft>({ cpm: {}, eff: '', overhead: '', oneKeeper: false, reason: '' })
  const [busy, setBusy] = useState(false)
  const [saveProblem, setSaveProblem] = useState<Words | null>(null)
  const [round, setRound] = useState(0)
  /** The draft starts from what is saved when the window opens; a read again after a refusal keeps what is typed. */
  const fresh = useRef(true)

  const read = useCallback(
    async (signal: AbortSignal) => {
      setLoaded({ status: 'reading' })
      try {
        const [departments, rates, settings, leathers, products] = await Promise.all([
          wantDepartments(api),
          readRates(api, companyId, signal),
          readSettings(api, companyId, signal),
          // owr-s4-6 (C10): the leathers with their own price per unit (the cost grain), for the read-only %.
          listMaterials(api, { kind: ['LEATHER'], status: 'ACTIVE', limit: 50 }).then((page) => page.materials, () => [] as MaterialRow[]),
          // owb-pd-lm6: "A change moves the cost now of N products" (the open products; unknown: the words say every product).
          countStyles(api, { status: 'OPEN' }).catch(() => null),
        ])
        setLoaded({ status: 'ready', departments, rates, settings, leathers, products })
        if (fresh.current) {
          setDraft(draftOf(settings, deptRatesOf(deptLooksOf(departments, locale), rates)))
          fresh.current = false
        }
      } catch (error) {
        if (!signal.aborted) setLoaded({ status: 'failed', problem: problemKeyOf(error) })
      }
    },
    [api, companyId, locale],
  )
  useEffect(() => {
    if (!open) return
    const control = new AbortController()
    void read(control.signal)
    return () => control.abort()
  }, [open, read, round])

  const looks = useMemo(() => (loaded.status === 'ready' ? deptLooksOf(loaded.departments, locale) : []), [loaded, locale])
  const rows = useMemo(() => (loaded.status === 'ready' ? deptRatesOf(looks, loaded.rates) : []), [loaded, looks])
  const settings = loaded.status === 'ready' ? loaded.settings : null
  const problems = settings ? draftProblems(rows, draft) : {}
  const today = rateDayOf() // FR-13 (R4 F5): the business day (Europe/Rome), never the UTC day
  const writes = settings ? writesOf(rows, draft, settings, companyId, today) : []
  const currency = loaded.status === 'ready' ? (loaded.rates[0]?.currency ?? 'EUR') : 'EUR'
  const money = (amount: string | null | undefined) => moneyText(amount, currency, locale)

  const save = async () => {
    if (!settings || ratesHeldOf(problems, writes, busy)) return
    // owr-s4-14c (SP-13; prototype js/cost.js:131-133): a wrong field says why and saves nothing; nothing changed closes the window.
    const press = ratesPressOf(problems, writes)
    if (press.kind === 'refused') return setSaveProblem(press.words)
    if (press.kind === 'same') {
      setOpen(false)
      setSaveProblem(null)
      toast(t('rates.noChange'))
      return
    }
    setBusy(true)
    setSaveProblem(null)
    try {
      for (const write of writes) {
        if (write.kind === 'create') await createRate(api, write.body)
        else if (write.kind === 'update') await updateRate(api, write.rate, write.body)
        else await saveSettings(api, write.body)
      }
      setOpen(false)
      onSaved?.()
    } catch (error) {
      setSaveProblem(refusalOf(error, []))
      // What was saved before the refusal stays: read again so the next Save starts from it.
      setRound((value) => value + 1)
    } finally {
      setBusy(false)
    }
  }


  // owr-s4-6 (C10): the reference leather and the other leathers' read-only % (the function's `rows` are the window's `leathers`).
  const percents = leatherPercentsOf(loaded.status === 'ready' ? loaded.leathers : [], reference)
  const model: RatesWindowModel = {
    state: loaded.status,
    problem: loaded.status === 'failed' ? loaded.problem : null,
    change,
    rows: rows.map((row) => ({ departmentId: row.departmentId, dept: row.dept, cpm: draft.cpm[row.departmentId] ?? '', saved: rateInUse(row)?.costPerMinute ?? null })),
    eff: draft.eff,
    effToday: effToday(rows),
    // owr-b-82 (money wall): the planned efficiency is not in this reader's role — the window shows none and writes no rate.
    effHidden: effHiddenOf(rows),
    products: loaded.status === 'ready' ? loaded.products : null,
    overhead: draft.overhead,
    // owr-b-81 (money wall): the overhead percent is not in this reader's role — the window shows none and sends none.
    overheadHidden: settings ? overheadHiddenOf(settings) : false,
    // owr-f1-b (owr-s4-15c open 2): a rule in force says itself under the field, in the rates card's words (the same fact).
    overheadRule: overheadRuleInForce(overhead) ? overheadWordsOf(overhead ?? null, 'card', (amount) => money(amount)) : null,
    reference: percents.reference,
    // owr-s4-15c (SP-13): from a product's Cost tab with no main leather known — never from Settings (no product at all). owr-s4-20b:
    // null = the ONE main-material rule says none; not read yet (undefined) = nothing said (`fromProduct` keeps Settings' words away).
    noMainLeather: fromProduct && reference === null,
    fromProduct,
    leathers: percents.rows,
    problems,
    held: ratesHeldOf(problems, writes, busy),
    busy,
    saveProblem,
    money,
  }

  return (
    <>
      <Button
        size="sm"
        onClick={() => {
          fresh.current = true
          setOpen(true)
        }}
      >
        <SlidersHorizontal size={13} aria-hidden /> {t('rates.open')}
      </Button>
      {open && (
        <RatesWindow
          model={model}
          actions={{
            onCpm: (departmentId, text) => setDraft((current) => ({ ...current, cpm: { ...current.cpm, [departmentId]: text } })),
            onEff: (text) => setDraft((current) => ({ ...current, eff: text })),
            onOverhead: (text) => setDraft((current) => ({ ...current, overhead: text })),
            onSave: () => void save(),
            onClose: () => {
              setOpen(false)
              setSaveProblem(null)
            },
            onRetry: () => setRound((value) => value + 1),
          }}
        />
      )}
    </>
  )
}
