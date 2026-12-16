import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { vi } from 'vitest'
import App from '../App'
import { setAuthToken } from '../api/client'
import { AuthProvider } from '../context/AuthContext'
import type { Contact, Conversation, Message, User } from '../types/api'

export interface Req {
  method: string
  path: string
  query: URLSearchParams
  body: Record<string, unknown> | undefined
}
type Reply = { status?: number; body?: unknown } | undefined

/** Routes fetch() to `route`; unknown requests get a 404 in the API's error shape. Returns the request log. */
export function mockApi(route: (req: Req) => Reply | Promise<Reply>): Req[] {
  const calls: Req[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: URL | string, init?: RequestInit) => {
      const url = new URL(String(input))
      const req: Req = {
        method: init?.method ?? 'GET',
        path: url.pathname.replace(/^\/api\/v1/, ''),
        query: url.searchParams,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      }
      calls.push(req)
      const reply = (await route(req)) ?? { status: 404, body: { success: false, error: { code: 'not_found', message: 'Not found' } } }
      const status = reply.status ?? 200
      return new Response(status === 204 ? null : JSON.stringify(reply.body ?? {}), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })
    }),
  )
  return calls
}

export function renderApp(path = '/') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** Puts a valid-looking session in this tab, as a previous login would have. */
export function signedIn() {
  sessionStorage.setItem('woozapp.session', JSON.stringify({ token: 'test-token', expiresAt: Date.now() + 3_600_000 }))
  setAuthToken(null)
}

const NOW = new Date().toISOString()

export const me: User = {
  id: 'u-me',
  name: 'Abhishek',
  phone_number: '+919876543210',
  profile_picture: null,
  status_text: 'Hey there! I am using WoozApp.',
  role: 'user',
  phone_number_verified: false,
  last_seen: null,
  created_at: NOW,
}

export const rahul: Contact = {
  id: 'u-rahul',
  name: 'Rahul',
  phone_number: '+919876543211',
  profile_picture: null,
  status_text: 'Busy',
  is_online: false,
  last_seen: NOW,
  blocked_by_me: false,
}

export function message(overrides: Partial<Message> = {}): Message {
  return {
    id: crypto.randomUUID(),
    conversation_id: 'c-rahul',
    sender_user_id: rahul.id,
    sender_integration_id: null,
    recipient_user_id: me.id,
    message_type: 'text',
    content: 'Hello',
    metadata: {},
    status: 'sent',
    client_id: null,
    created_at: NOW,
    delivered_at: null,
    read_at: null,
    ...overrides,
  }
}

export function directConversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'c-rahul',
    conversation_type: 'direct',
    other_user: rahul,
    integration: null,
    last_message: message({ content: 'See you at 5' }),
    unread_count: 0,
    last_message_at: NOW,
    created_at: NOW,
    ...overrides,
  }
}

export const examConversation: Conversation = {
  id: 'c-exam',
  conversation_type: 'integration',
  other_user: null,
  integration: { id: 'i-exam', name: 'Examination Portal', description: 'Exam reminders', icon: 'EP', accepts_replies: false },
  last_message: message({
    conversation_id: 'c-exam',
    sender_user_id: null,
    sender_integration_id: 'i-exam',
    message_type: 'notification',
    content: 'Your examination is scheduled for today at 10:00 AM.',
    metadata: { category: 'exam_reminder', reference_id: 'EXAM-2026-001' },
  }),
  unread_count: 1,
  last_message_at: NOW,
  created_at: NOW,
}
