const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'long' })
const shortDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
const dateTime = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
})

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

function daysAgo(d: Date, now = new Date()): number {
  return Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000)
}

export function formatTime(iso: string): string {
  return time.format(new Date(iso))
}

/** Conversation list stamp: time today, "Yesterday", weekday this week, else a date. */
export function formatListStamp(iso: string): string {
  const d = new Date(iso)
  const days = daysAgo(d)
  if (days === 0) return time.format(d)
  if (days === 1) return 'Yesterday'
  if (days < 7) return weekday.format(d)
  return shortDate.format(d)
}

export function formatDayLabel(iso: string): string {
  const d = new Date(iso)
  const days = daysAgo(d)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return weekday.format(d)
  return shortDate.format(d)
}

export function sameDay(a: string, b: string): boolean {
  return startOfDay(new Date(a)) === startOfDay(new Date(b))
}

export function formatLastSeen(iso: string | null): string {
  if (!iso) return 'offline'
  const d = new Date(iso)
  const days = daysAgo(d)
  if (days === 0) return `last seen today at ${time.format(d)}`
  if (days === 1) return `last seen yesterday at ${time.format(d)}`
  return `last seen ${shortDate.format(d)}`
}

export function formatDateTime(iso: string | null): string {
  return iso ? dateTime.format(new Date(iso)) : '—'
}

/** "+919876543210" -> "+91 98765 43210" for Indian numbers; others are left in E.164. */
export function formatPhone(e164: string): string {
  const m = /^\+91(\d{5})(\d{5})$/.exec(e164)
  return m ? `+91 ${m[1]} ${m[2]}` : e164
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/)
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?'
}

/** "exam_reminder" -> "Exam reminder" */
export function humanize(value: string): string {
  const text = value.replace(/[_-]+/g, ' ').trim()
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function looksLikePhone(q: string): boolean {
  return /^\+?[\d\s().-]{6,}$/.test(q.trim())
}
