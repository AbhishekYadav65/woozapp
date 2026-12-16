import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { lastSocket, sockets } from './fakeSocket'
import { me, mockApi, renderApp, signedIn, type Req } from './harness'

const tokenResponse = { access_token: 'jwt-123', token_type: 'bearer', expires_in: 3600, user: me }

function signedInApp(req: Req) {
  if (req.path === '/config') return { body: { demo_mode: false, demo_accounts: [] } }
  if (req.path === '/auth/me') return { body: me }
  if (req.path === '/conversations') return { body: [] }
  if (req.path === '/messages/pending') return { body: { items: [], next_cursor: null } }
  return undefined
}

beforeEach(() => {
  sockets.length = 0
})

describe('registration', () => {
  it('validates the form, then creates the account and opens the app', async () => {
    const calls = mockApi((req) =>
      req.method === 'POST' && req.path === '/auth/register' ? { status: 201, body: tokenResponse } : signedInApp(req),
    )
    const user = userEvent.setup()
    renderApp('/register')

    await user.type(screen.getByLabelText('Full name'), 'Abhishek')
    await user.type(screen.getByLabelText('Mobile number'), '+91 98765 43210')
    await user.type(screen.getByLabelText('Password'), 'secret-pass-1')
    await user.type(screen.getByLabelText('Confirm password'), 'secret-pass-2')
    await user.click(screen.getByRole('button', { name: 'Create account' }))

    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument()
    expect(calls.some((c) => c.path === '/auth/register')).toBe(false)

    await user.clear(screen.getByLabelText('Confirm password'))
    await user.type(screen.getByLabelText('Confirm password'), 'secret-pass-1')
    await user.click(screen.getByRole('button', { name: 'Create account' }))

    expect(await screen.findByText('No chats yet')).toBeInTheDocument()
    expect(calls.find((c) => c.path === '/auth/register')?.body).toEqual({
      name: 'Abhishek',
      phone_number: '+91 98765 43210',
      password: 'secret-pass-1',
      confirm_password: 'secret-pass-1',
    })
    expect(JSON.parse(sessionStorage.getItem('woozapp.session')!).token).toBe('jwt-123')
  })

  it('puts a "number already registered" error on the phone field', async () => {
    mockApi((req) =>
      req.path === '/auth/register'
        ? { status: 409, body: { success: false, error: { code: 'phone_taken', message: 'Taken' } } }
        : signedInApp(req),
    )
    const user = userEvent.setup()
    renderApp('/register')
    await user.type(screen.getByLabelText('Full name'), 'Abhishek')
    await user.type(screen.getByLabelText('Mobile number'), '+919876543210')
    await user.type(screen.getByLabelText('Password'), 'secret-pass-1')
    await user.type(screen.getByLabelText('Confirm password'), 'secret-pass-1')
    await user.click(screen.getByRole('button', { name: 'Create account' }))

    expect(await screen.findByText('This number already has an account. Log in instead.')).toBeInTheDocument()
    expect(screen.getByLabelText('Mobile number')).toHaveAttribute('aria-invalid', 'true')
  })
})

describe('login', () => {
  it('shows the server error for wrong credentials', async () => {
    mockApi((req) =>
      req.path === '/auth/login'
        ? { status: 401, body: { success: false, error: { code: 'invalid_credentials', message: 'Incorrect mobile number or password' } } }
        : signedInApp(req),
    )
    const user = userEvent.setup()
    renderApp('/login')
    await user.type(screen.getByLabelText('Mobile number'), '+919876543210')
    await user.type(screen.getByLabelText('Password'), 'wrong')
    await user.click(screen.getByRole('button', { name: 'Log in' }))

    expect(await screen.findByText('Incorrect mobile number or password')).toBeInTheDocument()
    expect(sessionStorage.getItem('woozapp.session')).toBeNull()
  })

  it('logs in, opens the chat list and connects the socket with the token in the auth payload', async () => {
    const calls = mockApi((req) => (req.path === '/auth/login' ? { body: tokenResponse } : signedInApp(req)))
    const user = userEvent.setup()
    renderApp('/login')
    await user.type(screen.getByLabelText('Mobile number'), '+919876543210')
    await user.type(screen.getByLabelText('Password'), 'secret-pass-1')
    await user.click(screen.getByRole('button', { name: 'Log in' }))

    expect(await screen.findByText('No chats yet')).toBeInTheDocument()
    expect(calls.find((c) => c.path === '/auth/login')?.body).toEqual({ phone_number: '+919876543210', password: 'secret-pass-1' })
    await waitFor(() => expect(sockets).toHaveLength(1))
    expect(lastSocket().options).toMatchObject({ auth: { token: 'jwt-123' } })
  })

  it('sends signed-out visitors to the login page', async () => {
    mockApi(signedInApp)
    renderApp('/chat/c-rahul')
    expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument()
  })

  it('offers one-click demo accounts only in demo mode', async () => {
    const calls = mockApi((req) => {
      if (req.path === '/config') {
        return { body: { demo_mode: true, demo_accounts: [{ name: 'Rahul', phone_number: '+919876543211' }] } }
      }
      if (req.path === '/auth/demo-login') return { body: tokenResponse }
      return signedInApp(req)
    })
    const user = userEvent.setup()
    renderApp('/login')
    await user.click(await screen.findByRole('button', { name: /Rahul/ }))

    expect(await screen.findByText('No chats yet')).toBeInTheDocument()
    expect(calls.find((c) => c.path === '/auth/demo-login')?.body).toEqual({ phone_number: '+919876543211' })
  })

  it('hides demo accounts when demo mode is off', async () => {
    mockApi(signedInApp)
    renderApp('/login')
    await screen.findByRole('heading', { name: 'Log in' })
    await waitFor(() => expect(screen.queryByText('Demo accounts')).not.toBeInTheDocument())
  })
})

describe('session expiry', () => {
  it('signs out with a notice when the server rejects the socket token', async () => {
    signedIn()
    mockApi(signedInApp)
    renderApp('/')
    await screen.findByText('No chats yet')
    await waitFor(() => expect(sockets).toHaveLength(1))

    const socket = lastSocket()
    socket.active = false // the server refused the handshake; socket.io will not retry
    act(() => socket.fire('connect_error', new Error('token_expired')))

    expect(await screen.findByText('Your session expired. Please log in again.')).toBeInTheDocument()
    expect(sessionStorage.getItem('woozapp.session')).toBeNull()
  })
})
