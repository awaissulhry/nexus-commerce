/** One tab signs in or out: the others ask the server at once who the person is now. The channel does not hear its own words. */
const NAME = 'nexus-session'
let channel: BroadcastChannel | null = null
function open(): BroadcastChannel | null {
  if (channel || typeof window === 'undefined') return channel
  try { channel = new BroadcastChannel(NAME) } catch { /* an old browser: the next refused call or the next look at the tab asks */ }
  return channel
}
export function tellOtherTabs(): void { try { open()?.postMessage('changed') } catch { /* the same */ } }
export function onOtherTab(listener: () => void): () => void {
  const heard = open()
  heard?.addEventListener('message', listener)
  return () => heard?.removeEventListener('message', listener)
}
