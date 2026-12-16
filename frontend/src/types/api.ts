export type Role = 'user' | 'admin'
export type MessageStatus = 'sent' | 'delivered' | 'read'
export type LocalStatus = MessageStatus | 'pending' | 'failed'

export interface User {
  id: string
  name: string
  phone_number: string
  profile_picture: string | null
  status_text: string
  role: Role
  phone_number_verified: boolean
  last_seen: string | null
  created_at: string
}

export interface Contact {
  id: string
  name: string
  phone_number: string
  profile_picture: string | null
  status_text: string
  is_online: boolean
  last_seen: string | null
  blocked_by_me: boolean
}

export interface Message {
  id: string
  conversation_id: string
  sender_user_id: string | null
  sender_integration_id: string | null
  /** null when a user writes to an application (two-way app chats) */
  recipient_user_id: string | null
  recipient_integration_id?: string | null
  message_type: 'text' | 'notification' | 'voice'
  /** text, or the caption of a voice note (may be empty) */
  content: string
  metadata: Record<string, unknown>
  status: MessageStatus
  client_id: string | null
  created_at: string
  delivered_at: string | null
  read_at: string | null
}

/** A message the server has not confirmed yet (lives in the outbox, not the query cache). */
export interface OutgoingMessage extends Omit<Message, 'status'> {
  status: 'pending' | 'failed'
  error?: string
}

export type DisplayMessage = Message | OutgoingMessage

export interface IntegrationBrief {
  id: string
  name: string
  description: string
  icon: string
  /** users may write back in this application's chat */
  accepts_replies: boolean
}

/** `metadata` of a voice message */
export interface VoiceMeta {
  media_id: string
  mime_type: string
  size_bytes: number
  duration_ms: number | null
}

export interface Conversation {
  id: string
  conversation_type: 'direct' | 'integration'
  other_user: Contact | null
  integration: IntegrationBrief | null
  last_message: Message | null
  unread_count: number
  last_message_at: string | null
  created_at: string
}

export interface MessagePage {
  items: Message[]
  next_cursor: string | null
}

export interface TokenResponse {
  access_token: string
  token_type: string
  expires_in: number
  user: User
}

export interface PublicConfig {
  demo_mode: boolean
  demo_accounts: { name: string; phone_number: string }[]
}

export interface ApiKey {
  id: string
  name: string
  key_prefix: string
  last_used_at: string | null
  revoked_at: string | null
  created_at: string
  is_active: boolean
}

export interface Integration {
  id: string
  name: string
  description: string
  icon: string
  is_active: boolean
  accepts_replies: boolean
  created_at: string
  updated_at: string
  active_key_count: number
  messages_sent: number
  last_used_at: string | null
}

export interface IntegrationDetail extends Integration {
  api_keys: ApiKey[]
  requests_total: number
  requests_failed: number
}

export interface Webhook {
  id: string
  endpoint_url: string
  subscribed_events: string[]
  is_active: boolean
  created_at: string
}

export interface WebhookDelivery {
  id: string
  event_type: string
  response_status: number | null
  attempt_count: number
  next_retry_at: string | null
  last_error: string | null
  delivered_at: string | null
  created_at: string
}

export interface ApiLog {
  id: number
  integration_id: string | null
  integration_name: string | null
  endpoint: string
  method: string
  response_status: number
  duration_ms: number
  error_code: string | null
  success: boolean
  created_at: string
}

export interface MessageLog {
  message_id: string
  integration_id: string
  integration_name: string
  recipient: string
  status: MessageStatus
  content_preview: string
  created_at: string
  delivered_at: string | null
  read_at: string | null
}

export interface Page<T> {
  items: T[]
  total: number
  page: number
  page_size: number
}

export interface Overview {
  integrations: number
  active_integrations: number
  active_api_keys: number
  api_requests: number
  successful_requests: number
  failed_requests: number
  notifications_sent: number
  notifications_delivered: number
  notifications_read: number
  registered_users: number
  recent_activity: ApiLog[]
}
