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
import useSettings from '../store/useSettings'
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

describe('Admin access', () => {
  it('blocks non-admins before any section loads', () => {
    auth.user = { id: 2, role: 'editor' }
    render(<MemoryRouter><Admin /></MemoryRouter>)
    expect(screen.getByText('Admin access required.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Admin' })).not.toBeInTheDocument()
    expect(api.get).not.toHaveBeenCalled()
  })

  it('renders every admin section for an admin', async () => {
    await renderAdmin()
    expect(screen.getByRole('heading', { level: 1, name: 'Admin' })).toBeInTheDocument()
    for (const title of [
      'Site Settings', 'Email', 'Users', 'Groups', 'Templates', 'Library', 'Webhooks',
      'Import from Markdown', 'Backup & Restore', 'Site Export',
    ]) {
      expect(section(title)).toBeInTheDocument()
    }
  })
})

describe('Email', () => {
  beforeEach(() => {
    useSettings.setState({ email_enabled: true, digest_hour: 8 })
  })

  it('explains how to turn email on when SMTP is not configured', async () => {
    useSettings.setState({ email_enabled: false })
    await renderAdmin()
    const card = within(section('Email'))
    expect(card.getByText(/SMTP_HOST/)).toBeInTheDocument()
    expect(card.queryByRole('button', { name: 'Send test email' })).not.toBeInTheDocument()
  })

  it('saves the digest hour', async () => {
    api.put.mockImplementation((url, body) => Promise.resolve({ data: { ...useSettings.getState(), ...body } }))
    await renderAdmin()
    const card = within(section('Email'))

    fireEvent.change(card.getByLabelText('Digest send time (hour)'), { target: { value: '18' } })
    fireEvent.click(card.getByRole('button', { name: 'Save' }))

    expect(await card.findByText('Settings saved.')).toBeInTheDocument()
    expect(api.put).toHaveBeenCalledWith('/settings', { digest_hour: 18 })
    expect(useSettings.getState().digest_hour).toBe(18)
  })

  it('sends a test email and says where it went', async () => {
    api.post.mockResolvedValue({ data: { sent_to: 'boss@example.test' } })
    await renderAdmin()
    const card = within(section('Email'))

    fireEvent.click(card.getByRole('button', { name: 'Send test email' }))

    expect(await card.findByText('Test email sent to boss@example.test.')).toBeInTheDocument()
    expect(api.post).toHaveBeenCalledWith('/settings/test-email')
  })

  it('shows why the test email failed', async () => {
    api.post.mockRejectedValue(apiError('Sending failed: relay down', 502))
    await renderAdmin()
    const card = within(section('Email'))
    fireEvent.click(card.getByRole('button', { name: 'Send test email' }))
    expect(await card.findByText('Sending failed: relay down')).toHaveClass('text-red-600')
  })
})

