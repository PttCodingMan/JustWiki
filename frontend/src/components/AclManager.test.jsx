import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import AclManager from './AclManager'
import api from '../api/client'
import useAuth from '../store/useAuth'
import useGroups from '../store/useGroups'
import usePermissions from '../store/usePermissions'

vi.mock('../api/client', () => ({
  default: { get: vi.fn(), put: vi.fn(), delete: vi.fn() },
}))

let aclData
let groupsData
let userResults

function mockApi() {
  api.get.mockImplementation((url) => {
    if (url === '/pages/pg/acl') return Promise.resolve({ data: aclData })
    if (url === '/groups') return Promise.resolve({ data: groupsData })
    if (url === '/users/search') return Promise.resolve({ data: userResults })
    return Promise.reject(new Error(`unexpected ${url}`))
  })
}

const explicitList = () => screen.getByText('Explicit grants').parentElement
const rowFor = (name) => within(explicitList()).getByText(name, { exact: false }).closest('li')

describe('AclManager', () => {
  let invalidate
  beforeEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
    aclData = {
      explicit: [{ principal_type: 'user', principal_id: 7, principal_name: 'Me', permission: 'manage' }],
      inherited: [
        { principal_type: 'group', principal_id: 3, principal_name: 'Eng', permission: 'write', source_page_title: 'Parent' },
        { principal_type: 'user', principal_id: 12, principal_name: null, permission: 'read', source_page_title: 'Root' },
      ],
    }
    groupsData = [
      { id: 3, name: 'Eng', member_count: 4 },
      { id: 5, name: 'Ops', member_count: 2 },
    ]
    userResults = [
      { id: 7, username: 'me', display_name: 'Me', role: 'editor' },
      { id: 8, username: 'bob', display_name: '', role: 'viewer' },
    ]
    mockApi()
    useGroups.setState({ groups: [] })
    invalidate = vi.fn()
    usePermissions.setState({ invalidate })
    useAuth.setState({ user: { id: 7, role: 'editor', username: 'me', display_name: 'Me' } })
  })

  it('renders nothing when closed and does not fetch', () => {
    const { container } = render(<AclManager slug="pg" open={false} />)
    expect(container).toBeEmptyDOMElement()
    expect(api.get).not.toHaveBeenCalled()
  })

  it('loads explicit and inherited rules', async () => {
    render(<AclManager slug="pg" open />)
    expect(screen.getByText('Loading…')).toBeInTheDocument()
    expect(await screen.findByText('Explicit grants')).toBeInTheDocument()
    expect(rowFor('Me').querySelector('select')).toHaveValue('manage')
    const inherited = screen.getByText('Inherited from ancestors').parentElement
    expect(inherited).toHaveTextContent('[group] Eng · write · from Parent')
    // Missing principal names fall back to "<type> <id>".
    expect(inherited).toHaveTextContent('[user] user 12 · read · from Root')
  })

  it('pre-adds the current non-admin user as manage on a page with no rules', async () => {
    aclData = { explicit: [], inherited: [] }
    render(<AclManager slug="pg" open />)
    await screen.findByText('Explicit grants')
    expect(rowFor('Me').querySelector('select')).toHaveValue('manage')
    expect(screen.queryByText('Inherited from ancestors')).toBeNull()
  })

  it('starts empty for an admin on a page with no rules', async () => {
    useAuth.setState({ user: { id: 1, role: 'admin', username: 'root' } })
    aclData = { explicit: [] }
    render(<AclManager slug="pg" open />)
    expect(await screen.findByText('No explicit rows — page uses inherited permissions.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Clear all (revert to inheritance)' })).toBeDisabled()
  })

  it('shows the server error when loading fails', async () => {
    api.get.mockImplementation((url) =>
      url === '/groups'
        ? Promise.resolve({ data: [] })
        : Promise.reject({ response: { data: { detail: 'Forbidden here' } } }),
    )
    render(<AclManager slug="pg" open />)
    expect(await screen.findByText('Forbidden here')).toBeInTheDocument()
  })

  it('falls back to a generic load error', async () => {
    api.get.mockImplementation((url) =>
      url === '/groups' ? Promise.resolve({ data: [] }) : Promise.reject(new Error('net')),
    )
    render(<AclManager slug="pg" open />)
    expect(await screen.findByText('Failed to load ACL')).toBeInTheDocument()
  })

  it('searches users and adds one as a read grant', async () => {
    render(<AclManager slug="pg" open />)
    await screen.findByText('Explicit grants')
    fireEvent.change(screen.getByPlaceholderText('Search users...'), { target: { value: ' bo ' } })
    await screen.findByText('bob')
    expect(api.get).toHaveBeenCalledWith('/users/search', { params: { q: 'bo', limit: 10 } })
    // Already-granted users are disabled.
    const meResult = screen.getByText('(me)').closest('li')
    expect(within(meResult).getByRole('button', { name: 'Added' })).toBeDisabled()
    const bobResult = screen.getByText('bob').closest('li')
    expect(bobResult).toHaveTextContent('[viewer]')
    fireEvent.click(within(bobResult).getByRole('button', { name: 'Add' }))
    expect(rowFor('bob').querySelector('select')).toHaveValue('read')
    expect(within(bobResult).getByRole('button', { name: 'Added' })).toBeDisabled()
  })

  it('clears results for a blank query and on search errors', async () => {
    render(<AclManager slug="pg" open />)
    await screen.findByText('Explicit grants')
    const input = screen.getByPlaceholderText('Search users...')
    fireEvent.change(input, { target: { value: 'bo' } })
    await screen.findByText('bob')
    fireEvent.change(input, { target: { value: '  ' } })
    expect(screen.queryByText('bob')).toBeNull()

    fireEvent.change(input, { target: { value: 'bo' } })
    await screen.findByText('bob')
    api.get.mockRejectedValueOnce(new Error('x'))
    fireEvent.change(input, { target: { value: 'bob' } })
    await waitFor(() => expect(screen.queryByText('bob')).toBeNull())
  })

  it('adds a group from the groups tab', async () => {
    render(<AclManager slug="pg" open />)
    await screen.findByText('Explicit grants')
    fireEvent.click(screen.getByRole('button', { name: 'Groups' }))
    const ops = screen.getByText('Ops').closest('li')
    expect(ops).toHaveTextContent('2 members')
    fireEvent.click(within(ops).getByRole('button', { name: 'Add' }))
    expect(rowFor('Ops')).toHaveTextContent('[group]')
    expect(within(ops).getByRole('button', { name: 'Added' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Users' }))
    expect(screen.getByPlaceholderText('Search users...')).toBeInTheDocument()
  })

  it('shows a hint when there are no groups', async () => {
    groupsData = []
    render(<AclManager slug="pg" open />)
    await screen.findByText('Explicit grants')
    fireEvent.click(screen.getByRole('button', { name: 'Groups' }))
    expect(screen.getByText('No groups yet. Create one in Admin → Groups.')).toBeInTheDocument()
  })

  it('changes and removes rows, then saves the whole set', async () => {
    api.put.mockResolvedValue({})
    const onClose = vi.fn()
    aclData.explicit.push({ principal_type: 'group', principal_id: 5, principal_name: 'Ops', permission: 'read' })
    render(<AclManager slug="pg" open onClose={onClose} />)
    await screen.findByText('Explicit grants')
    fireEvent.change(rowFor('Ops').querySelector('select'), { target: { value: 'write' } })
    expect(rowFor('Ops').querySelector('select')).toHaveValue('write')
    expect(rowFor('Me').querySelector('select')).toHaveValue('manage')
    fireEvent.click(within(rowFor('Me')).getByText('Remove'))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.put).toHaveBeenCalledWith('/pages/pg/acl', {
      rows: [{ principal_type: 'group', principal_id: 5, permission: 'write' }],
    })
    expect(invalidate).toHaveBeenCalled()
  })

  it('shows the save error and stays open', async () => {
    api.put.mockRejectedValue({ response: { data: { detail: 'You would lose manage' } } })
    const onClose = vi.fn()
    render(<AclManager slug="pg" open onClose={onClose} />)
    await screen.findByText('Explicit grants')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('You would lose manage')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    expect(invalidate).not.toHaveBeenCalled()
  })

  it('falls back to a generic save error', async () => {
    api.put.mockRejectedValue(new Error('x'))
    render(<AclManager slug="pg" open />)
    await screen.findByText('Explicit grants')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Failed to save ACL')).toBeInTheDocument()
  })

  it('clears all rules after confirmation', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    api.delete.mockResolvedValue({})
    const onClose = vi.fn()
    render(<AclManager slug="pg" open onClose={onClose} />)
    await screen.findByText('Explicit grants')
    fireEvent.click(screen.getByRole('button', { name: 'Clear all (revert to inheritance)' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.delete).toHaveBeenCalledWith('/pages/pg/acl')
    expect(invalidate).toHaveBeenCalled()
  })

  it('does not clear without confirmation, and reports clear errors', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<AclManager slug="pg" open />)
    await screen.findByText('Explicit grants')
    const clear = screen.getByRole('button', { name: 'Clear all (revert to inheritance)' })
    fireEvent.click(clear)
    expect(api.delete).not.toHaveBeenCalled()

    confirmSpy.mockReturnValue(true)
    api.delete.mockRejectedValueOnce({ response: { data: { detail: 'Nope' } } })
    fireEvent.click(clear)
    expect(await screen.findByText('Nope')).toBeInTheDocument()
    api.delete.mockRejectedValueOnce(new Error('x'))
    fireEvent.click(clear)
    expect(await screen.findByText('Failed to clear ACL')).toBeInTheDocument()
  })

  it('hides an earlier error while clearing', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    api.put.mockRejectedValue({ response: { data: { detail: 'Save broke' } } })
    let finish
    api.delete.mockImplementation(() => new Promise((r) => { finish = r }))
    render(<AclManager slug="pg" open />)
    await screen.findByText('Explicit grants')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Save broke')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Clear all (revert to inheritance)' }))
    await waitFor(() => expect(screen.queryByText('Save broke')).toBeNull())
    await act(async () => finish({}))
  })

  it('closes from the × and Cancel buttons', async () => {
    const onClose = vi.fn()
    render(<AclManager slug="pg" open onClose={onClose} />)
    await screen.findByText('Explicit grants')
    fireEvent.click(screen.getByRole('button', { name: '×' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('ignores a response that lands after it was closed', async () => {
    let resolveAcl
    api.get.mockImplementation((url) =>
      url === '/groups'
        ? Promise.resolve({ data: [] })
        : new Promise((r) => { resolveAcl = r }),
    )
    const { rerender } = render(<AclManager slug="pg" open />)
    await act(async () => {}) // let the groups fetch settle
    rerender(<AclManager slug="pg" open={false} />)
    await act(async () => {
      resolveAcl({ data: aclData })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(screen.queryByText('Explicit grants')).toBeNull()
    // Reopening starts a fresh load rather than reusing the stale response.
    api.get.mockImplementation((url) =>
      url === '/groups' ? Promise.resolve({ data: [] }) : Promise.resolve({ data: { explicit: [], inherited: [] } }),
    )
    await act(async () => {
      useAuth.setState({ user: { id: 1, role: 'admin' } })
      rerender(<AclManager slug="pg" open />)
    })
    expect(screen.getByText('No explicit rows — page uses inherited permissions.')).toBeInTheDocument()
  })
})
