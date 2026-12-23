import { useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../../../../lib/api/client'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { linkReturnLine, listReturnable, sayProtective, type ReturnableLine, type Rma } from '../api'
import { garmentOf, refusalOf, type Words } from '../model'
import type { WhichModel } from '../view-model'

/**
 * Which garment is a free row? The record's part that reads what the customer got (only while a row asks and the person may answer) and
 * sends the answer: the garment itself (the row is linked, once), or whether it is a protective one. One answer at a time.
 */
export function useWhichGarment({ api, rma, may, latest, onAnswer, onRefused, onDone }: {
  readonly api: ApiClient
  readonly rma: Rma | null
  readonly may: boolean
  readonly latest: () => Rma | null
  readonly onAnswer: (next: Rma) => void
  readonly onRefused: () => void
  readonly onDone: (words: Words) => void
}) {
  const [returnable, setReturnable] = useState<readonly ReturnableLine[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [refused, setRefused] = useState<WhichModel['refused']>(null)
  const sending = useRef(false)
  const asks = may && !!rma?.lines.some((line) => line.asksWhich && line.kind === 'FREE')
  const companyId = rma?.companyId
  const partyId = rma?.partyId
  const version = rma?.version

  useEffect(() => {
    if (!asks || !companyId || !partyId) return
    const controller = new AbortController()
    setProblem(null)
    listReturnable(api, { companyId, partyId }, controller.signal)
      .then((answer) => setReturnable(answer.lines))
      .catch(() => controller.signal.aborted || setProblem('which.failed'))
    return () => controller.abort()
  }, [api, asks, companyId, partyId, version, round])

  const send = async (lineId: string, work: (current: Rma) => Promise<{ readonly next: Rma; readonly words: Words }>) => {
    const current = latest()
    if (!current || sending.current) return
    sending.current = true
    setBusy(lineId)
    setRefused(null)
    try {
      const { next, words } = await work(current)
      onAnswer(next)
      onDone(words)
    } catch (error) {
      setRefused({ lineId, words: refusalOf(error) })
      onRefused()
    } finally {
      sending.current = false
      setBusy(null)
    }
  }

  const model: WhichModel = { returnable, problem, busy, refused }
  return {
    model,
    onWhichAgain: () => setRound((now) => now + 1),
    onWhichGarment: (lineId: string, sold: ReturnableLine) =>
      void send(lineId, async (current) => {
        const next = await linkReturnLine(api, current, lineId, sold, newIdempotencyKey())
        const line = next.lines.find((entry) => entry.id === lineId)
        return { next, words: { key: 'which.done.linked', params: { seq: line?.seq ?? 0, garment: (line && garmentOf(line)) || sold.description } } }
      }),
    onProtective: (lineId: string, protective: boolean | null, reason?: string) =>
      void send(lineId, async (current) => {
        const answer = await sayProtective(api, current, lineId, protective, reason?.trim() || null, newIdempotencyKey())
        const seq = answer.return.lines.find((entry) => entry.id === lineId)?.seq ?? 0
        const key = protective === null ? 'which.done.back' : !protective ? 'which.done.no' : answer.registerEntries.length > 0 ? 'which.done.yesRegister' : 'which.done.yes'
        return { next: answer.return, words: { key, params: { seq } } }
      }),
  }
}
