/**
 * The foot of a small window of an order. What went wrong stands left of the buttons until the next press: it is seen wherever the
 * window was scrolled to, nothing is pushed away, and what was typed stays.
 */
import type { ReactNode } from 'react'
import s from './windows.module.css'

export const Foot = ({ problem, children }: { problem?: ReactNode; children: ReactNode }) => <><p className={s.wrong} role="alert">{problem}</p>{children}</>
