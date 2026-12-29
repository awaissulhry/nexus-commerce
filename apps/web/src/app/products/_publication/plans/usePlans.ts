/**
 * Publish on a day — the plans of the business, or of one product, as the server has them now. Read when the page opens, after each press,
 * when a publish gets its answer, and each minute while one of them waits for its hour.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { publicationRequest } from '../dialog/request'
import { isOpen, type PlansAnswer } from './plannedModel'

export interface Plans { state: 'loading' | 'failed' | 'ready'; answer: PlansAnswer | null; error: string | null; reload(): Promise<void> }

export function usePlans(productId?: string): Plans {
  const [answer, setAnswer] = useState<PlansAnswer | null>(null)
  const [error, setError] = useState<string | null>(null)
  const turn = useRef(0)
  const path = `/api/publish-plans${productId ? `?productId=${encodeURIComponent(productId)}` : ''}`
  const reload = useCallback(async () => {
    const mine = ++turn.current
    try {
      const read = await publicationRequest<PlansAnswer>(path, 'GET')
      if (mine === turn.current) { setAnswer(read); setError(null) }
    } catch (e) { if (mine === turn.current) setError(e instanceof Error ? e.message : String(e)) }
  }, [path])
  useEffect(() => { setAnswer(null); setError(null); void reload(); return () => { turn.current += 1 } }, [reload])
  useInvalidationChannel('publication.status_changed', () => { if (answer?.plans.length) void reload() })
  const waits = !!answer?.plans.some(plan => isOpen(plan) || (plan.status === 'SENT' && !plan.result))
  useEffect(() => {
    if (!waits) return
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void reload() }, 60_000)
    return () => clearInterval(timer)
  }, [waits, reload])
  // A read that failed after a good one keeps the good one on the page.
  return { state: answer ? 'ready' : error ? 'failed' : 'loading', answer, error, reload }
}
