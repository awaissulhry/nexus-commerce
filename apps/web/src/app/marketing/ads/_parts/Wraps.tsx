import type { ReactNode } from 'react'

/** Words that go to the next line at any letter when they must: the name of a thing in the head of a window or in a table. */
export const Wraps = ({ children }: { children: ReactNode }) => <span className="ads-wraps">{children}</span>
