/** The words on a bar or a line of the Calendar (`_lib/entryWords.ts`): the name ends in "…", a number never does. The `title` of the button tells all of it. */
import { entryParts } from '../_lib/entryWords'
import s from './entryWords.module.css'

export function EntryWords({ text }: { text: string }) {
  const { name, amount, rest } = entryParts(text)
  return <span className={s.words}><span className={s.first}><span className={s.name}>{name}</span>{amount && <span className={s.keep}>{amount}</span>}</span>{rest && <span className={s.keep}>{rest}</span>}</span>
}
