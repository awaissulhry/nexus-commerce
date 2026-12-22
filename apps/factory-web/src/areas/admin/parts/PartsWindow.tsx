'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { Part } from '@nexus/factory-domain/org/parts'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { WithMessages } from '../../../record-panels/i18n'
import { choosePart, readParts, type PartFact, type PartList } from './api'
import { NS, PartsWindowView } from './view/PartsWindowView'

/**
 * "Parts we use" of the company the person works in. A switch is saved at once and has its Undo in its own row (a message at the foot of the
 * page cannot be pressed while a window is open); it puts back exactly what was before (also "nobody chose"). The session is asked again after each, so what is shown follows without signing in anew.
 */
export function PartsWindow(props: { readonly onClose: () => void }) {
  return (
    <WithMessages namespaces={[NS]}>
      <Window {...props} />
    </WithMessages>
  )
}

function Window({ onClose }: { readonly onClose: () => void }) {
  const api = useOfficeApi()
  const router = useRouter()
  const session = useOfficeSession()
  const companyId = session.company?.id ?? null
  const [list, setList] = useState<PartList | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<Part | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [last, setLast] = useState<{ readonly part: Part; readonly before: boolean | null; readonly version: number; readonly key: string } | null>(null)
  const [said, setSaid] = useState<{ readonly key: string; readonly part: Part } | null>(null)
  const read = useCallback(async () => {
    if (!companyId) return
    try {
      setList(await readParts(api, companyId))
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [api, companyId])
  useEffect(() => void read(), [read])

  const put = (fact: PartFact) => setList((current) => current && { ...current, parts: current.parts.map((row) => (row.part === fact.part ? fact : row)) })
  /** One press: what is asked for is saved, and what was before stands ready for the Undo of that row. */
  const save = async (part: Part, ask: { readonly on: boolean | null; readonly version: number }, key: string, undoing: boolean) => {
    if (!companyId || busy) return
    setBusy(part)
    setProblem(null)
    try {
      const answer = await choosePart(api, companyId, part, ask, key)
      put(answer.part)
      setLast(undoing ? null : { part, before: answer.before, version: answer.part.version, key: newIdempotencyKey() })
      setSaid({ key: undoing ? 'said.back' : answer.part.on ? 'said.on' : 'said.off', part })
      router.refresh()
    } catch (error) {
      setProblem(isApiError(error) && error.kind === 'conflict' ? 'wrong.changed' : 'wrong.other')
      // No answer: the Undo stays, and the same press again is the same act. A no: something newer stands there.
      if (!isApiError(error) || error.kind !== 'unavailable') setLast(null)
      void read()
    } finally {
      setBusy(null)
    }
  }

  return (
    <PartsWindowView
      model={{
        state: failed ? 'failed' : list === null ? 'loading' : 'ready',
        company: session.companies.length > 1 ? (session.company?.name ?? null) : null,
        parts: list?.parts ?? [],
        mayChange: list?.mayChange ?? false,
        busy,
        problem,
        undo: last?.part ?? null,
        said,
      }}
      actions={{ onClose, onRetry: () => void read(), onSwitch: (fact, on) => void save(fact.part, { on, version: fact.version }, newIdempotencyKey(), false), onUndo: () => last && void save(last.part, { on: last.before, version: last.version }, last.key, true) }}
    />
  )
}
