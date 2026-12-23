'use client'

import { useSyncExternalStore, type ComponentProps } from 'react'
import { Button } from '@nexus/ui/primitives'

const nothing = () => () => {}

/** True once the page is awake: its own program answers a press. False in the page as the server sends it. */
export const useAwake = (): boolean => useSyncExternalStore(nothing, () => true, () => false)

/**
 * The button that sends a form of a page the server draws first (a sign-in, a link). Until the page is awake a press, or Enter in a field, would
 * send the form as the browser does it by itself: the page loads again and what was typed is gone. So it waits, the browser's own way (`disabled`;
 * a held reason is said by the page's program, which is not there yet). A held reason still wins.
 */
export function SubmitButton(props: Omit<ComponentProps<typeof Button>, 'type' | 'asChild'>) {
  const awake = useAwake()
  return <Button {...props} type="submit" disabled={props.disabled || !awake} />
}
