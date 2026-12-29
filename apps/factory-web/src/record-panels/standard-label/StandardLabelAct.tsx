'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../lib/api/client'
import { useT } from '../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../lib/session/context'
import { companyPrefix } from '../../lib/session/session'
import { WithMessages } from '../i18n'
import { fillUsualMeasures, makeStandardLabel, readLabelPlan, type LabelAsk, type LabelPlan } from './api'
import { askLines, askRightsOf, chosenLanguages, labelProblems, labelsHref, makerDoor, mayMakeLabel, missingKeys, pressSaid, STANDARD_LABEL_NS } from './model'
import { StandardLabelView } from './view/StandardLabelView'

/**
 * "Make the standard label" for ONE product, on the page that stopped for it. Before the press it says in which languages it prints and
 * everything its print and its release will ask, each with its button, so that no second stop waits behind the first. One press makes the
 * label from the product's own facts (maker, fibres; size, class and number come at each print), and those of the order's other products
 * that have none (`orderId`); then the page goes on (`onMade`: it reads again), and a short message says for how many products there is a
 * label now, and which have none yet and why. What a label may not go without is named, with the way to it.
 */
export function StandardLabelAct(props: ActProps) {
  return (
    <WithMessages namespaces={[STANDARD_LABEL_NS]}>
      <Act {...props} />
    </WithMessages>
  )
}

interface ActProps {
  readonly styleId: string
  readonly orderId?: string | null
  /** What the page says itself, so that nothing is said twice. */
  readonly said?: readonly LabelAsk['kind'][]
  /** The page's own line for the missing label: the act then draws lines of the page's list, that one first, not a panel in a line. */
  readonly line?: ReactNode
  readonly onMade: () => void
}

function Act({ styleId, orderId = null, said = [], line, onMade }: ActProps) {
  const t = useT(STANDARD_LABEL_NS)
  const { toast } = useToast()
  const api = useOfficeApi()
  const session = useOfficeSession()
  const may = mayMakeLabel(session.permissions)
  const [plan, setPlan] = useState<LabelPlan | null>(null)
  const [extra, setExtra] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [problems, setProblems] = useState<readonly string[] | null>(null)
  const [fillFailed, setFillFailed] = useState(false)
  const key = useRef<string | null>(null)
  const companyId = session.company?.id
  const prefix = companyPrefix(session.company?.code ?? '')

  const read = useCallback(
    async (signal?: AbortSignal) => {
      if (!may) return
      // Without the plan the button still works: the server makes the same.
      await readLabelPlan(api, { styleId, ...(companyId ? { companyId } : {}), ...(orderId ? { orderId } : {}) }, signal).then(setPlan, () => undefined)
    },
    [api, may, styleId, companyId, orderId],
  )
  useEffect(() => {
    const abort = new AbortController()
    void read(abort.signal)
    return () => abort.abort()
  }, [read])

  const make = async () => {
    if (busy) return
    setBusy(true)
    setProblems(null)
    key.current ??= newIdempotencyKey()
    const languages = chosenLanguages(plan, extra)
    try {
      const done = pressSaid(await makeStandardLabel(api, { styleId, ...(companyId ? { companyId } : {}), ...(orderId ? { orderId } : {}), ...(languages ? { languages } : {}) }, key.current))
      // One product that has its label now shows it by itself: the page goes on.
      if (done.count + done.open.length > 1) toast([t('said.made', { count: done.count }), ...done.open.map((one) => t('said.open', { name: one.name, why: one.why.map((key) => t(`problem.${key}`)).join(' ') }))].join(' '), done.open.length > 0 ? 'warning' : 'success', done.open.length > 0 ? { duration: 12_000 } : undefined)
      onMade()
    } catch (error) {
      setProblems(labelProblems(error))
    } finally {
      key.current = null
      setBusy(false)
    }
  }
  const fill = async (scaleId: string) => {
    if (busy) return
    setBusy(true)
    setFillFailed(false)
    try {
      await fillUsualMeasures(api, scaleId, newIdempotencyKey())
      await read()
    } catch {
      setFillFailed(true)
    } finally {
      setBusy(false)
    }
  }
  const missing = problems ?? missingKeys(plan?.missing ?? [])
  return (
    <StandardLabelView
      model={{
        may,
        busy,
        problems: missing,
        door: makerDoor(missing, plan?.maker, prefix, session.permissions) ?? { key: 'open', href: labelsHref(prefix, styleId) },
        languages: plan?.languages ?? null,
        extra,
        asks: plan ? askLines(plan.asks.filter((ask) => !said.includes(ask.kind)), prefix, styleId, askRightsOf(session.permissions)) : [],
        products: 1 + (plan?.others.length ?? 0),
        fillFailed,
        line,
      }}
      onMake={() => void make()}
      onFill={(scaleId) => void fill(scaleId)}
      onExtra={(language, on) => setExtra((now) => new Set(on ? [...now, language] : [...now].filter((one) => one !== language)))}
    />
  )
}
