/** On the page, and not built yet: it says so, and is no button. `children`: the words it is about; `why`: what stands there today. */
import type { ReactNode } from 'react'
import { Tag } from '@/design-system/primitives'
import './parts.css'

export const Planned = ({ children, why }: { children?: ReactNode; why?: string }) => (children || why ? <span className="ads-planned" title={why}>{children}<Tag>Planned</Tag></span> : <Tag>Planned</Tag>)
