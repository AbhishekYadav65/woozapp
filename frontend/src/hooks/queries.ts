import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import { keys } from '../socket/cache'
import type { Conversation, MessagePage, PublicConfig } from '../types/api'

export function useConversations() {
  return useQuery({ queryKey: keys.conversations, queryFn: () => api<Conversation[]>('/conversations') })
}

export function useConversation(id: string) {
  const qc = useQueryClient()
  return useQuery({
    queryKey: keys.conversation(id),
    queryFn: () => api<Conversation>(`/conversations/${id}`),
    // Show the list's copy instantly; the detail request refreshes it.
    placeholderData: () => qc.getQueryData<Conversation[]>(keys.conversations)?.find((c) => c.id === id),
  })
}

export function useMessages(conversationId: string) {
  return useInfiniteQuery({
    queryKey: keys.messages(conversationId),
    queryFn: ({ pageParam, signal }) =>
      api<MessagePage>(`/conversations/${conversationId}/messages`, { query: { before: pageParam, limit: 50 }, signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  })
}

export function usePublicConfig() {
  return useQuery({
    queryKey: ['public-config'],
    queryFn: () => api<PublicConfig>('/config'),
    staleTime: Infinity,
    retry: 1,
  })
}
