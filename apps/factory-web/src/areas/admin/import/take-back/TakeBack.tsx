'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useOfficeApi } from '../../../../lib/session/context'
import { problemKey } from '../../shared/model'
import { getImport, lookTakeBack, moveTakeBack, type ImportJob, type TakeBackView } from '../api'
import { TakeBackSection } from '../view/TakeBackSection'

/**
 * "Take this import back", on the result of an import (view/TakeBackSection draws it): reads what a press takes away or brings back, and presses.
 * `onJob`: the import after a press, for the window around it. Nothing for an import that cannot be taken back.
 */
export function TakeBack({ job, onJob }: { job: ImportJob; onJob: (job: ImportJob) => void }) {
  const api = useOfficeApi()
  const [look, setLook] = useState<TakeBackView | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const shown = useRef(job.id)
  shown.current = job.id

  const read = useCallback(async () => {
    const answer = await lookTakeBack(api, job.id)
    if (shown.current === job.id) setLook(answer)
  }, [api, job.id])
  useEffect(() => {
    setLook(null)
    setProblem(null)
    if (job.canTakeBack) read().catch((error: unknown) => setProblem(problemKey(error)))
  }, [read, job.canTakeBack])

  if (!job.canTakeBack) return null
  const move = (way: 'take-back' | 'bring-back') => {
    setBusy(true)
    setProblem(null)
    moveTakeBack(api, job, way)
      .then((answer) => {
        setLook(answer.takeBack)
        onJob(answer.job)
      })
      .catch(async (error: unknown) => {
        // Somebody was here before: the import and what goes are read again, so the next press is about what is true now.
        setProblem(problemKey(error))
        const fresh = await getImport(api, job.id).catch(() => null)
        if (fresh) onJob(fresh)
        await read().catch(() => undefined)
      })
      .finally(() => setBusy(false))
  }
  return <TakeBackSection model={{ look, problem, busy }} actions={{ onTake: () => move('take-back'), onBring: () => move('bring-back'), onRetry: () => { setProblem(null); read().catch((error: unknown) => setProblem(problemKey(error))) } }} />
}
