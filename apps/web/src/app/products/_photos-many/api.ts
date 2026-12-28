/** The door of "Send only the photos". A read of a shop goes through the same door as "Read again" on the Images page. */
import { read, send } from '../_tabs/api'
import type { LastSend, ManyFamily, ManyRefusal, ManySend } from './model'

const DOOR = '/media/photos-many'
export const askPlan = (ids: string[]) => send<{ families: ManyFamily[]; missing: string[] }>(`${DOOR}/plan`, { ids })
export const askLook = (family: string, key: string) => send<{ state: string; started: boolean }>(`/products/${encodeURIComponent(family)}/media/live`, { key })
export const sendMany = (press: string, families: Array<{ id: string; places: Array<{ key: string; seen: string }> }>) => send<{ started: string[]; refused: ManyRefusal[] }>(DOOR, { press, families })
export const readSend = (press: string) => read<ManySend>(`${DOOR}/${press}`)
export const lastSends = () => read<{ sends: LastSend[] }>(DOOR)
export const stopSend = (press: string) => send<ManySend>(`${DOOR}/${press}/stop`)
export const retrySend = (press: string, what: 'FAILED' | 'STOPPED', ids: string[]) => send<{ started: number; refused: ManyRefusal[] }>(`${DOOR}/${press}/retry`, { what, ids })
