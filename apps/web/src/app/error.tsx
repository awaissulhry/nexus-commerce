'use client'

import { useEffect } from 'react'
import { Stopped } from './_outside/NotHere'

/** A page that threw. `reset` draws it again. */
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('[app/error]', error)
  }, [error])
  return <Stopped message={error.message} digest={error.digest} again={reset} />
}
