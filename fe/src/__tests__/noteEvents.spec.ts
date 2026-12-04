import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import {
  eventsUrl,
  NoteEvents,
  type AuthMessage,
  type EventSocket,
  type NoteEvent,
} from '@/noteEvents'

class FakeSocket implements EventSocket {
  onopen: (() => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: ((event: { code: number }) => void) | null = null
  sent: string[] = []
  closedWith: number | undefined
  constructor(readonly url: string) {}
  send(data: string) {
    this.sent.push(data)
  }
  close(code?: number) {
    this.closedWith = code
  }
  receive(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) })
  }
}

let sockets: FakeSocket[]
let tokens: number
const onEvent = vi.fn<(event: NoteEvent) => void>()
const onLinkInvalid = vi.fn<() => void>()
const auth = vi.fn<() => Promise<AuthMessage | null>>()

function start() {
  const events = new NoteEvents({
    url: 'ws://backend/api/events',
    auth,
    onEvent,
    onLinkInvalid,
    connect: (url) => {
      const socket = new FakeSocket(url)
      sockets.push(socket)
      return socket
    },
  })
  events.start()
  return events
}

/** The last socket, opened and signed in */
async function signedIn() {
  await flushPromises()
  const socket = sockets[sockets.length - 1]!
  socket.onopen?.()
  socket.receive({ type: 'ready' })
  return socket
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  sockets = []
  tokens = 0
  auth.mockImplementation(async () => ({ type: 'auth', token: `t${++tokens}` }))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('eventsUrl', () => {
  it('swaps the scheme', () => {
    expect(eventsUrl('http://localhost:8000')).toBe('ws://localhost:8000/api/events')
    expect(eventsUrl('https://example.com/')).toBe('wss://example.com/api/events')
  })
})

describe('NoteEvents', () => {
  it('signs in with the first message', async () => {
    start()
    await flushPromises()
    expect(sockets).toHaveLength(1)
    expect(sockets[0]!.url).toBe('ws://backend/api/events')
    expect(sockets[0]!.sent).toEqual([])
    sockets[0]!.onopen?.()
    expect(sockets[0]!.sent).toEqual([JSON.stringify({ type: 'auth', token: 't1' })])
  })

  it('passes the events on', async () => {
    start()
    const socket = await signedIn()
    socket.receive({ type: 'note_changed', note_id: 'n1', version: 2, title: 'T' })
    socket.receive({ type: 'resync' })
    socket.receive({ type: 'something new' })
    socket.onmessage?.({ data: 'not json' })
    expect(onEvent.mock.calls).toEqual([
      [{ type: 'all' }],
      [{ type: 'note_changed', noteId: 'n1', version: 2, title: 'T' }],
      [{ type: 'all' }],
    ])
  })

  it('opens no socket when not signed in', async () => {
    auth.mockResolvedValue(null)
    start()
    await flushPromises()
    await vi.runAllTimersAsync()
    expect(sockets).toEqual([])
  })

  it('reconnects at once with a fresh token when the token expires', async () => {
    start()
    const socket = await signedIn()
    socket.onclose?.({ code: 4401 })
    await flushPromises()
    expect(sockets).toHaveLength(2)
    sockets[1]!.onopen?.()
    expect(sockets[1]!.sent).toEqual([JSON.stringify({ type: 'auth', token: 't2' })])
  })

  it('waits before retrying a token that was never taken', async () => {
    start()
    await flushPromises()
    sockets[0]!.onclose?.({ code: 4401 })
    await flushPromises()
    expect(sockets).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(sockets).toHaveLength(2)
  })

  it('retries with a growing delay, reset once signed in', async () => {
    start()
    await flushPromises()
    sockets[0]!.onclose?.({ code: 1006 })
    await vi.advanceTimersByTimeAsync(1000)
    expect(sockets).toHaveLength(2)
    sockets[1]!.onclose?.({ code: 1006 })
    await vi.advanceTimersByTimeAsync(1999)
    expect(sockets).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(sockets).toHaveLength(3)

    const socket = await signedIn()
    socket.onclose?.({ code: 1006 })
    await vi.advanceTimersByTimeAsync(1000)
    expect(sockets).toHaveLength(4)
  })

  it('retries when the token can not be had', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    auth.mockRejectedValueOnce(new Error('down'))
    start()
    await flushPromises()
    expect(sockets).toEqual([])
    await vi.advanceTimersByTimeAsync(1000)
    expect(sockets).toHaveLength(1)
  })

  it('stops for a link that does not work', async () => {
    start()
    const socket = await signedIn()
    socket.onclose?.({ code: 4404 })
    await vi.runAllTimersAsync()
    expect(onLinkInvalid).toHaveBeenCalledOnce()
    expect(sockets).toHaveLength(1)
  })

  it('closes on stop and does not come back', async () => {
    const events = start()
    const socket = await signedIn()
    events.stop()
    expect(socket.closedWith).toBe(1000)
    socket.onclose?.({ code: 1000 })
    socket.receive({ type: 'resync' })
    await vi.runAllTimersAsync()
    expect(sockets).toHaveLength(1)
    expect(onEvent).toHaveBeenCalledOnce()
  })

  it('opens nothing when stopped while getting the token', async () => {
    const events = start()
    events.stop()
    await flushPromises()
    expect(sockets).toEqual([])
  })

  it('cancels a pending retry on stop', async () => {
    const events = start()
    await flushPromises()
    sockets[0]!.onclose?.({ code: 1006 })
    events.stop()
    await vi.runAllTimersAsync()
    expect(sockets).toHaveLength(1)
  })
})
