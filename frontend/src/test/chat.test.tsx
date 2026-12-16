import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Conversation, Message } from '../types/api'
import { lastSocket, sockets, type FakeSocket } from './fakeSocket'
import { directConversation, examConversation, me, message, mockApi, rahul, renderApp, signedIn, type Req } from './harness'

type Reply = { status?: number; body?: unknown } | undefined

/** A signed-in backend with these chats; `extra` answers first. */
function backend({
  conversations = [directConversation(), examConversation],
  messages = {},
  extra,
}: {
  conversations?: Conversation[]
  messages?: Record<string, Message[]>
  extra?: (req: Req) => Reply | Promise<Reply>
} = {}) {
  return mockApi(async (req) => {
    const early = await extra?.(req)
    if (early) return early
    if (req.path === '/auth/me') return { body: me }
    if (req.path === '/messages/pending') return { body: { items: [], next_cursor: null } }
    if (req.path === '/conversations' && req.method === 'GET') return { body: conversations }
    const match = req.path.match(/^\/conversations\/([^/]+)(\/messages|\/read)?$/)
    const conversation = match && conversations.find((c) => c.id === match[1])
    if (!match || !conversation) return undefined
    if (match[2] === '/read') return { status: 204 }
    if (match[2] === '/messages') return { body: { items: messages[conversation.id] ?? [], next_cursor: null } }
    return { body: conversation }
  })
}

async function connected(): Promise<FakeSocket> {
  await waitFor(() => expect(sockets.length).toBeGreaterThan(0))
  const socket = lastSocket()
  act(() => socket.serverConnect())
  return socket
}

const log = () => screen.getByRole('log', { name: 'Messages' })

beforeEach(() => {
  sockets.length = 0
  signedIn()
})

describe('conversation list', () => {
  it('shows a skeleton while loading, then chats with unread counts and app channels', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    backend({ extra: async (req) => (req.path === '/conversations' ? (await gate, undefined) : undefined) })
    renderApp('/')

    expect(await screen.findByRole('list', { name: 'Loading chats' })).toBeInTheDocument()
    release()

    const chats = await screen.findByRole('navigation', { name: 'Chats' })
    await within(chats).findByText('Rahul')
    expect(within(chats).getByText('See you at 5')).toBeInTheDocument()
    expect(within(chats).getByText('Examination Portal')).toBeInTheDocument()
    expect(within(chats).getByText('App')).toBeInTheDocument()
    expect(within(chats).getByLabelText('1 unread')).toBeInTheDocument()
  })

  it('shows an error with a retry when chats fail to load', async () => {
    let fail = true
    backend({
      extra: (req) =>
        req.path === '/conversations' && fail
          ? { status: 500, body: { success: false, error: { code: 'internal_error', message: 'Something went wrong on our side' } } }
          : undefined,
    })
    const user = userEvent.setup()
    renderApp('/')

    expect(await screen.findByText('Something went wrong on our side')).toBeInTheDocument()
    fail = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await within(screen.getByRole('navigation', { name: 'Chats' })).findByText('Rahul')).toBeInTheDocument()
  })
})

describe('contact search', () => {
  it('finds a person by number and opens a chat with them', async () => {
    const conversations: Conversation[] = []
    const calls = backend({
      conversations,
      extra: (req) => {
        if (req.path === '/users/search') return { body: req.query.get('q') === '+919876543211' ? [rahul] : [] }
        if (req.path === '/conversations' && req.method === 'POST') {
          const created = directConversation({ id: 'c-new', last_message: null, last_message_at: null })
          conversations.push(created)
          return { status: 201, body: created }
        }
        return undefined
      },
    })
    const user = userEvent.setup()
    renderApp('/')
    await screen.findByText('No chats yet')

    await user.click(screen.getByRole('button', { name: 'New chat' }))
    await user.type(screen.getByPlaceholderText('Mobile number or name'), '+919876543211')
    await user.click(await screen.findByRole('button', { name: /Rahul/ }))

    const main = screen.getByRole('main')
    expect(await within(main).findByRole('heading', { name: 'Rahul' })).toBeInTheDocument()
    expect(within(main).getByRole('textbox', { name: 'Message' })).toBeInTheDocument()
    expect(calls.find((c) => c.path === '/conversations' && c.method === 'POST')?.body).toEqual({ user_id: rahul.id })
  })

  it('says when nobody has that number', async () => {
    backend({ extra: (req) => (req.path === '/users/search' ? { body: [] } : undefined) })
    const user = userEvent.setup()
    renderApp('/')
    await user.click(await screen.findByRole('button', { name: 'New chat' }))
    await user.type(screen.getByPlaceholderText('Mobile number or name'), '+919999999999')
    expect(await screen.findByText('No one found')).toBeInTheDocument()
  })
})

