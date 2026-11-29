'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { useOfficeApi } from '../../../lib/session/context'
import { WithMessages } from '../../../record-panels/i18n'
import { useCoalesced, useLive } from '../_shared/hooks'
import { countOnBehalf, readBehalf, readChain, readLines, type Chain, type ChainBehalf, type ChainLine } from './api'
import { CHAINS_NAMESPACES, countBody, countedPhrase, countHeld, countProblem, selectionOf, whoOf, type ChainSel } from './model'
import { ChainsView, type ChainsModel } from './view/ChainsView'

/**
 * owb-fl9 step 3 — `/w/<company>/production/chains`: the chains, the first one open; its lots × steps read again when the floor reports
 * (a burst of scans is one read).
 * owb-fl-lm16 (look row 30; P/lines.js chainSelBar): with each chain it reads who a count may name; an answer means the person may count
 * there (any failure, a 403 first: the cells stay read-only). A tapped cell opens its bar; "+12 (a bundle)" or "All done" is ONE send
 * with its own idempotency key, then the chain is read again; what it said stays under the bar.
 */
export function ChainsPage() {
  return (
    <WithMessages namespaces={CHAINS_NAMESPACES}>
      <Container />
    </WithMessages>
  )
}

const problemKey = (error: unknown) => (isApiError(error) && error.kind === 'forbidden' ? 'error.forbidden' : 'error.read')

function Container() {
  const api = useOfficeApi()
  const [lines, setLines] = useState<readonly ChainLine[]>([])
  const [lineId, setLineId] = useState<string | null>(null)
  const [chain, setChain] = useState<Chain | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [problem, setProblem] = useState<string | null>(null)
  const [behalf, setBehalf] = useState<ChainBehalf | null>(null)
  const [sel, setSel] = useState<ChainSel | null>(null)
  const [who, setWho] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<ChainsModel['note']>(null)
  const sending = useRef(false)

  const loadLines = useCallback(() => {
    setState('loading')
    readLines(api)
      .then((answer) => {
        setLines(answer.lines)
        setLineId((now) => now ?? answer.lines[0]?.id ?? null)
        if (answer.lines.length === 0) setState('ready')
      })
      .catch((error: unknown) => {
        setState('failed')
        setProblem(problemKey(error))
      })
  }, [api])

  const loadChain = useCallback(() => {
    if (!lineId) return
    readChain(api, lineId)
      .then((answer) => {
        setChain(answer)
        setState('ready')
        setProblem(null)
      })
      .catch((error: unknown) => {
        setState('failed')
        setProblem(problemKey(error))
      })
  }, [api, lineId])

  useEffect(() => loadLines(), [loadLines])
  useEffect(() => loadChain(), [loadChain])

  // owb-fl-lm16: who a count may name on this chain; no answer (no right at its site, or any failure): no tap.
  useEffect(() => {
    setBehalf(null)
    if (!lineId) return
    const abort = new AbortController()
    readBehalf(api, lineId, abort.signal)
      .then((answer) => setBehalf(answer))
      .catch(() => (abort.signal.aborted ? undefined : setBehalf(null)))
    return () => abort.abort()
  }, [api, lineId])

  const count = async (all: boolean) => {
    if (!lineId || !chain || !behalf || !sel || sending.current) return
    const pick = whoOf(behalf, who)
    if (countHeld(behalf, pick, selectionOf(chain, sel), false) || !pick) return
    sending.current = true
    setBusy(true)
    setNote(null)
    try {
      const answer = await countOnBehalf(api, countBody(lineId, sel, behalf, pick, all, newIdempotencyKey()))
      const said = countedPhrase(answer)
      setNote({ tone: answer.stopped ? 'warning' : 'success', ...said })
    } catch (error) {
      setNote({ tone: 'danger', said: countProblem(error), why: null })
    } finally {
      sending.current = false
      setBusy(false)
      loadChain()
    }
  }

  const reread = useCoalesced(loadChain, 1500)
  useLive((change) => (change.type.startsWith('production.') ? reread() : undefined), loadChain)

  return (
    <ChainsView
      model={{ lines, lineId, chain, state, problem, behalf, sel, who, busy, note }}
      onLine={(id) => {
        setChain(null)
        setSel(null)
        setWho(null)
        setNote(null)
        setLineId(id || null)
      }}
      count={{
        onCell: (next) => {
          setSel(next)
          setNote(null)
        },
        onWho: (id) => setWho(id || null),
        onCount: (all) => void count(all),
      }}
      onRetry={() => (lineId ? loadChain() : loadLines())}
    />
  )
}
