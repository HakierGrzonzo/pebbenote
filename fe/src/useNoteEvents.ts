import { onMounted, onUnmounted, watch } from 'vue'
import { auth, NotSignedInError } from './auth'
import { eventsUrl, NoteEvents, type AuthMessage, type NoteEvent } from './noteEvents'

const url = eventsUrl(import.meta.env.VITE_BACKEND_URL || window.location.origin)

type Handler = (event: NoteEvent) => void

async function userAuth(): Promise<AuthMessage | null> {
  try {
    return { type: 'auth', token: await auth.getAccessToken() }
  } catch (e) {
    // The requests of the view send the user to the login, not the socket
    if (e instanceof NotSignedInError) return null
    throw e
  }
}

// One socket for the signed in user, open while a view listens on it
const handlers = new Set<Handler>()
const userEvents = new NoteEvents({
  url,
  auth: userAuth,
  onEvent: (event) => handlers.forEach((handler) => handler(event)),
})

/** Calls onEvent when one of the user's notes changes, while mounted */
export function useNoteEvents(onEvent: Handler): void {
  onMounted(() => {
    handlers.add(onEvent)
    userEvents.start()
  })
  onUnmounted(() => {
    handlers.delete(onEvent)
    if (handlers.size === 0) userEvents.stop()
  })
}

/** Like useNoteEvents, for the note of a share link, without signing in */
export function useSharedNoteEvents(
  token: () => string,
  onEvent: Handler,
  onLinkInvalid: () => void,
): void {
  let events: NoteEvents | null = null
  function start() {
    events?.stop()
    const share_token = token()
    events = new NoteEvents({
      url,
      auth: async () => ({ type: 'auth', share_token }),
      onEvent,
      onLinkInvalid,
    })
    events.start()
  }
  onMounted(start)
  watch(token, start)
  onUnmounted(() => events?.stop())
}
