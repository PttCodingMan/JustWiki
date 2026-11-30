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

function localIso(daysBack, year) {
  const d = new Date()
  d.setDate(d.getDate() - daysBack)
  if (year) d.setFullYear(year)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T12:00:00`
}

describe('Activity details', () => {
  beforeEach(() => {
    api.get.mockReset()
  })

  it('says when there is no activity yet', async () => {
    serve([])
    renderActivity()
    expect(await screen.findByText('No activity yet')).toBeInTheDocument()
  })

  it('shows a skeleton while the feed loads', () => {
    api.get.mockReturnValue(new Promise(() => {}))
    const { container } = renderActivity()
    expect(container.querySelectorAll('.skeleton')).toHaveLength(4)
  })

  it('links the actor and the page, preferring the display name', async () => {
    serve([event({ action: 'updated', display_name: 'Admin Person' })])
    renderActivity()
    const entry = await screen.findByRole('listitem')
    expect(within(entry).getByRole('link', { name: 'Admin Person' })).toHaveAttribute('href', '/u/admin')
    expect(within(entry).getByRole('link', { name: 'Deploy guide' })).toHaveAttribute('href', '/page/Xk3p9QaZ')
    expect(entry).toHaveTextContent('Admin Person edited Deploy guide')
  })

  it('credits events without a user to the system and does not link deleted pages', async () => {
    serve([event({ action: 'deleted', username: null })])
    renderActivity()
    const entry = await screen.findByRole('listitem')
    expect(entry).toHaveTextContent('system deleted Deploy guide')
    expect(within(entry).queryByRole('link')).not.toBeInTheDocument()
  })

  it('falls back to a generic sentence for actions it has no wording for', async () => {
    serve([event({ action: 'tag_renamed' })])
    renderActivity()
    const entry = await screen.findByRole('listitem')
    expect(entry).toHaveTextContent('admin tag renamed Deploy guide')
  })

  it('names non-page targets by name, slug or type and id', async () => {
    serve([
      event({ id: 3, action: 'member_added', target_type: 'group', metadata: { name: 'Ops' } }),
      event({ id: 4, action: 'updated', metadata: { slug: 'onlySlug' } }),
      event({ id: 5, action: 'updated', target_type: 'template', target_id: 9, metadata: null }),
    ])
    renderActivity()
    const entries = await screen.findAllByRole('listitem')
    expect(entries[0]).toHaveTextContent('admin added a member to the group Ops')
    expect(within(entries[0]).getAllByRole('link')).toHaveLength(1)
    expect(within(entries[1]).getByRole('link', { name: 'onlySlug' })).toHaveAttribute('href', '/page/onlySlug')
    expect(entries[2]).toHaveTextContent('admin edited template #9')
  })

  it('labels recent days relatively and older ones by weekday, adding the year when it differs', async () => {
    serve([
      event({ id: 1, created_at: localIso(0) }),
      event({ id: 2, created_at: localIso(1) }),
      event({ id: 3, created_at: localIso(3) }),
      event({ id: 4, created_at: localIso(3, 2019) }),
    ])
    renderActivity()
    const headings = await screen.findAllByRole('heading', { level: 2 })
    expect(headings[0]).toHaveTextContent(/today/i)
    expect(headings[1]).toHaveTextContent(/yesterday/i)
    expect(headings[2]).toHaveTextContent(/(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day/)
    expect(headings[2]).not.toHaveTextContent('2019')
    expect(headings[3]).toHaveTextContent('2019')
  })

  it('lists the five most read pages', async () => {
    api.get.mockImplementation((url) => {
      if (url === '/activity') return Promise.resolve({ data: { activities: [], total: 0 } })
      return Promise.resolve({
        data: {
          top_viewed: Array.from({ length: 7 }, (_, i) => ({
            id: i + 1,
            slug: `p${i + 1}`,
            title: `Popular ${i + 1}`,
            view_count: 100 - i,
          })),
        },
      })
    })
    renderActivity()
    const aside = (await screen.findByText('Most read')).closest('aside')
    const links = within(aside).getAllByRole('link')
    expect(links).toHaveLength(5)
    expect(links[0]).toHaveAttribute('href', '/page/p1')
    expect(links[0]).toHaveTextContent('100 views')
  })
})
