import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// Admin.jsx only exports the page component, so every test renders the full
// admin page and scopes its queries to one section card. All network traffic
// goes through the mocked API client; GETs are answered from a per-test route
// table so each section can be fed independently.

const auth = vi.hoisted(() => ({ user: { id: 1, role: 'admin' } }))

vi.mock('../store/useAuth', () => ({ default: () => auth }))

vi.mock('../api/client', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}))

// Milkdown does not run under jsdom; a textarea is enough to drive the
// template forms' onChange contract.
vi.mock('../components/Editor/Editor', () => ({
  default: ({ defaultValue, onChange }) => (
    <textarea
      aria-label="Template content"
      defaultValue={defaultValue}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}))

import api from '../api/client'
import useGroups from '../store/useGroups'
import usePages from '../store/usePages'
import Admin from './Admin'

const GET_DEFAULTS = {
  '/users': { users: [] },
  '/users/deleted': [],
  '/groups': [],
  '/templates': [],
  '/media': [],
  '/diagrams': [],
  '/webhooks': [],
  '/pages/tree': [],
}

let getRoutes = {}

function routeGet(url, config) {
  const handler = url in getRoutes ? getRoutes[url] : GET_DEFAULTS[url]
  if (handler === undefined) return Promise.reject(new Error(`unmocked GET ${url}`))
  if (typeof handler === 'function') return handler(config)
  return Promise.resolve({ data: handler })
}

function apiError(detail, status) {
  const err = new Error(detail || 'request failed')
  err.response = { status, data: detail ? { detail } : {} }
  return err
}

async function renderAdmin() {
  const utils = render(
    <MemoryRouter>
      <Admin />
    </MemoryRouter>,
  )
  // The media panel is the last section to settle on mount.
  await waitFor(() => expect(screen.queryByText('Loading...')).not.toBeInTheDocument())
  return utils
}

function section(title) {
  return screen.getByRole('heading', { level: 2, name: title }).closest('.rounded-2xl')
}

function getCalls(url) {
  return api.get.mock.calls.filter(([u]) => u === url)
}

beforeEach(() => {
  auth.user = { id: 1, role: 'admin' }
  getRoutes = {}
  api.get.mockReset().mockImplementation(routeGet)
  api.post.mockReset().mockResolvedValue({ data: {} })
  api.put.mockReset().mockResolvedValue({ data: {} })
  api.delete.mockReset().mockResolvedValue({ data: {} })
  useGroups.setState({ groups: [], membersByGroup: {}, loading: false })
  usePages.setState({ tree: [] })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  vi.spyOn(window, 'alert').mockImplementation(() => {})
  vi.spyOn(window, 'prompt').mockReturnValue(null)
  vi.spyOn(window, 'open').mockImplementation(() => null)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Users', () => {
  const users = [
    { id: 1, username: 'alice', role: 'editor', is_active: 1, email: 'alice@x.test', email_trusted: 0, has_password: 1, can_setup_link: 0, created_at: '2026-01-02T00:00:00Z' },
    { id: 2, username: 'bob smith', role: 'viewer', is_active: 0, created_at: null },
    { id: 3, username: 'carol', role: 'admin', is_active: true, email: 'carol@x.test', email_trusted: 1, has_password: 0, can_setup_link: 1, created_at: '2026-02-03T00:00:00Z' },
  ]
  const deleted = [
    { id: 9, original_username: 'dave', display_name: 'Dave D', role: 'editor', deleted_at: '2026-03-04T05:06:07Z' },
    { id: 10, original_username: null, display_name: null, role: 'viewer', deleted_at: null },
  ]

  const card = () => within(section('Users'))
  const row = (name) => within(card().getByRole('link', { name }).closest('tr'))

  beforeEach(() => {
    getRoutes['/users'] = { users }
    getRoutes['/users/deleted'] = deleted
  })

  it('lists active users with role, status and actions', async () => {
    await renderAdmin()
    expect(card().getByRole('button', { name: 'Active (3)' })).toBeInTheDocument()

    expect(card().getByRole('link', { name: 'bob smith' })).toHaveAttribute('href', '/u/bob%20smith')
    expect(row('alice').getByRole('combobox')).toHaveValue('editor')
    expect(row('alice').getByText('Active')).toBeInTheDocument()
    expect(row('alice').getByRole('button', { name: 'Confirm email' })).toHaveAttribute('title', 'alice@x.test')
    expect(row('alice').getByRole('button', { name: 'Deactivate' })).toBeInTheDocument()
    expect(row('alice').getByText(new Date('2026-01-02T00:00:00Z').toLocaleDateString())).toBeInTheDocument()

    expect(row('bob smith').getByText('Suspended')).toBeInTheDocument()
    expect(row('bob smith').getByRole('button', { name: 'Activate' })).toBeInTheDocument()
    expect(row('bob smith').getByText('-')).toBeInTheDocument()
    expect(row('bob smith').queryByRole('button', { name: 'Confirm email' })).not.toBeInTheDocument()

    // A trusted email needs no confirmation.
    expect(row('carol').queryByRole('button', { name: 'Confirm email' })).not.toBeInTheDocument()
  })

  it('shows who has two-step verification and lets an admin reset it', async () => {
    getRoutes['/users'] = { users: users.map((u) => ({ ...u, mfa_enabled: u.id === 3 ? 1 : 0 })) }
    await renderAdmin()
    expect(card().getByRole('columnheader', { name: 'Two-step' })).toBeInTheDocument()
    expect(row('carol').getByText('On')).toBeInTheDocument()
    expect(row('alice').getByText('Off')).toBeInTheDocument()
    expect(row('alice').queryByRole('button', { name: 'Reset two-step' })).not.toBeInTheDocument()

    const loads = getCalls('/users').length
    fireEvent.click(row('carol').getByRole('button', { name: 'Reset two-step' }))
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('carol'))
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/users/3/mfa'))
    await waitFor(() => expect(getCalls('/users').length).toBe(loads + 1))
  })

  it('does not reset two-step verification when the admin cancels', async () => {
    getRoutes['/users'] = { users: users.map((u) => ({ ...u, mfa_enabled: 1 })) }
    window.confirm.mockReturnValue(false)
    await renderAdmin()
    fireEvent.click(row('carol').getByRole('button', { name: 'Reset two-step' }))
    expect(api.delete).not.toHaveBeenCalled()
  })

  it('tolerates a users response without a list', async () => {
    getRoutes['/users'] = {}
    await renderAdmin()
    expect(card().getByRole('button', { name: 'Active' })).toBeInTheDocument()
    expect(card().queryAllByRole('link')).toHaveLength(0)
  })

  it('changes a role and reloads', async () => {
    await renderAdmin()
    fireEvent.change(row('alice').getByRole('combobox'), { target: { value: 'admin' } })
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/users/1', { role: 'admin' }))
    await waitFor(() => expect(getCalls('/users')).toHaveLength(2))
  })

  it.each([
    [apiError('Last admin'), 'Last admin'],
    [new Error('x'), 'Failed to update role'],
  ])('alerts when a role change fails (%#)', async (err, message) => {
    api.put.mockRejectedValue(err)
    await renderAdmin()
    fireEvent.change(row('carol').getByRole('combobox'), { target: { value: 'viewer' } })
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith(message))
  })

  it('deactivates only after confirmation', async () => {
    await renderAdmin()
    window.confirm.mockReturnValueOnce(false)
    fireEvent.click(row('alice').getByRole('button', { name: 'Deactivate' }))
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('Deactivate "alice"?'))
    expect(api.put).not.toHaveBeenCalled()

    fireEvent.click(row('alice').getByRole('button', { name: 'Deactivate' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/users/1', { is_active: false }))
  })

  it('reactivates a suspended user without asking', async () => {
    await renderAdmin()
    fireEvent.click(row('bob smith').getByRole('button', { name: 'Activate' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/users/2', { is_active: true }))
    expect(window.confirm).not.toHaveBeenCalled()
    await waitFor(() => expect(getCalls('/users')).toHaveLength(2))
  })

  it.each([
    [apiError('Cannot deactivate yourself'), 'Cannot deactivate yourself'],
    [new Error('x'), 'Failed to update status'],
  ])('alerts when a status change fails (%#)', async (err, message) => {
    api.put.mockRejectedValue(err)
    await renderAdmin()
    fireEvent.click(row('bob smith').getByRole('button', { name: 'Activate' }))
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith(message))
  })

  it('confirms an untrusted email by re-saving it', async () => {
    await renderAdmin()
    window.confirm.mockReturnValueOnce(false)
    fireEvent.click(row('alice').getByRole('button', { name: 'Confirm email' }))
    expect(window.confirm).toHaveBeenCalledWith(
      'Confirm that alice@x.test belongs to "alice"? Their next SSO sign-in with this address will be linked to this account.',
    )
    expect(api.put).not.toHaveBeenCalled()

    fireEvent.click(row('alice').getByRole('button', { name: 'Confirm email' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/users/1', { email: 'alice@x.test' }))
    await waitFor(() => expect(getCalls('/users')).toHaveLength(2))
  })

  it.each([
    [apiError('Email taken'), 'Email taken'],
    [new Error('x'), 'Failed to confirm email'],
  ])('alerts when confirming an email fails (%#)', async (err, message) => {
    api.put.mockRejectedValue(err)
    await renderAdmin()
    fireEvent.click(row('alice').getByRole('button', { name: 'Confirm email' }))
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith(message))
  })

  it('soft-deletes a user after confirmation and refreshes both lists', async () => {
    await renderAdmin()
    window.confirm.mockReturnValueOnce(false)
    fireEvent.click(row('alice').getByRole('button', { name: 'Delete' }))
    expect(api.delete).not.toHaveBeenCalled()

    fireEvent.click(row('alice').getByRole('button', { name: 'Delete' }))
    expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining('Delete user "alice"?'))
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/users/1'))
    await waitFor(() => expect(getCalls('/users/deleted')).toHaveLength(1))
    expect(getCalls('/users')).toHaveLength(2)
    // The deleted tab badge picks up the prefetched list.
    expect(await card().findByRole('button', { name: 'Deleted (2)' })).toBeInTheDocument()
  })

  it.each([
    [apiError('Cannot delete yourself'), 'Cannot delete yourself'],
    [new Error('x'), 'Failed to delete user'],
  ])('alerts when deleting fails (%#)', async (err, message) => {
    api.delete.mockRejectedValue(err)
    await renderAdmin()
    fireEvent.click(row('carol').getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith(message))
  })

  it('creates a user from the add form', async () => {
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: '+ Add User' }))

    fireEvent.change(card().getByPlaceholderText('Username'), { target: { value: 'erin' } })
    fireEvent.change(card().getByPlaceholderText('Password'), { target: { value: 'supersecret' } })
    const form = card().getByPlaceholderText('Username').closest('form')
    fireEvent.change(within(form).getByRole('combobox'), { target: { value: 'viewer' } })
    fireEvent.click(card().getByRole('button', { name: 'Create' }))

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/users', { username: 'erin', password: 'supersecret', role: 'viewer' }),
    )
    await waitFor(() => expect(card().queryByPlaceholderText('Username')).not.toBeInTheDocument())
    expect(getCalls('/users')).toHaveLength(2)

    // Reopened form is reset.
    fireEvent.click(card().getByRole('button', { name: '+ Add User' }))
    expect(card().getByPlaceholderText('Username')).toHaveValue('')
  })

  it.each([
    [apiError('Username taken'), 'Username taken'],
    [new Error('x'), 'Failed to create user'],
  ])('shows create failures inline (%#)', async (err, message) => {
    api.post.mockRejectedValue(err)
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: '+ Add User' }))
    fireEvent.change(card().getByPlaceholderText('Username'), { target: { value: 'x' } })
    fireEvent.change(card().getByPlaceholderText('Password'), { target: { value: 'y' } })
    fireEvent.click(card().getByRole('button', { name: 'Create' }))
    expect(await card().findByText(message)).toBeInTheDocument()
    expect(card().getByPlaceholderText('Username')).toHaveValue('x')
  })

  it('invites an SSO user and toggles between the two forms', async () => {
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: '+ Add User' }))
    expect(card().getByPlaceholderText('Username')).toBeInTheDocument()

    fireEvent.click(card().getByRole('button', { name: 'Invite by email' }))
    expect(card().queryByPlaceholderText('Username')).not.toBeInTheDocument()
    expect(card().getByText(/No email is sent/)).toBeInTheDocument()

    fireEvent.change(card().getByPlaceholderText('Email'), { target: { value: 'fay@x.test' } })
    fireEvent.change(card().getByPlaceholderText('Display name (optional)'), { target: { value: 'Fay' } })
    const form = card().getByPlaceholderText('Email').closest('form')
    fireEvent.change(within(form).getByRole('combobox'), { target: { value: 'admin' } })
    fireEvent.click(card().getByRole('button', { name: 'Invite' }))

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/users/invite', { email: 'fay@x.test', display_name: 'Fay', role: 'admin' }),
    )
    await waitFor(() => expect(card().queryByPlaceholderText('Email')).not.toBeInTheDocument())
    expect(getCalls('/users')).toHaveLength(2)

    // Opening the add form closes the invite form.
    fireEvent.click(card().getByRole('button', { name: 'Invite by email' }))
    fireEvent.click(card().getByRole('button', { name: '+ Add User' }))
    expect(card().queryByPlaceholderText('Email')).not.toBeInTheDocument()
  })

  it('shows the one-time setup link an invite returns', async () => {
    api.post.mockResolvedValue({
      data: { id: 7, username: 'fay', setup_path: '/setup-password#token=tok', setup_expires_at: '2026-12-09T00:00:00Z' },
    })
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: 'Invite by email' }))
    fireEvent.change(card().getByPlaceholderText('Email'), { target: { value: 'fay@x.test' } })
    fireEvent.click(card().getByRole('button', { name: 'Invite' }))

    expect(await card().findByText('One-time setup link for fay')).toBeInTheDocument()
    const field = card().getByRole('textbox', { name: 'One-time setup link for fay' })
    expect(field).toHaveValue(`${window.location.origin}/setup-password#token=tok`)
    fireEvent.click(card().getByRole('button', { name: 'Close' }))
    expect(card().queryByText('One-time setup link for fay')).not.toBeInTheDocument()
  })

  it('issues a new setup link only for active users without a password', async () => {
    api.post.mockResolvedValue({
      data: { setup_path: '/setup-password#token=again', setup_expires_at: '2026-12-09T00:00:00Z' },
    })
    await renderAdmin()
    expect(row('alice').queryByRole('button', { name: 'Setup link' })).not.toBeInTheDocument()
    expect(row('bob smith').queryByRole('button', { name: 'Setup link' })).not.toBeInTheDocument()
    fireEvent.click(row('carol').getByRole('button', { name: 'Setup link' }))

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/users/3/setup-link'))
    expect(await card().findByRole('textbox', { name: 'One-time setup link for carol' }))
      .toHaveValue(`${window.location.origin}/setup-password#token=again`)
  })

  it.each([
    [apiError('Email already invited'), 'Email already invited'],
    [new Error('x'), 'Failed to invite user'],
  ])('shows invite failures inline (%#)', async (err, message) => {
    api.post.mockRejectedValue(err)
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: 'Invite by email' }))
    fireEvent.change(card().getByPlaceholderText('Email'), { target: { value: 'g@x.test' } })
    fireEvent.click(card().getByRole('button', { name: 'Invite' }))
    expect(await card().findByText(message)).toBeInTheDocument()
  })

  it('shows deleted users and hides the create actions on that tab', async () => {
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: 'Deleted' }))

    expect(await card().findByText('dave')).toBeInTheDocument()
    expect(card().getByRole('button', { name: 'Deleted (2)' })).toBeInTheDocument()
    expect(card().queryByRole('button', { name: '+ Add User' })).not.toBeInTheDocument()
    expect(card().queryByRole('button', { name: 'Invite by email' })).not.toBeInTheDocument()
    expect(card().queryByRole('link', { name: 'alice' })).not.toBeInTheDocument()

    const dave = within(card().getByText('dave').closest('tr'))
    expect(dave.getByText('Dave D')).toBeInTheDocument()
    expect(dave.getByText(new Date('2026-03-04T05:06:07Z').toLocaleString())).toBeInTheDocument()
    const anon = within(card().getByText('user #10').closest('tr'))
    expect(anon.getAllByText('—')).toHaveLength(2)

    fireEvent.click(card().getByRole('button', { name: 'Active (3)' }))
    expect(card().getByRole('link', { name: 'alice' })).toBeInTheDocument()
  })

  it('shows an empty deleted list, including for malformed responses', async () => {
    getRoutes['/users/deleted'] = { nope: 1 }
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: 'Deleted' }))
    expect(await card().findByText('No deleted users.')).toBeInTheDocument()
  })

  it('ignores a failing deleted-users fetch', async () => {
    getRoutes['/users/deleted'] = () => Promise.reject(new Error('down'))
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: 'Deleted' }))
    await waitFor(() => expect(getCalls('/users/deleted')).toHaveLength(1))
    expect(card().getByText('No deleted users.')).toBeInTheDocument()
  })

  it('restores a deleted user and reloads both lists', async () => {
    let resolve
    api.post.mockReturnValue(new Promise((r) => { resolve = r }))
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: 'Deleted' }))
    const dave = within((await card().findByText('dave')).closest('tr'))

    fireEvent.click(dave.getByRole('button', { name: 'Restore' }))
    expect(await dave.findByRole('button', { name: 'Restoring…' })).toBeDisabled()
    expect(api.post).toHaveBeenCalledWith('/users/9/restore', {})

    resolve({ data: {} })
    await waitFor(() => expect(dave.getByRole('button', { name: 'Restore' })).toBeEnabled())
    expect(getCalls('/users')).toHaveLength(2)
    expect(getCalls('/users/deleted')).toHaveLength(2)
  })

  it('prompts for a new username when the original is taken', async () => {
    api.post.mockRejectedValueOnce(apiError('taken', 409)).mockResolvedValueOnce({ data: {} })
    window.prompt.mockReturnValue('  dave2  ')
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: 'Deleted' }))
    fireEvent.click(within((await card().findByText('dave')).closest('tr')).getByRole('button', { name: 'Restore' }))

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/users/9/restore', { username: 'dave2' }))
    expect(window.prompt).toHaveBeenCalledWith(
      'Username "dave" is already in use. Enter a different username to restore the account under:',
      'dave-restored',
    )
    await waitFor(() => expect(getCalls('/users/deleted')).toHaveLength(2))
  })

  it('suggests a generic name when the original username is unknown', async () => {
    api.post.mockRejectedValueOnce(apiError('taken', 409))
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: 'Deleted' }))
    fireEvent.click(within((await card().findByText('user #10')).closest('tr')).getByRole('button', { name: 'Restore' }))
    await waitFor(() => expect(window.prompt).toHaveBeenCalledWith(expect.any(String), 'user-restored'))
  })

  it.each([[null], ['   ']])('aborts the retry when the prompt returns %j', async (answer) => {
    api.post.mockRejectedValueOnce(apiError('taken', 409))
    window.prompt.mockReturnValue(answer)
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: 'Deleted' }))
    const dave = within((await card().findByText('dave')).closest('tr'))
    fireEvent.click(dave.getByRole('button', { name: 'Restore' }))

    await waitFor(() => expect(window.prompt).toHaveBeenCalled())
    await waitFor(() => expect(dave.getByRole('button', { name: 'Restore' })).toBeEnabled())
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(window.alert).not.toHaveBeenCalled()
  })

  it.each([
    [apiError('Still taken'), 'Still taken'],
    [new Error('x'), 'Restore failed'],
  ])('alerts when the renamed retry fails (%#)', async (err, message) => {
    api.post.mockRejectedValueOnce(apiError('taken', 409)).mockRejectedValueOnce(err)
    window.prompt.mockReturnValue('dave3')
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: 'Deleted' }))
    fireEvent.click(within((await card().findByText('dave')).closest('tr')).getByRole('button', { name: 'Restore' }))
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith(message))
  })

  it.each([
    [apiError('Gone for good', 404), 'Gone for good'],
    [new Error('x'), 'Restore failed'],
  ])('alerts on other restore failures (%#)', async (err, message) => {
    api.post.mockRejectedValue(err)
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: 'Deleted' }))
    fireEvent.click(within((await card().findByText('dave')).closest('tr')).getByRole('button', { name: 'Restore' }))
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith(message))
    expect(window.prompt).not.toHaveBeenCalled()
  })

  it('empties the list when a reload returns no users', async () => {
    let calls = 0
    getRoutes['/users'] = () => Promise.resolve({ data: ++calls === 1 ? { users } : {} })
    await renderAdmin()
    fireEvent.change(row('alice').getByRole('combobox'), { target: { value: 'viewer' } })
    await waitFor(() => expect(card().queryByRole('link', { name: 'alice' })).not.toBeInTheDocument())
  })

  it('ignores a failing reload after a change', async () => {
    let calls = 0
    getRoutes['/users'] = () => (++calls === 1 ? Promise.resolve({ data: { users } }) : Promise.reject(new Error('down')))
    await renderAdmin()
    fireEvent.change(row('alice').getByRole('combobox'), { target: { value: 'viewer' } })
    await waitFor(() => expect(calls).toBe(2))
    // The stale list stays on screen.
    expect(card().getByRole('link', { name: 'alice' })).toBeInTheDocument()
  })
})

