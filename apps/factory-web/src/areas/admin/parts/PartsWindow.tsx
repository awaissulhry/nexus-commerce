'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { Part } from '@nexus/factory-domain/org/parts'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { choosePart, readParts, type PartFact, type PartList } from './api'
import { NS, PartsWindowView } from './view/PartsWindowView'

/**
 * "Parts we use" of the company the person works in. A switch is saved at once and has its Undo, which puts back exactly what was before
 * (also "nobody chose"). The session is asked again after each, so what is shown follows without signing in anew.
 */
export function PartsWindow(props: { readonly onClose: () => void }) {
  return (
    <WithMessages namespaces={[NS]}>
      <Window {...props} />
    </WithMessages>
  )
}

function Window({ onClose }: { readonly onClose: () => void }) {
  const t = useT(NS)
  const api = useOfficeApi()
  const router = useRouter()
  const session = useOfficeSession()
  const { doneWithUndo } = useUndo()
  const companyId = session.company?.id ?? null
  const [list, setList] = useState<PartList | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<Part | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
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
  const change = async (fact: PartFact, on: boolean) => {
    if (!companyId || busy) return
    setBusy(fact.part)
    setProblem(null)
    try {
      const answer = await choosePart(api, companyId, fact.part, { on, version: fact.version }, newIdempotencyKey())
      put(answer.part)
      router.refresh()
      doneWithUndo({
        message: t(on ? 'said.on' : 'said.off', { part: t(`part.${fact.part}`) }),
        undo: async (key) => put((await choosePart(api, companyId, fact.part, { on: answer.before, version: answer.part.version }, key)).part),
        undone: t('said.back', { part: t(`part.${fact.part}`) }),
        onAnswer: () => router.refresh(),
      })
    } catch (error) {
      setProblem(isApiError(error) && error.kind === 'conflict' ? 'wrong.changed' : 'wrong.other')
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
      }}
      actions={{ onClose, onRetry: () => void read(), onSwitch: (fact, on) => void change(fact, on) }}
    />
  )
}
