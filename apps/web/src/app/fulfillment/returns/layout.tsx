import type { ReactNode } from 'react'
import { ReturnsShell } from './_shell/ReturnsShell'

/** Every Returns page sits in one frame: the low band with the six pages, the numbers, the one return window and its questions. */
export default function ReturnsLayout({ children }: { children: ReactNode }) {
  return <ReturnsShell>{children}</ReturnsShell>
}
