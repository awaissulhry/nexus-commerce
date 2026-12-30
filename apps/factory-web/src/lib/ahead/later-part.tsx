'use client'

import { useCallback, useEffect, useState, type ComponentType, type ReactElement } from 'react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../i18n/provider'
import { PART_GONE } from '../new-version/watch'

/**
 * A part of a page whose program comes after the page (a table in another tab), fetched ahead when the page stands (use-later.ts). React's `lazy` and
 * Next's `dynamic` keep a program that did not come as missing for as long as the tab lives, and the whole page becomes the problem page. Here the page
 * and what is typed in it stay: the part says that it did not come, and asks again at a press or when the network is back.
 *
 * `quiet`: a part that nobody misses (a hint): nothing is said when it does not come.
 * `waiting`: what stands in its place until then, as wide and as high as the part will be. The server draws that too.
 */
export function laterPart<P extends object>(load: () => Promise<ComponentType<P>>, waiting: (props: P) => ReactElement | null, quiet = false): { readonly Part: ComponentType<P>; readonly bring: () => Promise<unknown> } {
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
    if (Come) return <Come {...props} />
    return missed && !quiet ? <DidNotCome onAgain={ask} /> : waiting(props)
  }
  return { Part, bring }
}

/** A program did not come: the page stays, and this part asks again. */
export function DidNotCome({ onAgain }: { readonly onAgain: () => void }) {
  const t = useT('shell')
  // After a new version the file is gone for good: the page then says that there is a new one.
  useEffect(() => void window.dispatchEvent(new Event(PART_GONE)), [])
  return (
    <Banner tone="warning" title={t('laterPart.title')} action={<Button onClick={onAgain}>{t('problem.retry')}</Button>}>
      {t('laterPart.body')}
    </Banner>
  )
}
