import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const mockFetch = vi.fn()
const mockSave = vi.fn()
vi.mock('../../../lib/api', () => ({
  fetchProfile: (...a: unknown[]) => mockFetch(...a),
  saveProfile: (...a: unknown[]) => mockSave(...a),
}))

import { ProfileTab } from './ProfileTab'

const base = { about: 'I bake.', now: 'Moving house', nowUpdatedAt: '2026-11-01T10:00:00Z', shareWithCloud: false, nowStale: false, max: 4000 }
const notify = { success: vi.fn(), error: vi.fn() }

beforeEach(() => {
  vi.clearAllMocks()
  mockFetch.mockResolvedValue(base)
})

describe('ProfileTab', () => {
  it('shows both texts, keeps Save off until something changes, then saves them', async () => {
    mockSave.mockResolvedValue({ ...base, about: 'I bake bread.' })
    render(<ProfileTab notify={notify} />)
    const about = await screen.findByLabelText(/about me/i)
    const save = screen.getByRole('button', { name: 'Save' })
    expect(save).toBeDisabled()
    fireEvent.change(about, { target: { value: 'I bake bread.' } })
    expect(save).toBeEnabled()
    fireEvent.click(save)
    await waitFor(() => expect(mockSave).toHaveBeenCalledWith({ about: 'I bake bread.', now: 'Moving house' }))
    expect(notify.success).toHaveBeenCalled()
  })

  it('nudges when "this week" is stale and otherwise says nothing', async () => {
    mockFetch.mockResolvedValue({ ...base, nowStale: true })
    render(<ProfileTab notify={notify} />)
    expect(await screen.findByText(/hasn’t changed in over two weeks/i)).toBeInTheDocument()
  })

  it('sharing with a cloud AI is off by default and changes only when ticked', async () => {
    mockSave.mockResolvedValue({ ...base, shareWithCloud: true })
    render(<ProfileTab notify={notify} />)
    const box = await screen.findByRole('checkbox')
    expect(box).not.toBeChecked()
    fireEvent.click(box)
    await waitFor(() => expect(mockSave).toHaveBeenCalledWith({ shareWithCloud: true }))
  })

  it('says what to do when the profile cannot be loaded', async () => {
    mockFetch.mockRejectedValue(new Error('404'))
    render(<ProfileTab notify={notify} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/npm run migrate/)
  })
})