describe('messaging', () => {
  it('sends over the socket and shows the message as sent once the server confirms it', async () => {
    backend()
    const user = userEvent.setup()
    renderApp('/chat/c-rahul')
    const socket = await connected()
    socket.ackReply = (_event, payload) => ({
      ok: true,
      message: message({
        id: 'm-1',
        sender_user_id: me.id,
        recipient_user_id: rahul.id,
        content: String(payload.content),
        client_id: String(payload.client_id),
      }),
    })

    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Are we still on?{Enter}')

    expect(await within(log()).findByText('Are we still on?')).toBeInTheDocument()
    expect(await within(log()).findByRole('img', { name: 'Sent' })).toBeInTheDocument()
    expect(socket.sent('message:send')).toEqual([
      { conversation_id: 'c-rahul', content: 'Are we still on?', client_id: expect.any(String) },
    ])
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('')
  })

  it('keeps a rejected message with Retry, and retries with the same client id', async () => {
    backend()
    const user = userEvent.setup()
    renderApp('/chat/c-rahul')
    const socket = await connected()
    socket.ackReply = () => ({ ok: false, error: { code: 'rate_limited', message: 'Slow down a little' } })

    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Hello?{Enter}')
    expect(await within(log()).findByText('Slow down a little')).toBeInTheDocument()

    socket.ackReply = (_event, payload) => ({
      ok: true,
      message: message({ sender_user_id: me.id, recipient_user_id: rahul.id, content: 'Hello?', client_id: String(payload.client_id) }),
    })
    await user.click(within(log()).getByRole('button', { name: /Retry/ }))

    expect(await within(log()).findByRole('img', { name: 'Sent' })).toBeInTheDocument()
    const [first, second] = socket.sent('message:send')
    expect(second.client_id).toBe(first.client_id)
  })

  it('shows incoming messages live, acknowledges delivery and marks them read while the chat is open', async () => {
    const calls = backend()
    renderApp('/chat/c-rahul')
    const socket = await connected()
    await screen.findByRole('textbox', { name: 'Message' })

    act(() => socket.fire('message:new', message({ id: 'm-in', content: 'Running 10 minutes late' })))

    expect(await within(log()).findByText('Running 10 minutes late')).toBeInTheDocument()
    expect(socket.sent('message:delivered')).toContainEqual({ message_ids: ['m-in'] })
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/conversations/c-rahul/read')).toBe(true))
  })

  it('counts unread messages for chats that are not open', async () => {
    backend()
    renderApp('/')
    const socket = await connected()
    const chats = await screen.findByRole('navigation', { name: 'Chats' })
    await within(chats).findByText('Rahul')

    act(() => socket.fire('message:new', message({ id: 'm-2', content: 'Call me' })))

    expect(await within(chats).findByText('Call me')).toBeInTheDocument()
    expect(within(chats).getAllByLabelText('1 unread')).toHaveLength(2) // Rahul now, plus the exam portal's
  })

  it('turns ticks from sent to delivered to read as receipts arrive', async () => {
    const mine = message({ id: 'm-out', sender_user_id: me.id, recipient_user_id: rahul.id, content: 'On my way' })
    backend({ messages: { 'c-rahul': [mine] } })
    renderApp('/chat/c-rahul')
    const socket = await connected()
    expect(await within(log()).findByRole('img', { name: 'Sent' })).toBeInTheDocument()

    const at = new Date().toISOString()
    act(() => socket.fire('message:delivered', { conversation_id: 'c-rahul', message_ids: ['m-out'], delivered_at: at }))
    expect(await within(log()).findByRole('img', { name: 'Delivered' })).toBeInTheDocument()

    act(() => socket.fire('message:read', { conversation_id: 'c-rahul', message_ids: ['m-out'], read_at: at }))
    expect(await within(log()).findByRole('img', { name: 'Read' })).toBeInTheDocument()
  })

  it('shows presence and typing in the chat header', async () => {
    backend()
    renderApp('/chat/c-rahul')
    const socket = await connected()
    const main = screen.getByRole('main')
    await within(main).findByRole('heading', { name: 'Rahul' })

    act(() => socket.fire('user:online', { user_id: rahul.id }))
    expect(await within(main).findByText(/online$/)).toBeInTheDocument()

    act(() => socket.fire('typing:start', { conversation_id: 'c-rahul', user_id: rahul.id }))
    expect(await within(main).findByText(/typing…$/)).toBeInTheDocument()
  })

  it('shows application notifications read-only, with their category and reference', async () => {
    backend({ messages: { 'c-exam': [examConversation.last_message!] } })
    renderApp('/chat/c-exam')

    const messages = await screen.findByRole('log', { name: 'Messages' })
    expect(await within(messages).findByText(/Your examination is scheduled/)).toBeInTheDocument()
    expect(within(log()).getByText('Ref EXAM-2026-001')).toBeInTheDocument()
    expect(within(log()).getByText(/Exam reminder/)).toBeInTheDocument()
    expect(screen.getByText(/Examination Portal sends notifications here/)).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Message' })).not.toBeInTheDocument()
  })

  it('shows a not-found screen for a chat the user is not part of', async () => {
    backend()
    renderApp('/chat/someone-elses')
    expect(await screen.findByText('This chat isn’t available')).toBeInTheDocument()
  })
})
