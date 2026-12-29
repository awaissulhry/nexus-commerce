'use client'

import { useDoubt } from '../use-doubt'
import './doubt.css'

/** Under a number in a list, where no field keeps a sentence: how to write each of the two numbers it could be; nothing when it can only be one. */
export function Doubt({ text }: { readonly text: string }) {
  const said = useDoubt()(text)
  return said ? (
    <span className="fw-doubt" role="status">
      {said}
    </span>
  ) : null
}
