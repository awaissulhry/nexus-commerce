'use client'

import { useEffect, useState } from 'react'
import { hostAnyway, type AnywayAsk } from '../ask-anyway'
import { useWindowWords } from '../words'
import { DoItAnywayWindow } from './DoItAnywayWindow'

/** The one "Do it anyway" window of the office's shell: what `withAnyway` asks (../ask-anyway.ts), one question after the other. */
export function AnywayHost() {
  const t = useWindowWords()
  const [asks, setAsks] = useState<readonly AnywayAsk[]>([])
  useEffect(() => hostAnyway((ask) => setAsks((now) => [...now, ask])), [])
  const ask = asks[0]
  const answered = (say: AnywayAsk['answer'], override: Parameters<AnywayAsk['answer']>[0]) => {
    setAsks((now) => now.slice(1))
    say(override)
  }
  return <DoItAnywayWindow open={ask !== undefined} onClose={() => ask && answered(ask.answer, null)} warnings={ask?.warnings ?? []} act={{ words: t('override.act'), run: (override) => ask && answered(ask.answer, override) }} />
}
