import type { ReactNode } from 'react'
import { ContentShell } from './_shell/ContentShell'

/** Library, A+ content, Brand Story and Brand kit stand in one frame: the low band with the four tabs. */
export default function ContentLayout({ children }: { children: ReactNode }) {
  return <ContentShell>{children}</ContentShell>
}
