'use client'

/** "On this page" in the "?" window: the keys that the page on the screen says it has (`lib/page-keys.ts`). */
import { Kbd } from '@/design-system/primitives'
import { withLetters } from '@/lib/list-letters'
import { useShownPageKeys } from '@/lib/page-keys'

import styles from './CommandPalette.module.css'

export function PageShortcuts() {
  const keys = withLetters(useShownPageKeys())
  if (keys.length === 0) return null
  return (
    <section>
      <div className={styles.helpSectionLabel}>On this page</div>
      <ul className={styles.helpList}>
        {keys.map((key) => (
          <li key={`${key.keyLabel} ${key.label}`} className={styles.helpItem}>
            <span>{key.label}</span>
            <Kbd>{key.keyLabel}</Kbd>
          </li>
        ))}
      </ul>
    </section>
  )
}
