/**
 * Work that the browser does one step after the other (many lines, each its own act on the server): who closes the page in the middle has done a part and
 * hears nothing of it. While such work runs the browser asks before it lets the page go. Going to another page of the app stops nothing: the work goes on
 * there and says its end.
 */
let running = 0
const ask = (event: BeforeUnloadEvent): void => {
  event.preventDefault()
  // What older browsers go by.
  event.returnValue = ''
}

export async function keepsPage<Answer>(work: () => Promise<Answer>): Promise<Answer> {
  if (running++ === 0) window.addEventListener('beforeunload', ask)
  try {
    return await work()
  } finally {
    if (--running === 0) window.removeEventListener('beforeunload', ask)
  }
}
