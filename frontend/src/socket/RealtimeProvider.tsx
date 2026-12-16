import { useQueryClient } from '@tanstack/react-query'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { io, type Socket } from 'socket.io-client'
import { api, ApiError, apiUpload } from '../api/client'
import { SOCKET_URL } from '../config'
import { useAuth } from '../context/AuthContext'
import type { Message, MessagePage, OutgoingMessage } from '../types/api'
import { applyStatus, bumpConversation, clearUnread, keys, upsertMessage } from './cache'

type Status = 'connecting' | 'connected' | 'reconnecting'
type Ack<T> = { ok: true } & T | { ok: false; error: { code: string; message: string } }

interface RealtimeValue {
  status: Status
  isOnline: (userId: string, fromServer: boolean) => boolean
  lastSeen: (userId: string, fromServer: string | null) => string | null
  isTyping: (conversationId: string) => boolean
  outbox: OutgoingMessage[]
  /** recipientId is null in a two-way application chat */
  send: (conversationId: string, recipientId: string | null, content: string) => void
  /** Upload a recorded voice note; resolves when the server has stored it, rejects with an ApiError. */
  sendVoice: (conversationId: string, audio: Blob, durationMs: number) => Promise<void>
  retry: (clientId: string) => void
  discard: (clientId: string) => void
  setTyping: (conversationId: string, typing: boolean) => void
  markRead: (conversationId: string) => void
  setActiveConversation: (conversationId: string | null) => void
}

