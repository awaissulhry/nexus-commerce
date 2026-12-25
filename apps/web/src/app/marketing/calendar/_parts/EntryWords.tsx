/** The words on a bar or a line of the Calendar (`_lib/entryWords.ts`): a number is whole or not there. The `title` of the button tells all of it. */
import { entryParts, restFits } from '../_lib/entryWords'
import s from './entryWords.module.css'

export function EntryWords({ text, room, letter }: { text: string; /** Pixels for the words. */ room: number; letter: number }) {
  const { name, amount, rest } = entryParts(text)
  return <span className={s.words}><span className={s.name}>{name}</span>{amount && <span className={s.keep}>{amount}</span>}{rest && <span className={s.keep}>{restFits(text, room, letter) ? rest : '…'}</span>}</span>
}
