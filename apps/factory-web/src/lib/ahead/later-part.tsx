'use client'

import { createContext, Suspense, useCallback, useContext, useEffect, useState, type ComponentType, type ReactElement } from 'react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../i18n/provider'
import { WordsAround } from '../i18n/words-around'
import { PART_GONE } from '../new-version/watch'

/**
 * A part of a page whose program comes after the page (a table in another tab), fetched ahead when the page stands (use-later.ts). React's `lazy` and
 * Next's `dynamic` keep a program that did not come as missing for as long as the tab lives, and the whole page becomes the problem page. Here the page
 * and what is typed in it stay: the part says that it did not come, and asks again at a press or when the network is back.
 *
 * It waits for itself only: a part that asks for a list of words while it is drawn (lib/i18n/word-lists.browser.ts) holds up the nearest `Suspense`. Without one
 * of its own here that was the page's, and the whole page, open already, went away for as long as the words took.
 *
 * `waiting`: what stands in its place until then, as wide and as high as the part will be. The server draws that too.
 * `place`: the frame around it, where the part has one of its own (an open chat): what is said when it does not come is said in there too.
 * `quiet`: a part that nobody misses (a hint): nothing is said when it does not come.
 */
export function laterPart<P extends object>(
  load: () => Promise<ComponentType<P>>,
  waiting: (props: P) => ReactElement | null,
  { place = (_props, inside) => inside, quiet = false }: { readonly place?: (props: P, inside: ReactElement | null) => ReactElement | null; readonly quiet?: boolean } = {},
): { readonly Part: ComponentType<P>; readonly bring: () => Promise<unknown> } {
  let here: ComponentType<P> | null = null
  const bring = () => load().then((part) => (here = part))
  function Part(props: P): ReactElement | null {
    const [Come, setCome] = useState<ComponentType<P> | null>(() => here)
    const [missed, setMissed] = useState(false)
    const ask = useCallback(() => {
      setMissed(false)
      void bring().then(
        (part) => setCome(() => part),
        () => setMissed(true),
      )
    }, [])
    useEffect(() => {
      if (!here) ask()
      else setCome(() => here)
    }, [ask])
    useEffect(() => {
      if (!missed) return
      window.addEventListener('online', ask)
      return () => window.removeEventListener('online', ask)
    }, [missed, ask])
    const says = useContext(SaysMissed)
    useEffect(() => {
      if (!says || !missed) return
      says({ again: ask })
      return () => says(null)
    }, [says, missed, ask])
    if (Come)
      return (
        <Suspense fallback={place(props, waiting(props))}>
          <WordsAround.Provider value={false}>
            <Come {...props} />
          </WordsAround.Provider>
        </Suspense>
      )
    return place(props, missed && !quiet && !says ? <DidNotCome onAgain={ask} /> : waiting(props))
  }
  return { Part, bring }
}

/** Around a part that nobody sees (the conversation that shows a file over the page): who put it there hears that it did not come, and says it. */
export const SaysMissed = createContext<((missed: { readonly again: () => void } | null) => void) | null>(null)

/** A program did not come: the page stays, and this part asks again. `onAway`: the person needs it no more. */
export function DidNotCome({ onAgain, onAway }: { readonly onAgain: () => void; readonly onAway?: (() => void) | undefined }) {
  const t = useT('shell')
  // After a new version the file is gone for good: the page then says that there is a new one.
  useEffect(() => void window.dispatchEvent(new Event(PART_GONE)), [])
  return (
    <Banner tone="warning" title={t('laterPart.title')} {...(onAway ? { onDismiss: onAway } : {})} action={<Button onClick={onAgain}>{t('problem.retry')}</Button>}>
      {t('laterPart.body')}
    </Banner>
  )
}
