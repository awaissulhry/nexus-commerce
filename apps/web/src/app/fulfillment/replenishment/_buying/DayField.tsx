'use client'

/** The date field of the buying windows: as high as a thumb needs on a phone (the design system's field has no touch size). */
import type { ComponentProps } from 'react'
import { DateField, useNarrow } from '@/design-system/components'
import s from './buying.module.css'

export function DayField(props: ComponentProps<typeof DateField>) {
  const narrow = useNarrow()
  return <DateField {...props} size={narrow ? 'md' : props.size} className={[props.className, narrow ? s.touchDate : ''].filter(Boolean).join(' ') || undefined} />
}
