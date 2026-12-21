import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// Every test renders the full admin page and scopes its queries to one
// section card. All network traffic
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
import useAsk from '../store/useAsk'
import i18n from '../i18n'
import Admin from './Admin'

const GET_DEFAULTS = {
  '/users': { users: [] },
  '/users/deleted': [],
  '/groups': [],
  '/templates': [],
  '/media': [],
  '/webhooks': [],
  '/pages/tree': [],
  '/backup/auto': autoBackupStatus(),
  '/backup/git': gitBackupStatus(),
  '/sync-targets': [],
}

function gitBackupStatus(overrides = {}) {
  return {
    enabled: false,
    remote: '',
    branch: 'main',
    interval_hours: 24,
    token_set: false,
    warnings: [],
    running: false,
    last_success_at: null,
    last_commit: null,
    error: null,
    ...overrides,
  }
}

function autoBackupStatus(overrides = {}) {
  return {
    enabled: true,
    interval_hours: 24,
    keep: 7,
    dir: '/app/data/backups',
    default_dir: '/app/data/backups',
    warnings: [],
    running: false,
    last_success_at: null,
    error: null,
    list_error: null,
    backups: [],
    ...overrides,
  }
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
  return screen.getByRole('heading', { level: 2, name: title }).closest('section')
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
      mfa_enforcement: 'off',
      default_language: '',
    })
    useAsk.setState(useAsk.getInitialState(), true)
  })

  afterEach(async () => {
    localStorage.clear()
    await act(() => i18n.changeLanguage('en'))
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
    fireEvent.change(card.getByRole('combobox', { name: 'Require two-step verification' }), { target: { value: 'admins' } })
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
      mfa_enforcement: 'admins',
      default_language: '',
    })
    expect(useSettings.getState().site_name).toBe('Ops Wiki')
  })

  it('sets the default language, with following the browser as the first option', async () => {
    api.put.mockImplementation((url, body) => Promise.resolve({ data: body }))
    await renderAdmin()
    const card = within(section('Site Settings'))
    const select = card.getByRole('combobox', { name: 'Default language' })
    expect(select).toHaveValue('')
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual([
      "Each visitor's browser language", 'English', '正體中文', '日本語', '한국어',
    ])

    fireEvent.change(select, { target: { value: 'ja' } })
    fireEvent.click(card.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(api.put.mock.calls[0][1]).toMatchObject({ default_language: 'ja' }))
    // The admin has no language of their own picked in this test, so the page follows the new default.
    await waitFor(() => expect(i18n.language).toBe('ja'))
  })

  it('offers the visitor Q&A setting only on a wiki with the built-in Q&A', async () => {
    await renderAdmin()
    expect(within(section('Site Settings')).queryByRole('checkbox', { name: 'Let visitors ask questions' })).toBeNull()
  })

  it('saves the visitor Q&A setting when the built-in Q&A is on', async () => {
    useAsk.setState({ status: { loaded: true, enabled: true, available: true, start_hint: '' } })
    api.put.mockImplementation((url, body) => Promise.resolve({ data: body }))
    await renderAdmin()
    const card = within(section('Site Settings'))

    fireEvent.click(card.getByRole('checkbox', { name: 'Let visitors ask questions' }))
    fireEvent.click(card.getByRole('button', { name: 'Save' }))

    expect(await card.findByText('Settings saved.')).toBeInTheDocument()
    expect(api.put.mock.calls[0][1]).toMatchObject({ ask_allow_guests: true })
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

describe('Scheduled backups', () => {
  const backups = [
    { name: 'just-wiki-backup-20261202T030000Z.zip', size: 2 * 1024 * 1024, created_at: '2026-12-02T03:00:00+00:00' },
    { name: 'just-wiki-backup-20261201T030000Z.zip', size: 1024 * 1024, created_at: '2026-12-01T03:00:00+00:00' },
  ]
  const card = () => within(section('Backup & Restore'))

  it('lists the backups newest first, each with a download link', async () => {
    getRoutes['/backup/auto'] = autoBackupStatus({ backups, last_success_at: backups[0].created_at })
    await renderAdmin()
    const list = await card().findByRole('list', { name: 'Backups' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText('2.0 MB')).toBeInTheDocument()
    expect(within(rows[0]).getByRole('link', { name: /Download/ }))
      .toHaveAttribute('href', `/api/backup/auto/files/${backups[0].name}`)
    expect(within(rows[1]).getByRole('link', { name: /Download/ }))
      .toHaveAttribute('href', `/api/backup/auto/files/${backups[1].name}`)
    expect(card().getByText(/Last backup/)).toBeInTheDocument()
  })

  it('keeps a long backup history in its own scrolling area', async () => {
    getRoutes['/backup/auto'] = autoBackupStatus({ backups })
    await renderAdmin()
    const scroller = (await card().findByRole('list', { name: 'Backups' })).closest('[data-scroll]')
    expect(scroller).toHaveClass('overflow-y-auto')
    expect(scroller.className).toMatch(/max-h-/)
  })

  it('says when there are no backups yet', async () => {
    await renderAdmin()
    expect(await card().findByText('No backups in this folder yet. Back up now to make the first one.')).toBeInTheDocument()
  })

  it('backs up now, disabling the button until the new backup is listed', async () => {
    let resolve
    api.post.mockImplementation((url) => (url === '/backup/auto/run'
      ? new Promise((r) => { resolve = r })
      : Promise.resolve({ data: {} })))
    await renderAdmin()
    fireEvent.click(await card().findByRole('button', { name: 'Back up now' }))
    expect(await card().findByRole('button', { name: 'Backing up...' })).toBeDisabled()

    resolve({ data: autoBackupStatus({ backups: [backups[0]], last_success_at: backups[0].created_at }) })

    expect(await card().findByText('Backup created')).toBeInTheDocument()
    expect(card().getByRole('button', { name: 'Back up now' })).toBeEnabled()
    expect(within(card().getByRole('list', { name: 'Backups' })).getAllByRole('listitem')).toHaveLength(1)
  })

  it('shows why backing up now failed', async () => {
    api.post.mockRejectedValue(apiError({ code: 'backup_failed', message: 'No space left on device' }, 500))
    await renderAdmin()
    fireEvent.click(await card().findByRole('button', { name: 'Back up now' }))
    expect(await card().findByText('Backup failed: No space left on device')).toBeInTheDocument()
  })

  it('disables backing up now while a scheduled backup is running', async () => {
    getRoutes['/backup/auto'] = autoBackupStatus({ running: true })
    await renderAdmin()
    expect(await card().findByRole('button', { name: 'Backing up...' })).toBeDisabled()
  })

  it('saves the schedule and folder', async () => {
    api.put.mockResolvedValue({ data: autoBackupStatus({ enabled: false, interval_hours: 6, keep: 3, dir: '/mnt/nas/wiki' }) })
    await renderAdmin()
    const el = card()
    fireEvent.click(await el.findByRole('checkbox', { name: 'Back up on a schedule' }))
    fireEvent.change(el.getByRole('spinbutton', { name: 'Hours between backups' }), { target: { value: '6' } })
    fireEvent.change(el.getByRole('spinbutton', { name: 'Backups to keep' }), { target: { value: '3' } })
    fireEvent.change(el.getByRole('textbox', { name: 'Backup folder' }), { target: { value: '/mnt/nas/wiki' } })
    fireEvent.click(el.getByRole('button', { name: 'Save backup settings' }))

    expect(await el.findByText('Backup settings saved')).toBeInTheDocument()
    expect(api.put).toHaveBeenCalledWith('/backup/auto', {
      enabled: false, interval_hours: 6, keep: 3, dir: '/mnt/nas/wiki',
    })
    expect(el.getByText('Scheduled backups are off.')).toBeInTheDocument()
  })

  it('warns before a lower limit drops the oldest backups', async () => {
    const third = { name: 'just-wiki-backup-20261130T030000Z.zip', size: 1024, created_at: '2026-11-30T03:00:00+00:00' }
    getRoutes['/backup/auto'] = autoBackupStatus({ backups: [...backups, third], keep: 7 })
    await renderAdmin()
    const keep = await card().findByRole('spinbutton', { name: 'Backups to keep' })
    expect(card().queryByText(/oldest/)).not.toBeInTheDocument()
    fireEvent.change(keep, { target: { value: '1' } })
    expect(card().getByText('The next backup deletes the oldest 2.')).toBeInTheDocument()
    fireEvent.change(keep, { target: { value: '2' } })
    expect(card().getByText('The next backup deletes the oldest backup.')).toBeInTheDocument()
    fireEvent.change(keep, { target: { value: '3' } })
    expect(card().queryByText(/oldest/)).not.toBeInTheDocument()
  })

  it('reports failures as alerts', async () => {
    api.post.mockRejectedValue(apiError({ code: 'backup_failed', message: 'Disk full' }, 500))
    await renderAdmin()
    fireEvent.click(await card().findByRole('button', { name: 'Back up now' }))
    expect(await card().findByRole('alert')).toHaveTextContent('Backup failed: Disk full')
  })

  it('explains a folder the server refused', async () => {
    api.put.mockRejectedValue(apiError({ code: 'dir_not_writable', message: 'Permission denied' }, 400))
    await renderAdmin()
    const el = card()
    const folder = await el.findByRole('textbox', { name: 'Backup folder' })
    fireEvent.change(folder, { target: { value: '/root/x' } })
    fireEvent.click(el.getByRole('button', { name: 'Save backup settings' }))

    const error = await el.findByText("Can't write to this folder: Permission denied")
    expect(folder).toHaveAttribute('aria-invalid', 'true')
    expect(folder.getAttribute('aria-describedby')).toContain(error.id)

    fireEvent.change(folder, { target: { value: '/mnt/nas' } })
    expect(el.queryByText("Can't write to this folder: Permission denied")).not.toBeInTheDocument()
    expect(folder).not.toHaveAttribute('aria-invalid')
  })

  it('warns about a folder that would not survive a disk or container loss', async () => {
    getRoutes['/backup/auto'] = autoBackupStatus({ warnings: ['same_disk', 'not_on_volume'] })
    await renderAdmin()
    expect(await card().findByText(/same disk as the database/)).toBeInTheDocument()
    expect(card().getByText(/not on a mounted volume/)).toBeInTheDocument()
  })

  it('shows the last failure and an unreadable folder', async () => {
    getRoutes['/backup/auto'] = autoBackupStatus({
      error: { at: '2026-12-02T03:00:00+00:00', message: 'Disk full' },
      list_error: 'Not a directory',
    })
    await renderAdmin()
    expect(await card().findByText(/The last backup failed .*: Disk full/)).toBeInTheDocument()
    expect(card().getByText("Can't read the backup folder: Not a directory")).toBeInTheDocument()
  })
})

describe('Git backup', () => {
  const COMMIT = '3f9a2c71d0e84b5a9c6f1e2d3b4a5c6d7e8f9a0b'
  const connected = (overrides) => gitBackupStatus({
    enabled: true,
    remote: 'https://github.com/team/wiki-backup.git',
    token_set: true,
    ...overrides,
  })
  const git = async () => within(await screen.findByRole('region', { name: 'Git backup' }))

  it('asks for a repository before anything can be pushed', async () => {
    await renderAdmin()
    const el = await git()
    expect(el.getByText('No repository yet. Add one below to push the first backup.')).toBeInTheDocument()
    expect(el.getByRole('button', { name: 'Push now' })).toBeDisabled()
    expect(el.getByText('Nothing pushed yet.')).toBeInTheDocument()
  })

  it('saves the repository, branch, token and schedule', async () => {
    api.put.mockResolvedValue({ data: connected({ branch: 'backups', interval_hours: 6 }) })
    await renderAdmin()
    const el = await git()
    fireEvent.click(el.getByRole('checkbox', { name: 'Push to git on a schedule' }))
    fireEvent.change(el.getByRole('spinbutton', { name: 'Hours between pushes' }), { target: { value: '6' } })
    fireEvent.change(el.getByRole('textbox', { name: 'Repository URL' }), {
      target: { value: ' https://github.com/team/wiki-backup.git ' },
    })
    fireEvent.change(el.getByRole('textbox', { name: 'Branch' }), { target: { value: 'backups' } })
    fireEvent.change(el.getByLabelText('Access token'), { target: { value: 'ghp_secret' } })
    fireEvent.click(el.getByRole('button', { name: 'Save git backup settings' }))

    expect(await el.findByText('Git backup settings saved')).toBeInTheDocument()
    expect(api.put).toHaveBeenCalledWith('/backup/git', {
      enabled: true,
      interval_hours: 6,
      remote: 'https://github.com/team/wiki-backup.git',
      branch: 'backups',
      token: 'ghp_secret',
    })
    expect(el.getByLabelText('Access token')).toHaveValue('')
    expect(el.getByLabelText('Access token')).toHaveAttribute('placeholder', 'Saved. Leave blank to keep it.')
  })

  it('keeps the saved token when the field is left blank, and can remove it', async () => {
    getRoutes['/backup/git'] = connected()
    api.put.mockResolvedValue({ data: connected() })
    await renderAdmin()
    const el = await git()
    fireEvent.click(el.getByRole('button', { name: 'Save git backup settings' }))
    await el.findByText('Git backup settings saved')
    expect(api.put.mock.calls[0][1]).not.toHaveProperty('token')

    api.put.mockResolvedValue({ data: connected({ token_set: false }) })
    fireEvent.click(el.getByRole('button', { name: 'Remove saved token' }))
    await waitFor(() => expect(api.put).toHaveBeenLastCalledWith('/backup/git', { token: '' }))
    expect(await el.findByText('Token removed')).toBeInTheDocument()
    expect(el.queryByRole('button', { name: 'Remove saved token' })).not.toBeInTheDocument()
  })

  it.each([
    ['remote_invalid', 'Repository URL', /Use an http:\/\/ or https:\/\/ address/],
    ['remote_required', 'Repository URL', 'Add a repository URL first.'],
    ['branch_invalid', 'Branch', 'Not a valid branch name.'],
  ])('ties a refused %s to its field', async (code, field, message) => {
    api.put.mockRejectedValue(apiError({ code, message: '' }, 400))
    await renderAdmin()
    const el = await git()
    fireEvent.click(el.getByRole('button', { name: 'Save git backup settings' }))

    const error = await el.findByText(message)
    const input = el.getByRole('textbox', { name: field })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input.getAttribute('aria-describedby')).toContain(error.id)
    fireEvent.change(input, { target: { value: 'x' } })
    expect(input).not.toHaveAttribute('aria-invalid')
  })

  it('pushes now and stamps the new commit', async () => {
    getRoutes['/backup/git'] = connected()
    let resolve
    api.post.mockImplementation((url) => (url === '/backup/git/run'
      ? new Promise((r) => { resolve = r })
      : Promise.resolve({ data: {} })))
    await renderAdmin()
    const el = await git()
    fireEvent.click(el.getByRole('button', { name: 'Push now' }))
    expect(await el.findByRole('button', { name: 'Pushing...' })).toBeDisabled()

    resolve({ data: connected({ last_commit: COMMIT, last_success_at: '2026-12-02T03:00:00+00:00' }) })

    expect(await el.findByText('Backup pushed')).toBeInTheDocument()
    expect(el.getByText('3f9a2c7')).toHaveAttribute('title', COMMIT)
    expect(el.getByText(/Last pushed/)).toBeInTheDocument()
    expect(el.getByText('github.com/team/wiki-backup.git')).toBeInTheDocument()
  })

  it('shows why a push failed', async () => {
    getRoutes['/backup/git'] = connected()
    api.post.mockRejectedValue(apiError({ code: 'backup_failed', message: 'Authentication failed' }, 500))
    await renderAdmin()
    fireEvent.click((await git()).getByRole('button', { name: 'Push now' }))
    expect(await (await git()).findByRole('alert')).toHaveTextContent('Push failed: Authentication failed')
  })

  it('warns about plain http and shows the last failure', async () => {
    getRoutes['/backup/git'] = connected({
      remote: 'http://gitea.lan/team/wiki.git',
      warnings: ['insecure_remote'],
      error: { at: '2026-12-02T03:00:00+00:00', message: 'Could not resolve host' },
    })
    await renderAdmin()
    const el = await git()
    expect(el.getByText(/sent unencrypted/)).toBeInTheDocument()
    expect(el.getByText(/The last push failed .*: Could not resolve host/)).toBeInTheDocument()
  })

  it('explains how to restore from the repository, in order', async () => {
    await renderAdmin()
    const steps = (await git()).getByRole('list', { name: 'Restoring from git' })
    const items = within(steps).getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(items[1]).toHaveTextContent('python3 restore.py')
  })
})

describe('Sync targets', () => {
  const COMMIT = '9c1e4f2ab3d4e5f60718293a4b5c6d7e8f901234'
  const target = (overrides = {}) => ({
    id: 1,
    name: 'Docs mirror',
    remote: 'https://github.com/team/docs-mirror.git',
    branch: 'main',
    scope_kind: 'subtree',
    scope_slug: 'aB3xK9pQ',
    scope_title: 'Product docs',
    format: 'jw',
    site_url: null,
    interval_hours: 24,
    enabled: true,
    token_set: true,
    warnings: [],
    running: false,
    last_success_at: null,
    last_commit: null,
    error: null,
    exported_count: 5,
    skipped: [],
    ...overrides,
  })
  const sync = async () => within(await screen.findByRole('region', { name: 'Sync targets' }))
  const row = async (name) => within((await sync()).getByRole('listitem', { name }))

  it('invites adding the first target', async () => {
    await renderAdmin()
    const el = await sync()
    expect(el.getByText('No sync targets yet. Add one to choose which pages go to which repository.')).toBeInTheDocument()
  })

  it('lists each target with its pages, repository and last push', async () => {
    getRoutes['/sync-targets'] = [
      target({ last_commit: COMMIT, last_success_at: '2026-12-02T03:00:00+00:00' }),
      target({
        id: 2, name: 'Handbook', scope_kind: 'public', scope_slug: null, scope_title: null,
        remote: 'http://gitea.lan/team/handbook.git', branch: 'mirror', enabled: false,
        exported_count: 1, warnings: ['insecure_remote'],
        error: { at: '2026-12-02T03:00:00+00:00', message: 'Authentication failed' },
        skipped: [{ slug: 'x1', title: 'Salaries' }, { slug: 'x2', title: 'HR rules' }],
      }),
    ]
    await renderAdmin()

    const docs = await row('Docs mirror')
    expect(docs.getByText('“Product docs” and the pages under it, 5 pages')).toBeInTheDocument()
    expect(docs.getByText('github.com/team/docs-mirror.git')).toBeInTheDocument()
    expect(docs.getByText('9c1e4f2')).toHaveAttribute('title', COMMIT)
    expect(docs.getByText(/Every 24 hours, last pushed/)).toBeInTheDocument()

    const handbook = await row('Handbook')
    expect(handbook.getByText('All public pages, 1 page')).toBeInTheDocument()
    expect(handbook.getByText('Failed')).toBeInTheDocument()
    expect(handbook.getByText('Only when pushed by hand, never pushed')).toBeInTheDocument()
    expect(handbook.getByText(/The last push failed .*: Authentication failed/)).toBeInTheDocument()
    expect(handbook.getByText(/sent unencrypted/)).toBeInTheDocument()
    expect(handbook.getByText('2 pages have their own permissions and are not pushed:')).toBeInTheDocument()
    expect(handbook.getByText('Salaries')).toBeInTheDocument()
  })

  it('adds a target for the public pages', async () => {
    api.post.mockResolvedValue({ data: target({ id: 7, name: 'Public site', scope_kind: 'public', scope_title: null }) })
    await renderAdmin()
    const el = await sync()
    fireEvent.click(el.getByRole('button', { name: 'Add sync target' }))
    const form = within(el.getByRole('form', { name: 'New sync target' }))
    fireEvent.change(form.getByRole('textbox', { name: 'Name' }), { target: { value: ' Public site ' } })
    fireEvent.click(form.getByRole('radio', { name: 'All public pages' }))
    fireEvent.change(form.getByRole('textbox', { name: 'Repository URL' }), {
      target: { value: 'https://github.com/team/public.git' },
    })
    fireEvent.change(form.getByLabelText('Access token'), { target: { value: 'ghp_secret' } })
    fireEvent.click(form.getByRole('button', { name: 'Save sync target' }))

    expect(await el.findByText('Sync target added')).toBeInTheDocument()
    expect(api.post).toHaveBeenCalledWith('/sync-targets', {
      name: 'Public site',
      format: 'jw',
      scope_kind: 'public',
      scope_slug: null,
      remote: 'https://github.com/team/public.git',
      branch: 'main',
      token: 'ghp_secret',
      enabled: false,
      interval_hours: 24,
    })
    expect(el.getByRole('listitem', { name: 'Public site' })).toBeInTheDocument()
    expect(el.queryByRole('form', { name: 'New sync target' })).not.toBeInTheDocument()
  })

  it('builds a static website of the public pages at the given address', async () => {
    api.post.mockResolvedValue({ data: target({ id: 8, name: 'Site', format: 'static', scope_kind: 'public' }) })
    await renderAdmin()
    const el = await sync()
    fireEvent.click(el.getByRole('button', { name: 'Add sync target' }))
    const form = within(el.getByRole('form', { name: 'New sync target' }))
    expect(form.getByRole('radio', { name: /Markdown files/ })).toBeChecked()
    expect(form.queryByRole('textbox', { name: 'Website address' })).toBeNull()
    fireEvent.change(form.getByRole('textbox', { name: 'Name' }), { target: { value: 'Site' } })
    fireEvent.click(form.getByRole('radio', { name: /static website/ }))
    // 靜態網站只能放公開頁面，不用再選範圍
    expect(form.queryByRole('radio', { name: 'A page and the pages under it' })).toBeNull()
    fireEvent.change(form.getByRole('textbox', { name: 'Website address' }), {
      target: { value: ' https://team.github.io/notes/ ' },
    })
    fireEvent.change(form.getByRole('textbox', { name: 'Repository URL' }), {
      target: { value: 'https://github.com/team/notes.git' },
    })
    fireEvent.click(form.getByRole('button', { name: 'Save sync target' }))

    expect(await el.findByText('Sync target added')).toBeInTheDocument()
    expect(api.post.mock.calls[0][1]).toMatchObject({
      format: 'static', scope_kind: 'public', scope_slug: null, site_url: 'https://team.github.io/notes/',
    })
  })

  it('shows a website address the server refuses next to the field', async () => {
    api.post.mockRejectedValue(apiError({ code: 'site_url_invalid', message: '' }, 400))
    await renderAdmin()
    const el = await sync()
    fireEvent.click(el.getByRole('button', { name: 'Add sync target' }))
    const form = within(el.getByRole('form', { name: 'New sync target' }))
    fireEvent.click(form.getByRole('radio', { name: /static website/ }))
    fireEvent.change(form.getByRole('textbox', { name: 'Website address' }), { target: { value: 'team.github.io' } })
    fireEvent.click(form.getByRole('button', { name: 'Save sync target' }))

    expect(await form.findByRole('alert')).toHaveTextContent('https://name.github.io/wiki/')
    expect(form.getByRole('textbox', { name: 'Website address' })).toHaveAttribute('aria-invalid', 'true')
  })

  it('lists a static website target with its address', async () => {
    getRoutes['/sync-targets'] = [target({
      format: 'static', scope_kind: 'public', site_url: 'https://team.github.io/notes/', exported_count: 3,
    })]
    await renderAdmin()
    const r = await row('Docs mirror')
    expect(r.getByText('Static website of all public pages, 3 pages')).toBeInTheDocument()
    expect(r.getByRole('link', { name: 'https://team.github.io/notes/' })).toHaveAttribute('href', 'https://team.github.io/notes/')
  })

  it('picks the starting page from the page tree', async () => {
    usePages.setState({ tree: [{ slug: 'root1', title: 'Product docs', children: [{ slug: 'kid1', title: 'Install', children: [] }] }] })
    getRoutes['/pages/tree'] = usePages.getState().tree
    api.post.mockResolvedValue({ data: target({ id: 9, name: 'Install docs', scope_slug: 'kid1', scope_title: 'Install' }) })
    await renderAdmin()
    const el = await sync()
    fireEvent.click(el.getByRole('button', { name: 'Add sync target' }))
    const form = within(el.getByRole('form', { name: 'New sync target' }))
    const page = form.getByRole('combobox', { name: 'Starting page' })
    expect(within(page).getAllByRole('option').map((o) => o.value)).toEqual(['', 'root1', 'kid1'])
    fireEvent.change(form.getByRole('textbox', { name: 'Name' }), { target: { value: 'Install docs' } })
    fireEvent.change(page, { target: { value: 'kid1' } })
    fireEvent.change(form.getByRole('textbox', { name: 'Repository URL' }), { target: { value: 'https://x.org/a.git' } })
    fireEvent.click(form.getByRole('button', { name: 'Save sync target' }))

    await waitFor(() => expect(api.post).toHaveBeenCalled())
    expect(api.post.mock.calls[0][1]).toMatchObject({ scope_kind: 'subtree', scope_slug: 'kid1' })
    expect(api.post.mock.calls[0][1]).not.toHaveProperty('token')
  })

  it('edits a target and keeps the saved token when left blank', async () => {
    getRoutes['/sync-targets'] = [target()]
    api.put.mockResolvedValue({ data: target({ interval_hours: 6 }) })
    await renderAdmin()
    fireEvent.click((await row('Docs mirror')).getByRole('button', { name: 'Edit' }))
    const form = within((await sync()).getByRole('form', { name: 'Edit Docs mirror' }))
    expect(form.getByLabelText('Access token')).toHaveAttribute('placeholder', 'Saved. Leave blank to keep it.')
    fireEvent.change(form.getByRole('spinbutton', { name: 'Hours between pushes' }), { target: { value: '6' } })
    fireEvent.click(form.getByRole('button', { name: 'Save sync target' }))

    expect(await (await sync()).findByText('Sync target saved')).toBeInTheDocument()
    expect(api.put).toHaveBeenCalledWith('/sync-targets/1', expect.objectContaining({ interval_hours: 6 }))
    expect(api.put.mock.calls[0][1]).not.toHaveProperty('token')
    expect((await row('Docs mirror')).getByText(/Every 6 hours/)).toBeInTheDocument()
  })

  it.each([
    ['remote_invalid', 'Repository URL', /Use an http:\/\/ or https:\/\/ address/],
    ['branch_invalid', 'Branch', 'Not a valid branch name.'],
    ['name_required', 'Name', 'Give the target a name.'],
    ['target_exists', 'Branch', 'Another target already pushes to this branch of this repository.'],
  ])('ties a refused %s to its field', async (code, field, message) => {
    api.post.mockRejectedValue(apiError({ code, message: '' }, code === 'target_exists' ? 409 : 400))
    await renderAdmin()
    const el = await sync()
    fireEvent.click(el.getByRole('button', { name: 'Add sync target' }))
    const form = within(el.getByRole('form', { name: 'New sync target' }))
    fireEvent.click(form.getByRole('radio', { name: 'All public pages' }))
    fireEvent.click(form.getByRole('button', { name: 'Save sync target' }))

    const error = await form.findByText(message)
    const input = form.getByRole('textbox', { name: field })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input.getAttribute('aria-describedby')).toContain(error.id)
  })

  it('pushes now and stamps the new commit', async () => {
    getRoutes['/sync-targets'] = [target()]
    let resolve
    api.post.mockImplementation((url) => (url === '/sync-targets/1/run'
      ? new Promise((r) => { resolve = r })
      : Promise.resolve({ data: {} })))
    await renderAdmin()
    fireEvent.click((await row('Docs mirror')).getByRole('button', { name: 'Push now' }))
    expect(await (await row('Docs mirror')).findByRole('button', { name: 'Pushing...' })).toBeDisabled()

    resolve({ data: target({ last_commit: COMMIT, last_success_at: '2026-12-02T03:00:00+00:00' }) })

    const docs = await row('Docs mirror')
    expect(await docs.findByText('Pushed')).toBeInTheDocument()
    expect(docs.getByText('9c1e4f2')).toHaveAttribute('title', COMMIT)
  })

  it('shows why a push failed', async () => {
    getRoutes['/sync-targets'] = [target()]
    api.post.mockRejectedValue(apiError({ code: 'sync_failed', message: 'Authentication failed' }, 500))
    await renderAdmin()
    fireEvent.click((await row('Docs mirror')).getByRole('button', { name: 'Push now' }))
    expect(await (await row('Docs mirror')).findByRole('alert')).toHaveTextContent('Push failed: Authentication failed')
  })

  it('moves focus into an opened form and back to its button when it closes', async () => {
    getRoutes['/sync-targets'] = [target()]
    await renderAdmin()
    const el = await sync()
    const add = el.getByRole('button', { name: 'Add sync target' })
    fireEvent.click(add)
    expect(within(el.getByRole('form', { name: 'New sync target' })).getByRole('textbox', { name: 'Name' })).toHaveFocus()
    fireEvent.click(el.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(add).toHaveFocus())

    const edit = (await row('Docs mirror')).getByRole('button', { name: 'Edit' })
    fireEvent.click(edit)
    expect(within(el.getByRole('form', { name: 'Edit Docs mirror' })).getByRole('textbox', { name: 'Name' })).toHaveFocus()
    fireEvent.click(el.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(edit).toHaveFocus())
  })

  it('rebuilds the history only after confirming', async () => {
    getRoutes['/sync-targets'] = [target({ last_commit: COMMIT })]
    api.post.mockResolvedValue({ data: target({ last_commit: 'abcdef0123456789' }) })
    await renderAdmin()
    fireEvent.click((await row('Docs mirror')).getByRole('button', { name: 'Edit' }))
    fireEvent.click((await sync()).getByRole('button', { name: 'Rebuild history' }))
    expect(api.post).not.toHaveBeenCalled()

    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText('Rebuild the history of “Docs mirror”?')).toBeInTheDocument()
    fireEvent.click(dialog.getByRole('button', { name: 'Rebuild history' }))

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/sync-targets/1/rebuild'))
    expect(await (await sync()).findByText('History rebuilt')).toBeInTheDocument()
  })

  it('deletes a target only after confirming', async () => {
    getRoutes['/sync-targets'] = [target()]
    await renderAdmin()
    fireEvent.click((await row('Docs mirror')).getByRole('button', { name: 'Edit' }))
    fireEvent.click((await sync()).getByRole('button', { name: 'Delete target' }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText(/The repository and what was pushed to it stay as they are/)).toBeInTheDocument()
    fireEvent.click(dialog.getByRole('button', { name: 'Delete target' }))

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/sync-targets/1'))
    expect(await (await sync()).findByText('Sync target deleted')).toBeInTheDocument()
    expect((await sync()).queryByRole('listitem', { name: 'Docs mirror' })).not.toBeInTheDocument()
  })
})

describe('Site export', () => {
  it('opens the static export in a new tab', async () => {
    await renderAdmin()
    fireEvent.click(within(section('Site Export')).getByRole('button', { name: 'Export Static Site (.zip)' }))
    expect(window.open).toHaveBeenCalledWith('/api/export/site?format=html', '_blank')
  })
})
