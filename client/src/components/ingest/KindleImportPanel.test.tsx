import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

vi.mock('react-router-dom', () => ({
  Link: ({ children, to, ...rest }: any) => <a href={to} {...rest}>{children}</a>,
}))
vi.mock('../../lib/api', () => ({
  previewKindleImport: vi.fn(),
  startKindleImport: vi.fn(),
}))

import KindleImportPanel from './KindleImportPanel'
import { previewKindleImport, startKindleImport } from '../../lib/api'
import type { KindleImportResponse } from '../../lib/api'

const ENTRIES: KindleImportResponse['entries'] = [
  { index: 0, title: 'The Garden Year', author: 'Mira Test', highlights: 2, alreadyHad: 0, status: 'saved' },
  { index: 1, title: 'Slow Rivers', author: 'Omar Sample', highlights: 1, alreadyHad: 3, status: 'updated', itemId: 'b2' },
  { index: 2, title: 'Old Book', highlights: 0, alreadyHad: 5, status: 'skipped', reason: 'already-saved', itemId: 'b3' },
]
const PLAN: KindleImportResponse = { dryRun: true, total: 3, new: 1, updated: 1, skipped: 1, highlightsToAdd: 3, ignored: 1, dropped: 0, max: 300, entries: ENTRIES }
const DONE: KindleImportResponse = { ...PLAN, dryRun: false, saved: 2 }
const FILE = new File(['x'], 'My Clippings.txt', { type: 'text/plain' })

const pick = (f: File | null = FILE) =>
  fireEvent.change(screen.getByLabelText(/kindle clippings file/i), { target: { files: f ? [f] : [] } })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(previewKindleImport).mockResolvedValue(PLAN)
  vi.mocked(startKindleImport).mockResolvedValue(DONE)
})

describe('KindleImportPanel', () => {
  it('disables Preview and Import until a file is chosen and previewed, and says no AI is used', () => {
    render(<KindleImportPanel />)
    expect(screen.getByRole('button', { name: /preview/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /^import$/i })).toBeDisabled()
    expect(screen.getByText(/No AI is used and nothing is sent anywhere/i)).toBeInTheDocument()
    pick()
    expect(screen.getByRole('button', { name: /preview/i })).toBeEnabled()
    expect(screen.getByRole('button', { name: /^import$/i })).toBeDisabled()
  })

  it('previews without importing: counts, per-book highlights, what is new and what is already saved', async () => {
    render(<KindleImportPanel />)
    pick()
    fireEvent.click(screen.getByRole('button', { name: /preview/i }))
    const plan = await screen.findByTestId('kindle-plan')
    expect(previewKindleImport).toHaveBeenCalledWith(FILE)
    expect(startKindleImport).not.toHaveBeenCalled()
    expect(plan).toHaveTextContent('3 highlights')
    expect(plan).toHaveTextContent('across 2 books')
    expect(plan).toHaveTextContent('1 new, 1 updated')
    expect(plan).toHaveTextContent('1 already saved')
    const rows = screen.getAllByTestId('entry-new')
    expect(rows[0]).toHaveTextContent('The Garden Year')
    expect(rows[0]).toHaveTextContent('2 highlights')
    expect(rows[1]).toHaveTextContent('Slow Rivers')
    expect(rows[1]).toHaveTextContent('1 new highlight')
    expect(screen.getByTestId('entry-skipped')).toHaveTextContent('Already in Memex')
    expect(screen.getByRole('button', { name: /import 3 highlights/i })).toBeEnabled()
  })

  it('imports and reports what was added, with a link to an updated book', async () => {
    render(<KindleImportPanel />)
    pick()
    fireEvent.click(screen.getByRole('button', { name: /preview/i }))
    await screen.findByTestId('kindle-plan')
    fireEvent.click(screen.getByRole('button', { name: /import 3 highlights/i }))
    const result = await screen.findByTestId('kindle-result')
    expect(startKindleImport).toHaveBeenCalledWith(FILE)
    expect(result).toHaveTextContent('1 new book, 1 book updated')
    expect(result).toHaveTextContent('3 highlights added')
    expect(screen.getAllByRole('link', { name: 'view' })[0]).toHaveAttribute('href', '/item/b2')
  })

  it('keeps Import disabled when there is nothing new', async () => {
    vi.mocked(previewKindleImport).mockResolvedValue({ ...PLAN, new: 0, updated: 0, skipped: 3, highlightsToAdd: 0, entries: [ENTRIES[2]] })
    render(<KindleImportPanel />)
    pick()
    fireEvent.click(screen.getByRole('button', { name: /preview/i }))
    await screen.findByTestId('kindle-plan')
    expect(screen.getByRole('button', { name: /import 0 highlights/i })).toBeDisabled()
  })

  it('shows the server\'s reason when the file cannot be read', async () => {
    vi.mocked(previewKindleImport).mockRejectedValue(new Error('This does not look like an English Kindle "My Clippings.txt" file.'))
    render(<KindleImportPanel />)
    pick()
    fireEvent.click(screen.getByRole('button', { name: /preview/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/English Kindle/)
    expect(screen.queryByTestId('kindle-plan')).toBeNull()
  })
})
