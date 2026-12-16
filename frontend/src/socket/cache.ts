import type { InfiniteData, QueryClient } from '@tanstack/react-query'
import type { Conversation, LocalStatus, Message, MessagePage, MessageStatus } from '../types/api'

/** Query-cache updates driven by Socket.IO events. The server stays the source of truth:
 * anything that can't be patched precisely is invalidated and refetched instead. */

export const keys = {
  conversations: ['conversations'] as const,
  conversation: (id: string) => ['conversation', id] as const,
  messages: (id: string) => ['messages', id] as const,
}

const rank: Record<LocalStatus, number> = { pending: 0, failed: 0, sent: 1, delivered: 2, read: 3 }

/** Never let a late or replayed event move a message backwards (read -> delivered). */
function merge(existing: Message, incoming: Message): Message {
  if (rank[incoming.status] >= rank[existing.status]) return { ...existing, ...incoming }
  return {
    ...existing,
    ...incoming,
    status: existing.status,
    delivered_at: existing.delivered_at ?? incoming.delivered_at,
    read_at: existing.read_at ?? incoming.read_at,
  }
}

type Pages = InfiniteData<MessagePage, string | undefined>

/** Insert or update a message in its conversation's loaded history (pages[0] holds the newest page). */
export function upsertMessage(qc: QueryClient, msg: Message): void {
  qc.setQueryData<Pages>(keys.messages(msg.conversation_id), (data) => {
    if (!data) return data
    let found = false
    const pages = data.pages.map((page) => {
      const items = page.items.map((m) => {
        if (m.id === msg.id) {
          found = true
          return merge(m, msg)
        }
        return m
      })
      return { ...page, items }
    })
    if (!found && pages.length) {
      pages[0] = { ...pages[0], items: [...pages[0].items, msg] }
    }
    return { ...data, pages }
  })
}

export function applyStatus(
  qc: QueryClient,
  conversationId: string,
  messageIds: string[],
  status: MessageStatus,
  at: string,
): void {
  const ids = new Set(messageIds)
  const patch = (m: Message): Message =>
    ids.has(m.id) && rank[status] > rank[m.status]
      ? {
          ...m,
          status,
          delivered_at: m.delivered_at ?? at,
          read_at: status === 'read' ? at : m.read_at,
        }
      : m
  qc.setQueryData<Pages>(keys.messages(conversationId), (data) =>
    data ? { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.map(patch) })) } : data,
  )
  qc.setQueryData<Conversation[]>(keys.conversations, (list) =>
    list?.map((c) => (c.id === conversationId && c.last_message ? { ...c, last_message: patch(c.last_message) } : c)),
  )
}

/** Move the conversation to the top with its new preview. Returns false when it isn't in the list yet. */
export function bumpConversation(qc: QueryClient, msg: Message, addUnread: boolean): boolean {
  const list = qc.getQueryData<Conversation[]>(keys.conversations)
  const current = list?.find((c) => c.id === msg.conversation_id)
  if (!list || !current) return false
  const newer = !current.last_message || current.last_message.id === msg.id || msg.created_at >= current.last_message.created_at
  const updated: Conversation = {
    ...current,
    last_message: newer ? (current.last_message?.id === msg.id ? merge(current.last_message, msg) : msg) : current.last_message,
    last_message_at: newer ? msg.created_at : current.last_message_at,
    unread_count: current.unread_count + (addUnread ? 1 : 0),
  }
  qc.setQueryData<Conversation[]>(keys.conversations, [updated, ...list.filter((c) => c.id !== current.id)])
  return true
}

export function clearUnread(qc: QueryClient, conversationId: string, me: string): void {
  qc.setQueryData<Conversation[]>(keys.conversations, (list) =>
    list?.map((c) => (c.id === conversationId ? { ...c, unread_count: 0 } : c)),
  )
  qc.setQueryData<Conversation>(keys.conversation(conversationId), (c) => (c ? { ...c, unread_count: 0 } : c))
  const now = new Date().toISOString()
  qc.setQueryData<Pages>(keys.messages(conversationId), (data) =>
    data
      ? {
          ...data,
          pages: data.pages.map((p) => ({
            ...p,
            items: p.items.map((m) =>
              m.recipient_user_id === me && m.status !== 'read'
                ? { ...m, status: 'read', read_at: now, delivered_at: m.delivered_at ?? now }
                : m,
            ),
          })),
        }
      : data,
  )
}