describe('Groups', () => {
  const groups = [
    { id: 1, name: 'Engineering', description: 'Builds things', member_count: 2 },
    { id: 2, name: 'Empty', description: '', member_count: 0 },
  ]
  const members = [
    { id: 11, username: 'alice', display_name: 'Alice A' },
    { id: 12, username: 'bob', display_name: null },
  ]
  const card = () => within(section('Groups'))
  // The group name sits inside the expand button; its parent row holds Delete.
  const header = (name) => within(card().getByText(name).closest('button').parentElement)

  beforeEach(() => {
    getRoutes['/groups'] = groups
    getRoutes['/groups/1/members'] = members
    getRoutes['/groups/2/members'] = []
    getRoutes['/users/search'] = [
      { id: 11, username: 'alice', display_name: 'Alice A', role: 'editor' },
      { id: 13, username: 'zed', display_name: null, role: 'viewer' },
    ]
  })

  it('shows an empty state', async () => {
    getRoutes['/groups'] = []
    await renderAdmin()
    expect(card().getByText('No groups yet.')).toBeInTheDocument()
  })

  it('lists groups with member counts and descriptions', async () => {
    await renderAdmin()
    expect(await card().findByText('Engineering')).toBeInTheDocument()
    expect(card().getByText('· 2 members')).toBeInTheDocument()
    expect(card().getByText('— Builds things')).toBeInTheDocument()
    expect(card().getByText('· 0 members')).toBeInTheDocument()
  })

  it('creates a group with trimmed fields and closes the form', async () => {
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: '+ New Group' }))
    fireEvent.change(card().getByPlaceholderText('Group name'), { target: { value: '  Design ' } })
    fireEvent.change(card().getByPlaceholderText('Description (optional)'), { target: { value: ' UI folks ' } })
    fireEvent.click(card().getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/groups', { name: 'Design', description: 'UI folks' }))
    await waitFor(() => expect(card().queryByPlaceholderText('Group name')).not.toBeInTheDocument())
    expect(getCalls('/groups')).toHaveLength(2)
  })

  it.each([
    [apiError('Group exists'), 'Group exists'],
    [new Error('x'), 'Failed to create group'],
  ])('shows create failures inline (%#)', async (err, message) => {
    api.post.mockRejectedValue(err)
    await renderAdmin()
    fireEvent.click(card().getByRole('button', { name: '+ New Group' }))
    fireEvent.change(card().getByPlaceholderText('Group name'), { target: { value: 'Dup' } })
    fireEvent.click(card().getByRole('button', { name: 'Create' }))
    expect(await card().findByText(message)).toBeInTheDocument()

    fireEvent.click(card().getByRole('button', { name: '+ New Group' }))
    expect(card().queryByPlaceholderText('Group name')).not.toBeInTheDocument()
  })

  it('deletes a group after confirmation', async () => {
    await renderAdmin()
    await card().findByText('Engineering')
    window.confirm.mockReturnValueOnce(false)
    fireEvent.click(header('Engineering').getByRole('button', { name: 'Delete' }))
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('Delete group "Engineering"?'))
    expect(api.delete).not.toHaveBeenCalled()

    fireEvent.click(header('Engineering').getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/groups/1'))
  })

  it.each([
    [apiError('In use'), 'In use'],
    [new Error('x'), 'Failed to delete group'],
  ])('alerts when deleting fails (%#)', async (err, message) => {
    api.delete.mockRejectedValue(err)
    await renderAdmin()
    await card().findByText('Engineering')
    fireEvent.click(header('Engineering').getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith(message))
  })

  it('expands a group to show and remove members, then collapses it', async () => {
    await renderAdmin()
    fireEvent.click(await card().findByText('Engineering'))

    expect(await card().findByText('Members')).toBeInTheDocument()
    expect(getCalls('/groups/1/members')).toHaveLength(1)
    const aliceItem = within(card().getByText('Alice A').closest('li'))
    expect(aliceItem.getByText('(alice)')).toBeInTheDocument()
    expect(card().getByText('bob')).toBeInTheDocument()

    fireEvent.click(aliceItem.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/groups/1/members/11'))
    await waitFor(() => expect(getCalls('/groups/1/members')).toHaveLength(2))

    fireEvent.click(card().getByText('Engineering'))
    await waitFor(() => expect(card().queryByText('Members')).not.toBeInTheDocument())
  })

  it.each([
    [apiError('Not a member'), 'Not a member'],
    [new Error('x'), 'Failed to remove member'],
  ])('alerts when removing a member fails (%#)', async (err, message) => {
    api.delete.mockRejectedValue(err)
    await renderAdmin()
    fireEvent.click(await card().findByText('Engineering'))
    fireEvent.click(within((await card().findByText('bob')).closest('li')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith(message))
  })

  it('keeps both groups open when the second is expanded before the first loads', async () => {
    let releaseFirst
    getRoutes['/groups/1/members'] = () => new Promise((resolve) => { releaseFirst = () => resolve({ data: members }) })
    await renderAdmin()
    fireEvent.click(await card().findByText('Engineering'))
    await waitFor(() => expect(releaseFirst).toBeDefined())
    fireEvent.click(card().getByText('Empty'))
    expect(await card().findByText('No members yet.')).toBeInTheDocument()

    releaseFirst()
    expect(await card().findByText('Alice A')).toBeInTheDocument()
    expect(card().getByText('No members yet.')).toBeInTheDocument()
  })

  it.each([
    [apiError('Group gone'), 'Group gone'],
    [new Error('x'), 'Failed to load group members'],
  ])('alerts and stays collapsed when members fail to load (%#)', async (err, message) => {
    getRoutes['/groups/1/members'] = () => Promise.reject(err)
    await renderAdmin()
    fireEvent.click(await card().findByText('Engineering'))
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith(message))
    expect(card().queryByText('Members')).not.toBeInTheDocument()
  })

  it('shows a placeholder for a group without members', async () => {
    await renderAdmin()
    fireEvent.click(await card().findByText('Empty'))
    expect(await card().findByText('No members yet.')).toBeInTheDocument()
  })

  it('searches users and adds a non-member', async () => {
    await renderAdmin()
    fireEvent.click(await card().findByText('Engineering'))
    const search = await card().findByPlaceholderText('Search users...')

    fireEvent.focus(search)
    fireEvent.change(search, { target: { value: ' ze ' } })
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith('/users/search', { params: { q: 'ze', limit: 10 } }),
    )
    expect(search).toHaveValue(' ze ')

    const zed = within((await card().findByText('zed')).closest('li'))
    expect(zed.getByText('[viewer]')).toBeInTheDocument()
    const aliceResult = within(card().getByText('[editor]').closest('li'))
    expect(aliceResult.getByRole('button', { name: 'Already a member' })).toBeDisabled()

    fireEvent.click(zed.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/groups/1/members', { user_id: 13 }))
    await waitFor(() => expect(getCalls('/groups/1/members')).toHaveLength(2))
  })

  it.each([
    [apiError('Already in group'), 'Already in group'],
    [new Error('x'), 'Failed to add member'],
  ])('alerts when adding a member fails (%#)', async (err, message) => {
    api.post.mockRejectedValue(err)
    await renderAdmin()
    fireEvent.click(await card().findByText('Engineering'))
    fireEvent.change(await card().findByPlaceholderText('Search users...'), { target: { value: 'z' } })
    fireEvent.click(within((await card().findByText('zed')).closest('li')).getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith(message))
  })

  it('clears results for a blank query or a failed search', async () => {
    await renderAdmin()
    fireEvent.click(await card().findByText('Engineering'))
    const search = await card().findByPlaceholderText('Search users...')

    fireEvent.change(search, { target: { value: 'z' } })
    expect(await card().findByText('zed')).toBeInTheDocument()
    fireEvent.change(search, { target: { value: '   ' } })
    await waitFor(() => expect(card().queryByText('zed')).not.toBeInTheDocument())
    expect(getCalls('/users/search')).toHaveLength(1)

    fireEvent.change(search, { target: { value: 'z' } })
    expect(await card().findByText('zed')).toBeInTheDocument()
    getRoutes['/users/search'] = () => Promise.reject(new Error('down'))
    fireEvent.change(search, { target: { value: 'ze' } })
    await waitFor(() => expect(card().queryByText('zed')).not.toBeInTheDocument())

    getRoutes['/users/search'] = null
    fireEvent.change(search, { target: { value: 'zed' } })
    await waitFor(() => expect(getCalls('/users/search')).toHaveLength(4))
    expect(card().queryByText('zed')).not.toBeInTheDocument()
  })

  it('scopes the search box to the active group', async () => {
    await renderAdmin()
    fireEvent.click(await card().findByText('Engineering'))
    await card().findByPlaceholderText('Search users...')
    fireEvent.click(card().getByText('Empty'))
    await waitFor(() => expect(card().getAllByPlaceholderText('Search users...')).toHaveLength(2))
    const [engSearch, emptySearch] = card().getAllByPlaceholderText('Search users...')

    fireEvent.change(emptySearch, { target: { value: 'z' } })
    expect(await card().findByText('zed')).toBeInTheDocument()
    expect(engSearch).toHaveValue('')

    // Focusing another group's box moves the active group and clears results.
    fireEvent.focus(engSearch)
    await waitFor(() => expect(card().queryByText('zed')).not.toBeInTheDocument())
    expect(emptySearch).toHaveValue('')
    expect(engSearch).toHaveValue('z')
  })
})