const RealtimeContext = createContext<RealtimeValue | null>(null)
const AUTH_ERRORS = new Set(['token_expired', 'invalid_token', 'not_authenticated'])

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { token, user, expireSession } = useAuth()
  const qc = useQueryClient()
  const [status, setStatus] = useState<Status>('connecting')
  const [presence, setPresence] = useState<Record<string, { online: boolean; lastSeen: string | null }>>({})
  const [typing, setTypingMap] = useState<Record<string, number>>({})
  const [outbox, setOutbox] = useState<OutgoingMessage[]>([])

  const socketRef = useRef<Socket | null>(null)
  const meRef = useRef(user)
  const activeRef = useRef<string | null>(null)
  const outboxRef = useRef(outbox)
  const typingTimers = useRef<Record<string, { lastStart: number; stopTimer: number }>>({})

  useEffect(() => {
    meRef.current = user
  }, [user])
  useEffect(() => {
    outboxRef.current = outbox
  }, [outbox])

  const ackDelivered = useCallback((ids: string[]) => {
    if (!ids.length) return
    const socket = socketRef.current
    if (socket?.connected) socket.emit('message:delivered', { message_ids: ids })
    else api('/messages/delivered', { method: 'POST', body: { message_ids: ids } }).catch(() => undefined)
  }, [])

  const markRead = useCallback(
    (conversationId: string) => {
      const me = meRef.current
      if (!me) return
      clearUnread(qc, conversationId, me.id)
      api(`/conversations/${conversationId}/read`, { method: 'POST' }).catch(() =>
        qc.invalidateQueries({ queryKey: keys.conversations }),
      )
    },
    [qc],
  )

  const deliver = useCallback(
    async (msg: OutgoingMessage) => {
      try {
        const socket = socketRef.current
        let saved: Message
        if (socket?.connected) {
          const ack: Ack<{ message: Message }> = await socket
            .timeout(10_000)
            .emitWithAck('message:send', { conversation_id: msg.conversation_id, content: msg.content, client_id: msg.client_id })
          if (!ack.ok) throw new ApiError(400, ack.error.code, ack.error.message)
          saved = ack.message
        } else {
          // Socket down: the HTTP endpoint persists it the same way (same client id, no duplicates).
          saved = await api<Message>(`/conversations/${msg.conversation_id}/messages`, {
            method: 'POST',
            body: { content: msg.content, client_id: msg.client_id },
          })
        }
        upsertMessage(qc, saved)
        setOutbox((o) => o.filter((m) => m.client_id !== msg.client_id))
        if (!bumpConversation(qc, saved, false)) qc.invalidateQueries({ queryKey: keys.conversations })
      } catch (error) {
        const message = error instanceof ApiError && error.status !== 0 ? error.message : 'Not sent'
        setOutbox((o) =>
          o.map((m) => (m.client_id === msg.client_id ? { ...m, status: 'failed', error: message } : m)),
        )
      }
    },
    [qc],
  )

  const handleIncoming = useCallback(
    (msg: Message) => {
      const me = meRef.current
      if (!me) return
      upsertMessage(qc, msg)
      if (msg.sender_user_id === me.id && msg.client_id) {
        setOutbox((o) => o.filter((m) => m.client_id !== msg.client_id))
      }
      const toMe = msg.recipient_user_id === me.id
      const viewing = activeRef.current === msg.conversation_id && document.visibilityState === 'visible'
      if (!bumpConversation(qc, msg, toMe && !viewing)) qc.invalidateQueries({ queryKey: keys.conversations })
      if (toMe) {
        if (msg.status === 'sent') ackDelivered([msg.id])
        if (viewing) markRead(msg.conversation_id)
        setTypingMap(({ [msg.conversation_id]: _, ...rest }) => rest)
      }
    },
    [qc, ackDelivered, markRead],
  )

  /** After every (re)connect: pull undelivered messages from the database, acknowledge them,
   * then refetch what is on screen so nothing depends on events missed while offline. */
  const resync = useCallback(async () => {
    try {
      let after: string | undefined
      do {
        const page = await api<MessagePage>('/messages/pending', { query: { after, limit: 200 } })
        page.items.forEach((m) => upsertMessage(qc, m))
        ackDelivered(page.items.map((m) => m.id))
        after = page.next_cursor ?? undefined
      } while (after)
    } finally {
      qc.invalidateQueries({ queryKey: keys.conversations })
      qc.invalidateQueries({ queryKey: ['conversation'] })
      qc.invalidateQueries({ queryKey: ['messages'] })
      outboxRef.current.filter((m) => m.status === 'pending').forEach((m) => void deliver(m))
    }
  }, [qc, ackDelivered, deliver])

  useEffect(() => {
    if (!token) return
    const socket = io(SOCKET_URL, { auth: { token }, reconnectionDelayMax: 10_000 })
    socketRef.current = socket // status starts as 'connecting'; this provider mounts once per session

    socket.on('connect', () => {
      setStatus('connected')
      resync().catch(() => undefined)
    })
    socket.on('disconnect', (reason) => {
      setStatus('reconnecting')
      setPresence({}) // presence is unknown while we are offline; never show stale "online"
      setTypingMap({})
      if (reason === 'io server disconnect') socket.connect() // auth is re-checked; a dead token ends the session
    })
    socket.on('connect_error', (error) => {
      if (!socket.active && AUTH_ERRORS.has(error.message)) expireSession()
      else setStatus('reconnecting')
    })
    socket.on('session:expired', () => expireSession())
    socket.on('message:new', handleIncoming)
    socket.on('message:delivered', (p: { conversation_id: string; message_ids: string[]; delivered_at: string }) =>
      applyStatus(qc, p.conversation_id, p.message_ids, 'delivered', p.delivered_at),
    )
    socket.on('message:read', (p: { conversation_id: string; message_ids: string[]; read_at: string }) =>
      applyStatus(qc, p.conversation_id, p.message_ids, 'read', p.read_at),
    )
    socket.on('conversation:updated', () => qc.invalidateQueries({ queryKey: keys.conversations }))
    socket.on('typing:start', (p: { conversation_id: string }) =>
      setTypingMap((t) => ({ ...t, [p.conversation_id]: Date.now() + 6_000 })),
    )
    socket.on('typing:stop', (p: { conversation_id: string }) =>
      setTypingMap(({ [p.conversation_id]: _, ...rest }) => rest),
    )
    socket.on('user:online', (p: { user_id: string }) =>
      setPresence((pr) => ({ ...pr, [p.user_id]: { online: true, lastSeen: pr[p.user_id]?.lastSeen ?? null } })),
    )
    socket.on('user:offline', (p: { user_id: string; last_seen: string | null }) =>
      setPresence((pr) => ({ ...pr, [p.user_id]: { online: false, lastSeen: p.last_seen } })),
    )
    return () => {
      socket.removeAllListeners()
      socket.disconnect()
      socketRef.current = null
    }
  }, [token, qc, expireSession, handleIncoming, resync])

  // Expire typing indicators whose sender went quiet without a typing:stop.
  useEffect(() => {
    if (!Object.keys(typing).length) return
    const timer = window.setInterval(() => {
      const now = Date.now()
      setTypingMap((t) => Object.fromEntries(Object.entries(t).filter(([, until]) => until > now)))
    }, 1_000)
    return () => window.clearInterval(timer)
  }, [typing])

  const send = useCallback(
    (conversationId: string, recipientId: string | null, content: string) => {
      const me = meRef.current
      if (!me) return
      const clientId = crypto.randomUUID()
      const msg: OutgoingMessage = {
        id: clientId,
        client_id: clientId,
        conversation_id: conversationId,
        sender_user_id: me.id,
        sender_integration_id: null,
        recipient_user_id: recipientId,
        message_type: 'text',
        content,
        metadata: {},
        status: 'pending',
        created_at: new Date().toISOString(),
        delivered_at: null,
        read_at: null,
      }
      setOutbox((o) => [...o, msg])
      void deliver(msg)
    },
    [deliver],
  )

  const sendVoice = useCallback(
    async (conversationId: string, audio: Blob, durationMs: number) => {
      const msg = await apiUpload<Message>(
        `/conversations/${conversationId}/voice`,
        audio,
        audio.type || 'audio/webm',
        { client_id: crypto.randomUUID(), duration_ms: Math.round(durationMs) },
      )
      handleIncoming(msg) // the socket echo is de-duplicated by id
    },
    [handleIncoming],
  )

  const retry = useCallback(
    (clientId: string) => {
      const msg = outboxRef.current.find((m) => m.client_id === clientId)
      if (!msg) return
      setOutbox((o) => o.map((m) => (m.client_id === clientId ? { ...m, status: 'pending', error: undefined } : m)))
      void deliver({ ...msg, status: 'pending' })
    },
    [deliver],
  )

  const setActiveConversation = useCallback((id: string | null) => {
    activeRef.current = id
  }, [])

  const discard = useCallback((clientId: string) => setOutbox((o) => o.filter((m) => m.client_id !== clientId)), [])

  const setTyping = useCallback((conversationId: string, active: boolean) => {
    const socket = socketRef.current
    if (!socket?.connected) return
    const timers = (typingTimers.current[conversationId] ??= { lastStart: 0, stopTimer: 0 })
    window.clearTimeout(timers.stopTimer)
    if (active) {
      if (Date.now() - timers.lastStart > 3_000) {
        socket.emit('typing:start', { conversation_id: conversationId })
        timers.lastStart = Date.now()
      }
      timers.stopTimer = window.setTimeout(() => {
        socket.emit('typing:stop', { conversation_id: conversationId })
        timers.lastStart = 0
      }, 2_500)
    } else if (timers.lastStart) {
      socket.emit('typing:stop', { conversation_id: conversationId })
      timers.lastStart = 0
    }
  }, [])

  const value = useMemo<RealtimeValue>(
    () => ({
      status,
      isOnline: (userId, fromServer) => status === 'connected' && (presence[userId]?.online ?? fromServer),
      lastSeen: (userId, fromServer) => presence[userId]?.lastSeen ?? fromServer,
      isTyping: (conversationId) => status === 'connected' && (typing[conversationId] ?? 0) > Date.now(),
      outbox,
      send,
      sendVoice,
      retry,
      discard,
      setTyping,
      markRead,
      setActiveConversation,
    }),
    [status, presence, typing, outbox, send, sendVoice, retry, discard, setTyping, markRead, setActiveConversation],
  )

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>
}

export function useRealtime(): RealtimeValue {
  const value = useContext(RealtimeContext)
  if (!value) throw new Error('useRealtime must be used inside <RealtimeProvider>')
  return value
}
