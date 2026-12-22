'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { newIdempotencyKey } from '../../lib/api/client'
import { useOfficeApi, useOfficeSession } from '../../lib/session/context'
import { companyPrefix } from '../../lib/session/session'
import { WithMessages } from '../i18n'
import { fillUsualMeasures, makeStandardLabel, readLabelPlan, type LabelPlan } from './api'
import { askLines, askRightsOf, chosenLanguages, labelProblems, labelsHref, mayMakeLabel, missingKeys, STANDARD_LABEL_NS } from './model'
import { StandardLabelView } from './view/StandardLabelView'

/**
 * "Make the standard label" for ONE product, on the page that stopped for it. Before the press it says in which languages it prints and
 * everything its print and its release will ask, each with its button, so that no second stop waits behind the first. One press makes the
 * label from the product's own facts (maker, fibres; size, class and number come at each print), and those of the order's other products
 * that have none (`orderId`); then the page goes on (`onMade`: it reads again). What a label may not go without is named, with the way to it.
 */
export function StandardLabelAct({ styleId, orderId = null, onMade }: { readonly styleId: string; readonly orderId?: string | null; readonly onMade: () => void }) {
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
      await makeStandardLabel(api, { styleId, ...(companyId ? { companyId } : {}), ...(orderId ? { orderId } : {}), ...(languages ? { languages } : {}) }, key.current)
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
  return (
    <WithMessages namespaces={[STANDARD_LABEL_NS]}>
      <StandardLabelView
        model={{
          may,
          busy,
          problems: problems ?? missingKeys(plan?.missing ?? []),
          href: labelsHref(prefix, styleId),
          languages: plan?.languages ?? null,
          extra,
          asks: plan ? askLines(plan.asks, prefix, styleId, askRightsOf(session.permissions)) : [],
          products: 1 + (plan?.others.length ?? 0),
          fillFailed,
        }}
        onMake={() => void make()}
        onFill={(scaleId) => void fill(scaleId)}
        onExtra={(language, on) => setExtra((now) => new Set(on ? [...now, language] : [...now].filter((one) => one !== language)))}
      />
    </WithMessages>
  )
}
