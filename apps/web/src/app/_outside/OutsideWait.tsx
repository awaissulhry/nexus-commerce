import { OutsideSheet } from './OutsideFrame'
import s from './outside.module.css'

/** While a page outside is on its way: its shape, in the right theme, without a word in a language the reader may not know. */
export function OutsideWait({ who = null, wide }: { who?: 'nexus' | null; wide?: boolean }) {
  return <OutsideSheet who={who} wide={wide}><div className={s.wait} aria-busy="true" /><div className={s.waitLow} /><div className={s.waitLow} /></OutsideSheet>
}
