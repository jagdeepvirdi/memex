import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const mockHistory = vi.fn()
const mockRestore = vi.fn()
vi.mock('../../lib/api', () => ({
  fetchItemHistory: (...a: unknown[]) => mockHistory(...a),
  restoreItemRevision: (...a: unknown[]) => mockRestore(...a),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import ItemHistory, { actorLabel } from './ItemHistory'

const item = { id: 'i1', title: 'Now', reviewed: true, updatedAt: '2026-12-01T00:00:00Z' } as never
const rev = (over: Record<string, unknown> = {}) => ({
  id: 'r1', itemId: 'i1', createdAt: '2026-12-01T10:00:00Z', actor: 'ai:gemini:x', changedFields: ['title', 'tags'], before: { title: 'Old' }, ...over,
})

beforeEach(() => vi.clearAllMocks())

describe('actorLabel', () => {
  it('names who made the change', () => {
    expect(actorLabel('user')).toBe('You')
    expect(actorLabel('ai:gemini:x')).toBe('AI (gemini:x)')
    expect(actorLabel('import:keep')).toBe('Import (keep)')
    expect(actorLabel('system')).toBe('Memex')
  })
})

describe('ItemHistory', () => {
  it('renders nothing when there is no history, or when it cannot be loaded', async () => {
    mockHistory.mockResolvedValue([])
    const { container, rerender } = render(<ItemHistory item={item} onRestored={vi.fn()} />)
    await waitFor(() => expect(mockHistory).toHaveBeenCalledWith('i1'))
    expect(container).toBeEmptyDOMElement()
    mockHistory.mockRejectedValue(new Error('404'))
    rerender(<ItemHistory item={{ ...(item as object), id: 'i2' } as never} onRestored={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('flags an AI change that nobody has edited since, even on a reviewed item', async () => {
    mockHistory.mockResolvedValue([rev()])
    render(<ItemHistory item={item} onRestored={vi.fn()} />)
    expect(await screen.findByText(/last changed by ai after you reviewed it/i)).toBeInTheDocument()
  })

  it('shows no badge when the latest change was yours', async () => {
    mockHistory.mockResolvedValue([rev({ id: 'r2', actor: 'user' }), rev()])
    render(<ItemHistory item={item} onRestored={vi.fn()} />)
    await screen.findByText('Changes (2)')
    expect(screen.queryByText(/last changed by ai/i)).toBeNull()
  })

  it('lists who changed what, and Restore hands the restored item back', async () => {
    mockHistory.mockResolvedValue([rev()])
    mockRestore.mockResolvedValue({ id: 'i1', title: 'Old' })
    const onRestored = vi.fn()
    render(<ItemHistory item={item} onRestored={onRestored} />)
    fireEvent.click(await screen.findByRole('button', { name: /changes \(1\)/i }))
    expect(screen.getByText(/AI \(gemini:x\)/)).toBeInTheDocument()
    expect(screen.getByText(/changed the title, tags/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /restore this version/i }))
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith({ id: 'i1', title: 'Old' }))
    expect(mockRestore).toHaveBeenCalledWith('i1', 'r1')
  })
})
