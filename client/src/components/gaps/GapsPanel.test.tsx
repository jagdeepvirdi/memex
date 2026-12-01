import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const mockNavigate = vi.fn()
vi.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }))

const mockFetchGaps = vi.fn()
const mockUpdateGap = vi.fn()
vi.mock('../../lib/api', () => ({
  fetchGaps: (...a: unknown[]) => mockFetchGaps(...a),
  updateGap: (...a: unknown[]) => mockUpdateGap(...a),
}))

import GapsPanel from './GapsPanel'

const gap = (over: Record<string, unknown> = {}) => ({
  id: 'g1', question: 'What is the wifi code?', reason: 'no_sources', status: 'open', timesAsked: 1,
  firstAskedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(), lastAskedAt: new Date().toISOString(), answeredByItemId: null, ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  mockUpdateGap.mockResolvedValue({})
})

describe('GapsPanel', () => {
  it('renders nothing when there are no gaps, or when loading them fails', async () => {
    mockFetchGaps.mockResolvedValue([])
    const { container, rerender } = render(<GapsPanel />)
    await waitFor(() => expect(mockFetchGaps).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
    mockFetchGaps.mockRejectedValue(new Error('boom'))
    rerender(<GapsPanel compact />)
    expect(container).toBeEmptyDOMElement()
  })

  it('lists open questions; Dismiss removes one and tells the server', async () => {
    mockFetchGaps.mockResolvedValue([gap(), gap({ id: 'g2', question: 'Other?', timesAsked: 3 })])
    render(<GapsPanel />)
    await screen.findByText('What is the wifi code?')
    expect(screen.getByText('Asked 3 times')).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: /dismiss/i })[0])
    await waitFor(() => expect(screen.queryByText('What is the wifi code?')).toBeNull())
    expect(mockUpdateGap).toHaveBeenCalledWith('g1', 'dismissed', undefined)
  })

  it('a maybe-answered gap offers the note and a confirm; confirming marks it answered with that note', async () => {
    mockFetchGaps.mockResolvedValue([gap({ status: 'maybe_answered', answeredByItemId: 'item-9' })])
    render(<GapsPanel />)
    await screen.findByText(/a new note may answer this/i)
    fireEvent.click(screen.getByRole('button', { name: 'Open the note' }))
    expect(mockNavigate).toHaveBeenCalledWith('/item/item-9')
    fireEvent.click(screen.getByRole('button', { name: /yes, answered/i }))
    await waitFor(() => expect(mockUpdateGap).toHaveBeenCalledWith('g1', 'answered', 'item-9'))
  })

  it('the compact widget shows the open count and how long the oldest has waited, and opens Ask', async () => {
    mockFetchGaps.mockResolvedValue([gap(), gap({ id: 'g2', firstAskedAt: new Date().toISOString() })])
    render(<GapsPanel compact />)
    const card = await screen.findByText('2 open')
    expect(screen.getByText(/waited 3 days/)).toBeInTheDocument()
    fireEvent.click(card)
    expect(mockNavigate).toHaveBeenCalledWith('/ask')
  })
})
