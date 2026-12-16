import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, ChevronRight, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { api, ApiError, errorMessage } from '../../api/client'
import { keys } from '../../socket/cache'
import type { Contact, Conversation } from '../../types/api'
import { formatPhone, looksLikePhone } from '../../utils/format'
import { Alert, Avatar, Spinner } from '../ui'
import { SlidePanel } from './SlidePanel'

function useDebounced(value: string, ms: number): string {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(value), ms)
    return () => window.clearTimeout(t)
  }, [value, ms])
  return debounced
}

export function NewChatPanel({ open, initialQuery, onClose }: { open: boolean; initialQuery: string; onClose: () => void }) {
  const [query, setQuery] = useState(initialQuery)
  const [wasOpen, setWasOpen] = useState(open)
  const inputRef = useRef<HTMLInputElement>(null)
  const qc = useQueryClient()
  const navigate = useNavigate()

  // Each opening starts from the query it was opened with (state adjusted during render, not in an effect).
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setQuery(initialQuery)
  }

  useEffect(() => {
    if (!open) return
    const t = window.setTimeout(() => inputRef.current?.focus(), 200) // after the slide-in
    return () => window.clearTimeout(t)
  }, [open])

  const q = useDebounced(query.trim(), 350)
  const isPhone = looksLikePhone(q)
  const searchable = isPhone || q.length >= 3

  const results = useQuery({
    queryKey: ['user-search', q],
    queryFn: ({ signal }) => api<Contact[]>('/users/search', { query: { q }, signal }),
    enabled: open && searchable,
    staleTime: 30_000,
    retry: false,
  })

  const start = useMutation({
    mutationFn: (userId: string) => api<Conversation>('/conversations', { method: 'POST', body: { user_id: userId } }),
    onSuccess: (conversation) => {
      qc.setQueryData(keys.conversation(conversation.id), conversation)
      onClose()
      navigate(`/chat/${conversation.id}`)
    },
  })

  const pendingTyping = query.trim() !== q

  return (
    <SlidePanel open={open} title="New chat" onClose={onClose}>
      <div className="p-3">
        <label className="relative block">
          <span className="sr-only">Mobile number or name</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-2" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            inputMode="search"
            placeholder="Mobile number or name"
            className="h-11 w-full rounded-lg border border-line-strong bg-white pr-3 pl-9 text-base outline-none transition-[border-color,box-shadow] duration-150 focus:border-brand-500 focus:ring-3 focus:ring-brand-100"
          />
        </label>
      </div>

      <div className="px-3 pb-4" aria-live="polite">
        {start.isError && (
          <div className="mb-3">
            <Alert>{errorMessage(start.error)}</Alert>
          </div>
        )}
        {!searchable ? (
          <div className="px-2 py-4 text-sm text-ink-2">
            <p>
              Enter a registered mobile number, like <span className="text-ink tabular-nums">+91 98765 43211</span>, or at
              least 3 letters of a name.
            </p>
            <p className="mt-2">Name results hide most of the number until you’ve chatted.</p>
          </div>
        ) : results.isPending || pendingTyping ? (
          <div className="flex items-center gap-2 px-2 py-4 text-sm text-ink-2">
            <Spinner className="size-4" /> Searching…
          </div>
        ) : results.isError ? (
          <Alert>
            {results.error instanceof ApiError && results.error.status === 429
              ? 'You’re searching too quickly. Wait a minute and try again.'
              : errorMessage(results.error)}
          </Alert>
        ) : results.data.length === 0 ? (
          <div className="px-2 py-4">
            <p className="font-medium">No one found</p>
            <p className="mt-1 text-sm text-ink-2">
              {isPhone
                ? 'This number isn’t on WoozApp yet. Ask them to create an account, then search again.'
                : 'Check the spelling, or search by their mobile number instead.'}
            </p>
          </div>
        ) : (
          <ul className="-mx-1">
            {results.data.map((contact) => (
              <li key={contact.id}>
                <button
                  type="button"
                  disabled={start.isPending || contact.blocked_by_me}
                  onClick={() => start.mutate(contact.id)}
                  className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors duration-150 hover:bg-hover disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Avatar name={contact.name} src={contact.profile_picture} seed={contact.id} size={44} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{contact.name}</span>
                    <span className="block truncate text-sm text-ink-2 tabular-nums">
                      {formatPhone(contact.phone_number)} · {contact.status_text}
                    </span>
                  </span>
                  {contact.blocked_by_me ? (
                    <span className="flex items-center gap-1 text-sm text-ink-2">
                      <Ban className="size-4" aria-hidden /> Blocked
                    </span>
                  ) : start.isPending && start.variables === contact.id ? (
                    <Spinner className="size-4" />
                  ) : (
                    <ChevronRight className="size-4 text-ink-2" aria-hidden />
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </SlidePanel>
  )
}
