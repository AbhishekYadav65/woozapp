import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// The real client would open a WebSocket; tests drive a fake one instead.
vi.mock('socket.io-client', () => import('./fakeSocket'))

afterEach(() => {
  cleanup()
  sessionStorage.clear()
  vi.unstubAllGlobals()
})
