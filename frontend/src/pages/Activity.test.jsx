import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../api/client', () => ({
  default: { get: vi.fn() },
}))

import api from '../api/client'
import Activity from './Activity'

function event(overrides) {
  return {
    id: 1,
    user_id: 1,
    username: 'admin',
    display_name: null,
    action: 'created',
    target_type: 'page',
    target_id: 10,
    metadata: { slug: 'Xk3p9QaZ', title: 'Deploy guide' },
    created_at: '2026-11-29T09:30:00',
    ...overrides,
  }
}

function serve(activities) {
  api.get.mockImplementation((url) => {
    if (url === '/activity') return Promise.resolve({ data: { activities, total: activities.length } })
    return Promise.resolve({ data: { total_pages: 1, total_users: 1, top_viewed: [] } })
  })
}

function renderActivity() {
  return render(
    <MemoryRouter>
      <Activity />
    </MemoryRouter>,
  )
}

describe('Activity', () => {
  beforeEach(() => {
    api.get.mockReset()
  })

  it('describes an event as a sentence instead of a raw action code', async () => {
    serve([event({ action: 'made_public' })])
    renderActivity()
    const entry = await screen.findByRole('listitem')
    expect(entry).toHaveTextContent('admin made Deploy guide public')
    expect(entry).not.toHaveTextContent(/made_public/i)
  })

  it('files each event under the day it happened', async () => {
    serve([
      event({ id: 2, created_at: '2026-11-29T15:00:00', metadata: { slug: 'a', title: 'Later page' } }),
      event({ id: 1, created_at: '2026-11-28T10:00:00', metadata: { slug: 'b', title: 'Earlier page' } }),
    ])
    renderActivity()
    const days = await screen.findAllByRole('region')
    expect(days).toHaveLength(2)
    expect(within(days[0]).getByText('Later page')).toBeInTheDocument()
    expect(within(days[1]).getByText('Earlier page')).toBeInTheDocument()
  })
})
