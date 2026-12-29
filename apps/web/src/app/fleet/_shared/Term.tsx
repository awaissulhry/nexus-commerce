'use client'

/**
 * A word of the fleet with its meaning: the dotted word, and the hint of the design system with the glossary's text.
 *
 * The ads pages draw the same glossary with a box of their own (`glossary.tsx`). On these pages that box was cut by the table, the
 * card or the edge of the window it stood in, and its words were dark on dark. The design system's hint stands above everything,
 * inside the window, and Esc takes it away. A finger cannot hover: there the hint comes with a tap on the word.
 */
import { useSyncExternalStore, type ReactNode } from 'react'
import { GLOSSARY } from '@/app/marketing/ads/rules-automation/fleet/glossary'
import { InfoTip } from '@/design-system/primitives/InfoTip'
import { Tooltip } from '@/design-system/primitives/Tooltip'

const FINGER = '(hover: none)'
const onChange = (hear: () => void) => { const media = window.matchMedia(FINGER); media.addEventListener('change', hear); return () => media.removeEventListener('change', hear) }
const useFinger = () => useSyncExternalStore(onChange, () => window.matchMedia(FINGER).matches, () => false)

export function Term({ k, children }: { k: keyof typeof GLOSSARY & string; children: ReactNode }) {
  const entry = GLOSSARY[k], finger = useFinger()
  if (!entry) return <>{children}</>
  const word = <span className="acr-term" tabIndex={0}>{children}</span>
  return finger ? <InfoTip tip={`${entry.title}: ${entry.body}`}>{word}</InfoTip> : <Tooltip portal label={<><strong>{entry.title}</strong><br />{entry.body}</>}>{word}</Tooltip>
}
