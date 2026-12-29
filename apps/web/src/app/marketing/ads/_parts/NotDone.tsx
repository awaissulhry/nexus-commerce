/** The message of a write that was not done, in the window or on the page where it was pressed. A lost answer has its own title: it may be done. */
import { Banner } from '@/design-system/components'
import { notDone } from '../_shared/lostWords'

export function NotDone({ title, words, onDismiss }: { /** Over a clear no: "Not saved". */ title: string; words: string; onDismiss?: () => void }) {
  const said = notDone(title, words)
  return <Banner tone={said.tone} title={said.title} onDismiss={onDismiss}>{said.text}</Banner>
}
