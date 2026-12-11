import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const auth = vi.hoisted(() => ({ user: { id: 1, role: 'admin' } }))

vi.mock('../store/useAuth', () => ({ default: () => auth }))

vi.mock('../api/client', () => ({
  default: { get: vi.fn() },
}))

import api from '../api/client'
import Dashboard from './Dashboard'

const KB = 1024
const MB = 1024 * KB
const GB = 1024 * MB

function makeStats(overrides = {}) {
  return {
    page_count: 42,
    user_count: 7,
    app_version: '1.4.0',
    latest_version: '1.4.0',
    update_check_status: 'ok',
    python_version: '3.12.1',
    sqlite_version: '3.45.0',
    storage: {
      disk_total_bytes: 100 * GB,
      disk_used_bytes: 25 * GB,
      db_size_bytes: 2 * KB,
      media_size_bytes: 3 * MB,
    },
    ...overrides,
  }
}

beforeEach(() => {
  auth.user = { id: 1, role: 'admin' }
  api.get.mockReset()
})

describe('Dashboard', () => {
  it('refuses non-admins without fetching stats', () => {
    auth.user = { id: 2, role: 'editor' }
    render(<Dashboard />)
    expect(screen.getByText('Admin access required.')).toBeInTheDocument()
    expect(api.get).not.toHaveBeenCalled()
  })

  it('refuses anonymous visitors', () => {
    auth.user = null
    render(<Dashboard />)
    expect(screen.getByText('Admin access required.')).toBeInTheDocument()
  })

  it('shows a loading state while the first request is pending', async () => {
    let resolve
    api.get.mockReturnValue(new Promise((r) => { resolve = r }))
    render(<Dashboard />)

    expect(screen.getByText('Loading…')).toBeInTheDocument()
    const refresh = screen.getByRole('button', { name: 'Refreshing…' })
    expect(refresh).toBeDisabled()

    resolve({ data: makeStats() })
    expect(await screen.findByRole('button', { name: 'Refresh' })).toBeEnabled()
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument()
  })

  it('leads with the wiki\'s own data, split into database and media, with the disk as a side note', async () => {
    api.get.mockResolvedValue({ data: makeStats() })
    render(<Dashboard />)

    expect(await screen.findByText('3.0 MB')).toBeInTheDocument()
    expect(api.get).toHaveBeenCalledWith('/dashboard/stats')
    expect(screen.getByText('Wiki data: database and media')).toBeInTheDocument()
    expect(screen.getByText('DB 2.0 KB')).toBeInTheDocument()
    expect(screen.getByText('Media 3.0 MB')).toBeInTheDocument()
    const dbShare = (2 * KB) / (2 * KB + 3 * MB) * 100
    expect(parseFloat(screen.getByTitle('DB: 2.0 KB').style.width)).toBeCloseTo(dbShare, 3)
    expect(screen.getByText('75.00 GB free of 100.00 GB on this disk (25.0% used)')).toBeInTheDocument()
    expect(screen.queryByText(/^Other /)).not.toBeInTheDocument()

    expect(screen.getByText('42')).toBeInTheDocument()
    expect(screen.getByText('7 users')).toBeInTheDocument()
    expect(screen.getByText('1.4.0')).toBeInTheDocument()
    expect(screen.getByText('Up to date')).toBeInTheDocument()
    expect(screen.getByText('Python 3.12.1')).toBeInTheDocument()
    expect(screen.getByText('SQLite 3.45.0')).toBeInTheDocument()
  })

  it('leaves the disk out when its size is unavailable', async () => {
    api.get.mockResolvedValue({
      data: makeStats({
        storage: {
          disk_total_bytes: null,
          disk_used_bytes: null,
          db_size_bytes: 512,
          media_size_bytes: 1536,
        },
      }),
    })
    render(<Dashboard />)

    expect(await screen.findByText('2.0 KB')).toBeInTheDocument()
    expect(screen.queryByText(/on this disk/)).not.toBeInTheDocument()
    expect(screen.getByText('DB 512 B')).toBeInTheDocument()
    expect(screen.getByText('Media 1.5 KB')).toBeInTheDocument()
    expect(screen.getByTitle('DB: 512 B')).toHaveStyle({ width: '25%' })
  })

  it('labels a missing size as N/A in the legend', async () => {
    api.get.mockResolvedValue({
      data: makeStats({
        storage: { db_size_bytes: null, media_size_bytes: 10 },
      }),
    })
    render(<Dashboard />)

    expect(await screen.findByText('10 B')).toBeInTheDocument()
    expect(screen.getByText('DB N/A')).toBeInTheDocument()
    expect(screen.getByText('Media 10 B')).toBeInTheDocument()
  })

  it('shows "No data" when there is nothing to chart', async () => {
    api.get.mockResolvedValue({
      data: makeStats({ storage: { db_size_bytes: 0, media_size_bytes: 0 } }),
    })
    render(<Dashboard />)

    expect(await screen.findByText('No data')).toBeInTheDocument()
    expect(screen.getByText('0 B')).toBeInTheDocument()
  })

  it('shows N/A when the response carries no storage block', async () => {
    api.get.mockResolvedValue({ data: makeStats({ storage: undefined }) })
    render(<Dashboard />)

    expect(await screen.findByText('N/A')).toBeInTheDocument()
    expect(screen.queryByText(/^DB /)).not.toBeInTheDocument()
  })

  it('leaves the disk out when its total is zero', async () => {
    api.get.mockResolvedValue({
      data: makeStats({
        storage: { disk_total_bytes: 0, disk_used_bytes: 0, db_size_bytes: 0, media_size_bytes: 0 },
      }),
    })
    render(<Dashboard />)

    expect(await screen.findByText('0 B')).toBeInTheDocument()
    expect(screen.queryByText(/on this disk/)).not.toBeInTheDocument()
  })

  it.each([
    [{ latest_version: '2.0.0' }, 'Latest: 2.0.0'],
    [{ latest_version: null, update_check_status: 'failed' }, 'Check failed'],
    [{ latest_version: null, update_check_status: 'no_release' }, 'No release published yet'],
    [{ latest_version: null, update_check_status: 'disabled' }, 'Update check disabled'],
  ])('describes the version status for %o', async (overrides, expected) => {
    api.get.mockResolvedValue({ data: makeStats(overrides) })
    render(<Dashboard />)
    expect(await screen.findByText(expected)).toBeInTheDocument()
  })

  it('shows the server error detail when loading fails', async () => {
    api.get.mockRejectedValue({ response: { data: { detail: 'Stats exploded' } } })
    render(<Dashboard />)

    expect(await screen.findByText('Stats exploded')).toBeInTheDocument()
    expect(screen.queryByText('Storage')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled()
  })

  it('falls back to a generic error message', async () => {
    api.get.mockRejectedValue(new Error('network'))
    render(<Dashboard />)
    expect(await screen.findByText('Failed to load stats')).toBeInTheDocument()
  })

  it('reloads stats on refresh and clears a previous error', async () => {
    api.get
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ data: makeStats({ page_count: 99 }) })
    render(<Dashboard />)
    expect(await screen.findByText('Failed to load stats')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))

    expect(await screen.findByText('99')).toBeInTheDocument()
    expect(screen.queryByText('Failed to load stats')).not.toBeInTheDocument()
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2))
  })
})