describe('Site settings', () => {
  beforeEach(() => {
    useSettings.setState({
      site_name: 'Team Wiki',
      login_title: 'Welcome',
      login_subtitle: 'Sign in please',
      home_page_slug: 'home1234',
      footer_text: 'Made by us',
      session_days: 7,
      session_auto_renew: false,
      max_upload_mb: 20,
      password_min_length: 10,
    })
  })

  it('prefills the form from the settings store', async () => {
    await renderAdmin()
    const card = within(section('Site Settings'))
    expect(card.getByDisplayValue('Team Wiki')).toBeInTheDocument()
    expect(card.getByDisplayValue('Welcome')).toBeInTheDocument()
    expect(card.getByDisplayValue('Sign in please')).toBeInTheDocument()
    expect(card.getByDisplayValue('home1234')).toBeInTheDocument()
    expect(card.getByDisplayValue('Made by us')).toBeInTheDocument()
    expect(card.getByDisplayValue('7')).toBeInTheDocument()
    expect(card.getByDisplayValue('10')).toBeInTheDocument()
    expect(card.getByRole('checkbox', { name: 'Keep active users signed in' })).not.toBeChecked()
  })

  it('saves edited fields with numeric values coerced', async () => {
    api.put.mockImplementation((url, body) => Promise.resolve({ data: body }))
    await renderAdmin()
    const card = within(section('Site Settings'))

    fireEvent.change(card.getByDisplayValue('Team Wiki'), { target: { value: 'Ops Wiki' } })
    fireEvent.change(card.getByDisplayValue('Welcome'), { target: { value: 'Hello' } })
    fireEvent.change(card.getByDisplayValue('Sign in please'), { target: { value: 'Go on' } })
    fireEvent.change(card.getByDisplayValue('home1234'), { target: { value: 'start' } })
    fireEvent.change(card.getByDisplayValue('Made by us'), { target: { value: 'Footer!' } })
    fireEvent.change(card.getByDisplayValue('7'), { target: { value: '30' } })
    fireEvent.change(card.getByDisplayValue('20'), { target: { value: '50' } })
    fireEvent.change(card.getByDisplayValue('10'), { target: { value: '12' } })
    fireEvent.click(card.getByRole('checkbox', { name: 'Keep active users signed in' }))
    fireEvent.click(card.getByRole('button', { name: 'Save' }))

    expect(await card.findByText('Settings saved.')).toBeInTheDocument()
    expect(api.put).toHaveBeenCalledWith('/settings', {
      site_name: 'Ops Wiki',
      login_title: 'Hello',
      login_subtitle: 'Go on',
      home_page_slug: 'start',
      footer_text: 'Footer!',
      session_days: 30,
      session_auto_renew: true,
      max_upload_mb: 50,
      password_min_length: 12,
    })
    expect(useSettings.getState().site_name).toBe('Ops Wiki')
  })

  it('disables the button while saving', async () => {
    let resolve
    api.put.mockReturnValue(new Promise((r) => { resolve = r }))
    await renderAdmin()
    const card = within(section('Site Settings'))

    fireEvent.click(card.getByRole('button', { name: 'Save' }))
    expect(await card.findByRole('button', { name: 'Saving…' })).toBeDisabled()

    resolve({ data: {} })
    expect(await card.findByText('Settings saved.')).toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('shows the server detail when saving fails', async () => {
    api.put.mockRejectedValue(apiError('Bad slug'))
    await renderAdmin()
    const card = within(section('Site Settings'))
    fireEvent.click(card.getByRole('button', { name: 'Save' }))
    expect(await card.findByText('Bad slug')).toHaveClass('text-red-600')
  })

  it('falls back to a generic save error', async () => {
    api.put.mockRejectedValue(new Error('offline'))
    await renderAdmin()
    const card = within(section('Site Settings'))
    fireEvent.click(card.getByRole('button', { name: 'Save' }))
    expect(await card.findByText('Failed to save settings')).toBeInTheDocument()
  })
})

describe('Webhooks', () => {
  const hooks = [
    { id: 1, name: 'Slack', url: 'https://hooks.example/slack', events: 'page.created,page.updated', is_active: 1 },
    { id: 2, name: 'Audit', url: 'https://audit.example/in', events: 'page.deleted', is_active: false },
  ]

  it('shows an empty state', async () => {
    await renderAdmin()
    expect(within(section('Webhooks')).getByText('No webhooks configured.')).toBeInTheDocument()
  })

  it('treats a non-array response as empty', async () => {
    getRoutes['/webhooks'] = { unexpected: true }
    await renderAdmin()
    expect(within(section('Webhooks')).getByText('No webhooks configured.')).toBeInTheDocument()
  })

  it('lists hooks with their status', async () => {
    getRoutes['/webhooks'] = hooks
    await renderAdmin()
    const card = within(section('Webhooks'))
    const slack = within(card.getByText('Slack').closest('tr'))
    expect(slack.getByText('https://hooks.example/slack')).toHaveAttribute('title', 'https://hooks.example/slack')
    expect(slack.getByText('page.created,page.updated')).toBeInTheDocument()
    expect(slack.getByText('Active')).toBeInTheDocument()
    expect(slack.getByRole('button', { name: 'Disable' })).toBeInTheDocument()

    const audit = within(card.getByText('Audit').closest('tr'))
    expect(audit.getByText('Disabled')).toBeInTheDocument()
    expect(audit.getByRole('button', { name: 'Enable' })).toBeInTheDocument()
  })

  it('toggles a hook on and off and reloads the list', async () => {
    getRoutes['/webhooks'] = hooks
    await renderAdmin()
    const card = within(section('Webhooks'))

    fireEvent.click(within(card.getByText('Slack').closest('tr')).getByRole('button', { name: 'Disable' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/webhooks/1', { is_active: false }))

    fireEvent.click(within(card.getByText('Audit').closest('tr')).getByRole('button', { name: 'Enable' }))
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/webhooks/2', { is_active: true }))
    await waitFor(() => expect(getCalls('/webhooks')).toHaveLength(3))
  })

  it.each([
    ['a malformed', () => Promise.resolve({ data: 'oops' }), true],
    ['a failed', () => Promise.reject(new Error('down')), false],
  ])('handles %s reload after a change', async (_label, reload, emptied) => {
    let calls = 0
    getRoutes['/webhooks'] = () => (++calls === 1 ? Promise.resolve({ data: hooks }) : reload())
    await renderAdmin()
    const card = within(section('Webhooks'))
    fireEvent.click(within(card.getByText('Slack').closest('tr')).getByRole('button', { name: 'Disable' }))
    await waitFor(() => expect(calls).toBe(2))
    if (emptied) {
      expect(await card.findByText('No webhooks configured.')).toBeInTheDocument()
    } else {
      expect(card.getByText('Slack')).toBeInTheDocument()
    }
  })

  it('alerts when toggling fails', async () => {
    getRoutes['/webhooks'] = hooks
    api.put.mockRejectedValueOnce(apiError('Nope')).mockRejectedValueOnce(new Error('x'))
    await renderAdmin()
    const card = within(section('Webhooks'))

    fireEvent.click(within(card.getByText('Slack').closest('tr')).getByRole('button', { name: 'Disable' }))
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith('Nope'))
    fireEvent.click(within(card.getByText('Slack').closest('tr')).getByRole('button', { name: 'Disable' }))
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith('Failed to update webhook'))
  })

  it('deletes a hook only after confirmation', async () => {
    getRoutes['/webhooks'] = hooks
    await renderAdmin()
    const row = within(within(section('Webhooks')).getByText('Slack').closest('tr'))

    window.confirm.mockReturnValueOnce(false)
    fireEvent.click(row.getByRole('button', { name: 'Delete' }))
    expect(window.confirm).toHaveBeenCalledWith('Delete webhook "Slack"?')
    expect(api.delete).not.toHaveBeenCalled()

    fireEvent.click(row.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/webhooks/1'))
    await waitFor(() => expect(getCalls('/webhooks')).toHaveLength(2))
  })

  it('alerts when deleting fails', async () => {
    getRoutes['/webhooks'] = hooks
    api.delete.mockRejectedValueOnce(apiError('Locked')).mockRejectedValueOnce(new Error('x'))
    await renderAdmin()
    const row = within(within(section('Webhooks')).getByText('Slack').closest('tr'))

    fireEvent.click(row.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith('Locked'))
    fireEvent.click(row.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith('Failed to delete webhook'))
  })

  it('validates the create form', async () => {
    await renderAdmin()
    const card = within(section('Webhooks'))
    fireEvent.click(card.getByRole('button', { name: '+ Add Webhook' }))

    fireEvent.click(card.getByRole('button', { name: 'Create' }))
    expect(card.getByRole('alert')).toHaveTextContent('Name, URL, and at least one event are required.')

    fireEvent.change(card.getByPlaceholderText('Name (e.g. Slack notifier)'), { target: { value: 'Hook' } })
    fireEvent.change(card.getByPlaceholderText('https://example.com/hook'), { target: { value: 'https://x.test' } })
    for (const ev of ['page.created', 'page.updated', 'page.deleted', 'page.review_due']) {
      fireEvent.click(card.getByRole('checkbox', { name: ev }))
    }
    fireEvent.click(card.getByRole('button', { name: 'Create' }))
    expect(card.getByRole('alert')).toBeInTheDocument()
    expect(api.post).not.toHaveBeenCalled()
  })

  it('creates a hook with the selected events and closes the form', async () => {
    await renderAdmin()
    const card = within(section('Webhooks'))
    fireEvent.click(card.getByRole('button', { name: '+ Add Webhook' }))

    fireEvent.change(card.getByPlaceholderText('Name (e.g. Slack notifier)'), { target: { value: '  Notifier  ' } })
    fireEvent.change(card.getByPlaceholderText('https://example.com/hook'), { target: { value: ' https://n.test/h ' } })
    fireEvent.click(card.getByRole('checkbox', { name: 'page.updated' }))
    fireEvent.click(card.getByRole('checkbox', { name: 'page.review_due' }))
    fireEvent.click(card.getByRole('checkbox', { name: 'page.updated' }))
    fireEvent.click(card.getByRole('button', { name: 'Create' }))

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/webhooks', {
        name: 'Notifier',
        url: 'https://n.test/h',
        events: 'page.created,page.deleted,page.updated',
        is_active: true,
      }),
    )
    await waitFor(() => expect(card.queryByPlaceholderText('Name (e.g. Slack notifier)')).not.toBeInTheDocument())
    await waitFor(() => expect(getCalls('/webhooks')).toHaveLength(2))
  })

  it('shows create errors and can be cancelled', async () => {
    api.post.mockRejectedValueOnce(apiError('URL not allowed')).mockRejectedValueOnce(new Error('x'))
    await renderAdmin()
    const card = within(section('Webhooks'))
    fireEvent.click(card.getByRole('button', { name: '+ Add Webhook' }))
    fireEvent.change(card.getByPlaceholderText('Name (e.g. Slack notifier)'), { target: { value: 'N' } })
    fireEvent.change(card.getByPlaceholderText('https://example.com/hook'), { target: { value: 'https://n.test' } })

    fireEvent.click(card.getByRole('button', { name: 'Create' }))
    expect(await card.findByRole('alert')).toHaveTextContent('URL not allowed')
    fireEvent.click(card.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(card.getByRole('alert')).toHaveTextContent('Failed to create webhook'))

    fireEvent.click(card.getByRole('button', { name: 'Cancel' }))
    expect(card.queryByPlaceholderText('Name (e.g. Slack notifier)')).not.toBeInTheDocument()
    // Reopening starts from a clean form.
    fireEvent.click(card.getByRole('button', { name: '+ Add Webhook' }))
    expect(card.getByPlaceholderText('Name (e.g. Slack notifier)')).toHaveValue('')
    expect(card.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('Import', () => {
  const tree = [
    { id: 1, slug: 'root0001', title: 'Handbook', children: [
      { id: 2, slug: 'child001', title: 'Onboarding', children: [] },
    ] },
    { id: 3, slug: 'other001', title: 'Other' },
  ]

  function pickFile(card, name = 'notes.zip') {
    const input = card.container.querySelector('input[type="file"]')
    const file = new File(['data'], name, { type: 'application/zip' })
    fireEvent.change(input, { target: { files: [file] } })
    return { input, file }
  }

  function withinCard(title) {
    const el = section(title)
    return { ...within(el), container: el }
  }

  it('lists the page tree, indented, as import parents', async () => {
    getRoutes['/pages/tree'] = tree
    await renderAdmin()
    const card = withinCard('Import from Markdown')
    const parent = card.getByLabelText('Import under')
    await waitFor(() => expect(within(parent).getAllByRole('option')).toHaveLength(4))
    const labels = within(parent).getAllByRole('option').map((o) => o.textContent)
    // Nested pages are indented with non-breaking spaces.
    expect(labels).toEqual(['Top level', 'Handbook', '\u00a0\u00a0Onboarding', 'Other'])
    const sources = within(card.getByLabelText('Source')).getAllByRole('option').map((o) => o.textContent)
    expect(sources).toContain('Notion (Markdown & CSV export)')
    expect(sources).toHaveLength(6)
  })

  it('does nothing without a file', async () => {
    await renderAdmin()
    fireEvent.click(withinCard('Import from Markdown').getByRole('button', { name: 'Import' }))
    expect(api.post).not.toHaveBeenCalled()
  })

  it('uploads with the chosen source and parent and shows the report', async () => {
    getRoutes['/pages/tree'] = tree
    api.post.mockResolvedValue({
      data: {
        pages_created: 3,
        media_imported: 1,
        root_pages: [{ slug: 'newpage1', title: 'Imported Root' }],
        warnings: [
          { file: 'a.md', message: 'broken link' },
          { message: 'general note' },
        ],
        warnings_truncated: 4,
      },
    })
    await renderAdmin()
    const card = withinCard('Import from Markdown')
    await waitFor(() => expect(within(card.getByLabelText('Import under')).getAllByRole('option')).toHaveLength(4))

    fireEvent.change(card.getByLabelText('Source'), { target: { value: 'obsidian' } })
    fireEvent.change(card.getByLabelText('Import under'), { target: { value: 'child001' } })
    const { input, file } = pickFile(card)
    fireEvent.click(card.getByRole('button', { name: 'Import' }))

    expect(await card.findByText('Imported 3 pages and 1 files.')).toBeInTheDocument()
    const [url, body] = api.post.mock.calls[0]
    expect(url).toBe('/import')
    expect(body.get('file')).toBe(file)
    expect(body.get('source')).toBe('obsidian')
    expect(body.get('parent_slug')).toBe('child001')
    expect(input.value).toBe('')

    expect(card.getByRole('link', { name: 'Imported Root' })).toHaveAttribute('href', '/page/newpage1')
    expect(card.getByText('6 warnings')).toBeInTheDocument()
    expect(card.getByText('a.md').tagName).toBe('CODE')
    expect(card.getByText('broken link')).toBeInTheDocument()
    expect(card.getByText('general note')).toBeInTheDocument()
    expect(card.getByText('…and 4 more')).toBeInTheDocument()
    // The tree is refreshed so the new pages show up as parents.
    await waitFor(() => expect(getCalls('/pages/tree')).toHaveLength(2))
  })

  it('omits parent_slug for top-level imports and hides empty warnings', async () => {
    api.post.mockResolvedValue({
      data: { pages_created: 1, media_imported: 0, root_pages: [], warnings: [], warnings_truncated: 0 },
    })
    await renderAdmin()
    const card = withinCard('Import from Markdown')
    pickFile(card, 'note.md')
    fireEvent.click(card.getByRole('button', { name: 'Import' }))

    expect(await card.findByText('Imported 1 pages and 0 files.')).toBeInTheDocument()
    const body = api.post.mock.calls[0][1]
    expect(body.get('source')).toBe('auto')
    expect(body.has('parent_slug')).toBe(false)
    expect(card.queryByText(/warning/)).not.toBeInTheDocument()
  })

  it('shows a busy state and then the error detail', async () => {
    let reject
    api.post.mockReturnValue(new Promise((_, r) => { reject = r }))
    await renderAdmin()
    const card = withinCard('Import from Markdown')
    pickFile(card)
    fireEvent.click(card.getByRole('button', { name: 'Import' }))

    expect(await card.findByRole('button', { name: 'Importing...' })).toBeDisabled()
    reject(apiError('Zip is corrupt'))
    expect(await card.findByText('Zip is corrupt')).toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Import' })).toBeEnabled()
  })

  it('falls back to a generic error and tolerates tree fetch failures', async () => {
    getRoutes['/pages/tree'] = () => Promise.reject(new Error('tree down'))
    api.post.mockRejectedValue(new Error('x'))
    await renderAdmin()
    const card = withinCard('Import from Markdown')
    expect(within(card.getByLabelText('Import under')).getAllByRole('option')).toHaveLength(1)
    pickFile(card)
    fireEvent.click(card.getByRole('button', { name: 'Import' }))
    expect(await card.findByText('Import failed')).toBeInTheDocument()
  })
})

describe('Backup & restore', () => {
  function pickBackup(el) {
    const file = new File(['zip'], 'backup.zip', { type: 'application/zip' })
    fireEvent.change(el.querySelector('input[type="file"]'), { target: { files: [file] } })
    return file
  }

  it('opens the backup download in a new tab', async () => {
    await renderAdmin()
    fireEvent.click(within(section('Backup & Restore')).getByRole('button', { name: 'Download Backup' }))
    expect(window.open).toHaveBeenCalledWith('/api/backup', '_blank')
  })

  it('ignores restore without a file or without confirmation', async () => {
    await renderAdmin()
    const el = section('Backup & Restore')
    const restore = within(el).getByRole('button', { name: 'Restore' })

    fireEvent.click(restore)
    expect(window.confirm).not.toHaveBeenCalled()

    pickBackup(el)
    window.confirm.mockReturnValueOnce(false)
    fireEvent.click(restore)
    expect(window.confirm).toHaveBeenCalledWith('This will replace all data. Are you sure?')
    expect(api.post).not.toHaveBeenCalled()
  })

  it('uploads the backup and schedules a reload', async () => {
    const timeoutSpy = vi.spyOn(window, 'setTimeout')
    let resolve
    api.post.mockReturnValue(new Promise((r) => { resolve = r }))
    await renderAdmin()
    const el = section('Backup & Restore')
    const file = pickBackup(el)

    fireEvent.click(within(el).getByRole('button', { name: 'Restore' }))
    expect(await within(el).findByRole('button', { name: 'Restoring...' })).toBeDisabled()
    resolve({ data: {} })

    expect(await within(el).findByText('Backup restored successfully. Reloading...')).toBeInTheDocument()
    const [url, body] = api.post.mock.calls[0]
    expect(url).toBe('/backup/restore')
    expect(body.get('file')).toBe(file)
    expect(timeoutSpy).toHaveBeenCalledWith(expect.any(Function), 1500)
    // Cancel the pending reload: jsdom cannot navigate.
    const reloadCall = timeoutSpy.mock.calls.find(([, ms]) => ms === 1500)
    clearTimeout(timeoutSpy.mock.results[timeoutSpy.mock.calls.indexOf(reloadCall)].value)
  })

  it.each([
    [apiError('Not a JustWiki backup'), 'Not a JustWiki backup'],
    [new Error('x'), 'Restore failed'],
  ])('reports restore failures (%#)', async (err, message) => {
    api.post.mockRejectedValue(err)
    await renderAdmin()
    const el = section('Backup & Restore')
    pickBackup(el)
    fireEvent.click(within(el).getByRole('button', { name: 'Restore' }))
    expect(await within(el).findByText(message)).toHaveClass('text-red-600')
  })
})

describe('Site export', () => {
  it('opens the static export in a new tab', async () => {
    await renderAdmin()
    fireEvent.click(within(section('Site Export')).getByRole('button', { name: 'Export Static Site (.zip)' }))
    expect(window.open).toHaveBeenCalledWith('/api/export/site?format=html', '_blank')
  })
})
