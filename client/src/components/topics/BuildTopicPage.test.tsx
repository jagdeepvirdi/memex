import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const mockNavigate = vi.fn()
vi.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), message: vi.fn() } }))

const mockEstimate = vi.fn()
const mockGenerate = vi.fn()
const mockFetchJob = vi.fn()
vi.mock('../../lib/api', () => ({
  estimateTopicPage: (...a: unknown[]) => mockEstimate(...a),
  generateTopicPage: (...a: unknown[]) => mockGenerate(...a),
  fetchIngestJob: (...a: unknown[]) => mockFetchJob(...a),
  cancelIngestJob: vi.fn(),
  topicScopeKey: (s: { kind: string; name?: string; id?: string }) => (s.kind === 'entity' ? `entity:${s.id}` : `${s.kind}:${String(s.name).toLowerCase()}`),
  ApiError: class extends Error { status = 0 },
}))

import BuildTopicPage, { NOT_ENOUGH, NO_SOURCES } from './BuildTopicPage'

const scope = { kind: 'category', name: 'Food' } as const
const est = (over: Record<string, unknown> = {}) => ({ sources: 8, leftOut: 0, characters: 6000, approxTokens: 1500, cloud: false, ...over })

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
})

describe('BuildTopicPage', () => {
  it('shows what would be read first, and a local run says nothing is sent', async () => {
    mockEstimate.mockResolvedValue(est())
    render(<BuildTopicPage scope={scope} label="Food" />)
    fireEvent.click(screen.getByRole('button', { name: /build topic page/i }))
    expect(await screen.findByText(/from 8 notes/)).toBeInTheDocument()
    expect(screen.getByText(/nothing is sent anywhere/i)).toBeInTheDocument()
    expect(mockGenerate).not.toHaveBeenCalled() // nothing starts until the user confirms
  })

  it('a cloud run says what is sent and what stays home, and the button says so', async () => {
    mockEstimate.mockResolvedValue(est({ cloud: true, leftOut: 2 }))
    render(<BuildTopicPage scope={scope} label="Food" />)
    fireEvent.click(screen.getByRole('button', { name: /build topic page/i }))
    expect(await screen.findByText(/sent to your cloud AI provider/i)).toBeInTheDocument()
    expect(screen.getByText(/2 private notes are left out/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send and build' })).toBeInTheDocument()
  })

  it('cancelling the confirmation starts nothing', async () => {
    mockEstimate.mockResolvedValue(est())
    render(<BuildTopicPage scope={scope} label="Food" />)
    fireEvent.click(screen.getByRole('button', { name: /build topic page/i }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(mockGenerate).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /build topic page/i })).toBeInTheDocument()
  })

  it('says so when there is nothing to read, without offering to build', async () => {
    mockEstimate.mockResolvedValue(est({ sources: 0, leftOut: 3, cloud: true }))
    render(<BuildTopicPage scope={scope} label="Food" />)
    fireEvent.click(screen.getByRole('button', { name: /build topic page/i }))
    expect(await screen.findByText(new RegExp(NO_SOURCES))).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^build page$/i })).toBeNull()
  })

  it('confirm starts the job, follows it, and opens the page when it is saved', async () => {
    mockEstimate.mockResolvedValue(est())
    mockGenerate.mockResolvedValue({ jobId: 'j1' })
    mockFetchJob.mockResolvedValue({ status: 'completed', progress: 100, total: 4, completed: 4, details: { found: true, itemId: 'page-1' } })
    render(<BuildTopicPage scope={scope} label="Food" />)
    fireEvent.click(screen.getByRole('button', { name: /build topic page/i }))
    fireEvent.click(await screen.findByRole('button', { name: 'Build page' }))
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/item/page-1'))
    expect(mockGenerate).toHaveBeenCalledWith(scope)
  })

  it('"your notes do not cover it" is explained and nothing opens', async () => {
    mockEstimate.mockResolvedValue(est())
    mockGenerate.mockResolvedValue({ jobId: 'j1' })
    mockFetchJob.mockResolvedValue({ status: 'completed', progress: 100, total: 4, completed: 4, details: { found: false, reason: 'not_enough' } })
    render(<BuildTopicPage scope={scope} label="Food" />)
    fireEvent.click(screen.getByRole('button', { name: /build topic page/i }))
    fireEvent.click(await screen.findByRole('button', { name: 'Build page' }))
    expect(await screen.findByText(NOT_ENOUGH)).toBeInTheDocument()
    expect(mockNavigate).not.toHaveBeenCalled()
  })

  it('shows progress with the stage wording and a Cancel button while it runs', async () => {
    mockEstimate.mockResolvedValue(est())
    mockGenerate.mockResolvedValue({ jobId: 'j1' })
    mockFetchJob.mockResolvedValue({ status: 'processing', progress: 50, total: 4, completed: 2, details: { stage: 'checking' } })
    render(<BuildTopicPage scope={scope} label="Food" />)
    fireEvent.click(screen.getByRole('button', { name: /build topic page/i }))
    fireEvent.click(await screen.findByRole('button', { name: 'Build page' }))
    expect(await screen.findByText(/checking every line against its note/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /cancel/i })).toBeInTheDocument()
  })
})
