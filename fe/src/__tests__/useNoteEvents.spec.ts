import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { auth, NotSignedInError } from '@/auth'
import type { NoteEvent } from '@/noteEvents'
import { useNoteEvents, useSharedNoteEvents } from '@/useNoteEvents'

vi.mock('@/auth', async () => ({
  NotSignedInError: (await import('../auth/auth')).NotSignedInError,
  auth: { getAccessToken: vi.fn<typeof auth.getAccessToken>() },
}))

class FakeWebSocket {
  static all: FakeWebSocket[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: ((event: { code: number }) => void) | null = null
  sent: string[] = []
  closed = false
  constructor(readonly url: string) {
    FakeWebSocket.all.push(this)
  }
  send(data: string) {
    this.sent.push(data)
  }
  close() {
    this.closed = true
  }
}

function listener(onEvent = vi.fn<(event: NoteEvent) => void>()) {
  return defineComponent({
    setup() {
      useNoteEvents(onEvent)
      return () => h('p')
    },
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  FakeWebSocket.all = []
  vi.stubGlobal('WebSocket', FakeWebSocket)
  vi.mocked(auth.getAccessToken).mockResolvedValue('token')
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useNoteEvents', () => {
  it('shares one socket between views, open while one is mounted', async () => {
    const first = vi.fn<(event: NoteEvent) => void>()
    const second = vi.fn<(event: NoteEvent) => void>()
    const a = mount(listener(first))
    const b = mount(listener(second))
    await flushPromises()
    expect(FakeWebSocket.all).toHaveLength(1)
    const socket = FakeWebSocket.all[0]!
    expect(socket.url).toBe('ws://localhost:8000/api/events')
    socket.onopen?.()
    expect(socket.sent).toEqual([JSON.stringify({ type: 'auth', token: 'token' })])

    socket.onmessage?.({
      data: JSON.stringify({ type: 'note_changed', note_id: 'n1', version: 2, title: 'T' }),
    })
    expect(first).toHaveBeenCalledExactlyOnceWith({
      type: 'note_changed',
      noteId: 'n1',
      version: 2,
      title: 'T',
    })
    expect(second).toHaveBeenCalledExactlyOnceWith({
      type: 'note_changed',
      noteId: 'n1',
      version: 2,
      title: 'T',
    })

    a.unmount()
    expect(socket.closed).toBe(false)
    b.unmount()
    expect(socket.closed).toBe(true)
  })

  it('opens no socket when signed out', async () => {
    vi.mocked(auth.getAccessToken).mockRejectedValue(new NotSignedInError())
    const wrapper = mount(listener())
    await flushPromises()
    expect(FakeWebSocket.all).toEqual([])
    wrapper.unmount()
  })
})

describe('useSharedNoteEvents', () => {
  it('signs in with the share token, again when it changes', async () => {
    const view = defineComponent({
      props: { token: { type: String, required: true } },
      setup(props) {
        useSharedNoteEvents(
          () => props.token,
          vi.fn<(event: NoteEvent) => void>(),
          vi.fn<() => void>(),
        )
        return () => h('p')
      },
    })
    const wrapper = mount(view, { props: { token: 't1' } })
    await flushPromises()
    FakeWebSocket.all[0]!.onopen?.()
    expect(FakeWebSocket.all[0]!.sent).toEqual([
      JSON.stringify({ type: 'auth', share_token: 't1' }),
    ])

    await wrapper.setProps({ token: 't2' })
    await flushPromises()
    expect(FakeWebSocket.all[0]!.closed).toBe(true)
    FakeWebSocket.all[1]!.onopen?.()
    expect(FakeWebSocket.all[1]!.sent).toEqual([
      JSON.stringify({ type: 'auth', share_token: 't2' }),
    ])
    expect(auth.getAccessToken).not.toHaveBeenCalled()

    wrapper.unmount()
    expect(FakeWebSocket.all[1]!.closed).toBe(true)
  })
})
