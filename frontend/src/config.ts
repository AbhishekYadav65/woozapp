// Everything here ends up in the public JavaScript bundle. No secrets.
// import.meta.env.* is written out in full so Vite replaces it statically and drops the local defaults from production builds.
const apiBase = import.meta.env.VITE_API_BASE_URL || (import.meta.env.DEV ? 'http://localhost:8000/api/v1' : '')
const socketBase = import.meta.env.VITE_SOCKET_URL || (import.meta.env.DEV ? 'http://localhost:8000' : '')

export const API_BASE_URL = apiBase.replace(/\/+$/, '')
export const SOCKET_URL = socketBase.replace(/\/+$/, '')

export const CONFIG_ERROR =
  !API_BASE_URL || !SOCKET_URL
    ? 'This build is missing VITE_API_BASE_URL / VITE_SOCKET_URL. Set them in the Vercel project settings and redeploy.'
    : null
