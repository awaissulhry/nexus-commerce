'use client'

import { useEffect } from 'react'
import { mayLoadAgain, partIsGone } from './_outside/newVersion'
import { Stopped } from './_outside/NotHere'

/** A page that threw. `reset` draws it again. When a release took a part of an open page away, the page is loaded again, once by itself. */
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const gone = partIsGone(error)
  useEffect(() => {
    if (gone && mayLoadAgain()) { window.location.reload(); return }
    console.error('[app/error]', error)
  }, [error, gone])
  return <Stopped message={error.message} digest={error.digest} renewed={gone} again={gone ? () => window.location.reload() : reset} />
}
