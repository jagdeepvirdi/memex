import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const mockNavigate = vi.fn()
vi.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), message: vi.fn() } }))

const mockStatus = vi.fn()
const mockGenerate = vi.fn()
const mockUpdate = vi.fn()
const mockApiFetch = vi.fn()
vi.mock('../../lib/api', () => ({
  fetchTopicStatus: (...a: unknown[]) => mockStatus(...a),
  generateTopicPage: (...a: unknown[]) => mockGenerate(...a),
  updateItem: (...a: unknown[]) => mockUpdate(...a),
  apiFetch: (...a: unknown[]) => mockApiFetch(...a),
  fetchIngestJob: vi.fn().mockResolvedValue({ status: 'processing', progress: 10, total: 4, completed: 0 }),
  cancelIngestJob: vi.fn(),
  ApiError: class extends Error { status = 0 },
}))

import TopicPagePanel from './TopicPagePanel'

const page = {
  scope: { kind: 'tag', name: 'thai' },
  sources: [{ id: 's1', title: 'Pad thai recipe' }, { id: 's2', title: 'Thai restaurants' }],
  sections: [{ heading: 'Cooking', lines: [{ text: 'Soak the noodles first.', cites: [1] }, { text: 'Book ahead on weekends.', cites: [2, 1] }] }],
  generatedAt: '2026-12-01T10:00:00.000Z', model: 'ollama:llama3.2', dropped: 2,
}
const item = (over: Record<string, unknown> = {}) => ({ id: 'p1', title: 'Topic: thai', reviewed: false, updatedAt: '2026-12-01T10:00:00Z', structured: { topicPage: page }, ...over }) as never

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  mockStatus.mockResolvedValue({ stale: false, changed: 0, removed: 0, added: 0 })
})

describe('TopicPagePanel', () => {
  it('shows the lines with clickable citations that open the source note', async () => {
    render(<TopicPagePanel item={item()} onChanged={vi.fn()} />)
    expect(screen.getByText('Cooking')).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: /open source 2: thai restaurants/i })[0])
    expect(mockNavigate).toHaveBeenCalledWith('/item/s2')
    expect(screen.getByText(/2 lines the notes did not support were removed/i)).toBeInTheDocument()
  })

  it('an unapproved page says Ask does not use it, and Approve marks it reviewed', async () => {
    const onChanged = vi.fn()
    mockUpdate.mockResolvedValue({ id: 'p1', reviewed: true })
    render(<TopicPagePanel item={item()} onChanged={onChanged} />)
    expect(screen.getByText(/ask does not use it/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('p1', { reviewed: true }))
    expect(onChanged).toHaveBeenCalledWith({ id: 'p1', reviewed: true })
  })

  it('an approved page says Ask can use it as a summary and offers no Approve', () => {
    render(<TopicPagePanel item={item({ reviewed: true })} onChanged={vi.fn()} />)
    expect(screen.getByText(/ask can use this page as a summary/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  })

  it('an approved page that has gone stale says Ask is not using it, not that Ask can', async () => {
    mockStatus.mockResolvedValue({ stale: true, changed: 1, removed: 0, added: 0 })
    render(<TopicPagePanel item={item({ reviewed: true })} onChanged={vi.fn()} />)
    expect(await screen.findByText(/ask is not using this page/i)).toBeInTheDocument()
    expect(screen.queryByText(/ask can use this page as a summary/i)).toBeNull()
  })

  it('a stale page shows what changed with Regenerate, which starts the job for the same scope', async () => {
    mockStatus.mockResolvedValue({ stale: true, changed: 1, removed: 0, added: 2 })
    mockGenerate.mockResolvedValue({ jobId: 'j9' })
    render(<TopicPagePanel item={item()} onChanged={vi.fn()} />)
    expect(await screen.findByText(/1 edited, 2 new/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /regenerate/i }))
    await waitFor(() => expect(mockGenerate).toHaveBeenCalledWith(page.scope))
  })

  it('no banner when it is fresh or when the status cannot be read', async () => {
    const { rerender } = render(<TopicPagePanel item={item()} onChanged={vi.fn()} />)
    await waitFor(() => expect(mockStatus).toHaveBeenCalledWith('p1'))
    expect(screen.queryByRole('button', { name: /regenerate/i })).toBeNull()
    mockStatus.mockRejectedValue(new Error('404'))
    rerender(<TopicPagePanel item={item({ id: 'p2' })} onChanged={vi.fn()} />)
    await waitFor(() => expect(mockStatus).toHaveBeenCalledWith('p2'))
    expect(screen.queryByRole('button', { name: /regenerate/i })).toBeNull()
  })
})
