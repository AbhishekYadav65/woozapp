import { API_BASE_URL } from '../config'

export class ApiError extends Error {
  status: number
  code: string
  details?: { field: string; message: string }[]

  constructor(status: number, code: string, message: string, details?: { field: string; message: string }[]) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

let authToken: string | null = null
let unauthorizedHandler: ((code: string) => void) | null = null

export function setAuthToken(token: string | null) {
  authToken = token
}

/** Called when an authenticated request comes back 401 (expired or revoked session). */
export function setUnauthorizedHandler(handler: ((code: string) => void) | null) {
  unauthorizedHandler = handler
}

type Query = Record<string, string | number | undefined | null>

async function request(
  path: string,
  options: { method?: string; query?: Query; signal?: AbortSignal; body?: BodyInit; contentType?: string },
): Promise<Response> {
  const url = new URL(API_BASE_URL + path)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  const headers: Record<string, string> = {}
  if (options.contentType) headers['Content-Type'] = options.contentType
  if (authToken) headers.Authorization = `Bearer ${authToken}`
  try {
    return await fetch(url, { method: options.method ?? 'GET', headers, body: options.body, signal: options.signal })
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error
    throw new ApiError(0, 'network_error', 'Can’t reach WoozApp right now. Check your connection and try again.')
  }
}

export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; query?: Query; signal?: AbortSignal } = {},
): Promise<T> {
  const hasBody = options.body !== undefined
  const response = await request(path, {
    ...options,
    body: hasBody ? JSON.stringify(options.body) : undefined,
    contentType: hasBody ? 'application/json' : undefined,
  })
  return parse<T>(response)
}

/** POST raw bytes (a voice note) with their own Content-Type. */
export async function apiUpload<T>(path: string, body: Blob, contentType: string, query?: Query): Promise<T> {
  return parse<T>(await request(path, { method: 'POST', body, contentType, query }))
}

/** GET a binary resource (voice-note audio) as a Blob, with the session's token. */
export async function apiBlob(path: string, signal?: AbortSignal): Promise<Blob> {
  const response = await request(path, { signal })
  if (!response.ok) return parse<never>(response)
  return response.blob()
}

async function parse<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const err = data?.error ?? {}
    const apiError = new ApiError(
      response.status,
      err.code ?? 'http_error',
      err.message ?? `Request failed (${response.status})`,
      err.details,
    )
    if (response.status === 401 && authToken) unauthorizedHandler?.(apiError.code)
    throw apiError
  }
  return data as T
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message
  return 'Something went wrong. Please try again.'
}
