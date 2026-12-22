import { undoLost } from './model'

/**
 * A press whose answer was lost goes once more, by itself, with the SAME key (the press must hold it): the server does it once at most and
 * answers what it did the first time. So the page says what is true, not "nothing was sent" about something that went. A no of the server
 * is a no, and a second lost answer is thrown: then nobody knows, and the page reads again to see.
 */
export async function onceMore<Answer>(press: () => Promise<Answer>): Promise<Answer> {
  try {
    return await press()
  } catch (error) {
    if (!undoLost(error)) throw error
    return press()
  }
}
