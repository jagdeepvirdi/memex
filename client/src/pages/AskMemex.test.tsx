import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

// ── Mocks ─────────────────────────────────────────────────────────────────────

const mockNavigate = vi.fn()
vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}))

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...p }: any) => <div {...p}>{children}</div>,
    span: ({ children, ...p }: any) => <span {...p}>{children}</span>,
  },
  AnimatePresence: ({ children }: any) => <>{children}</>,
}))

vi.mock('../components/sidebar/Sidebar', () => ({
  default: () => <div data-testid="sidebar" />,
}))

vi.mock('../components/AppHeader', () => ({
  AppHeader: Object.assign(
    ({ left }: any) => <header data-testid="app-header">{left}</header>,
    { Spacer: () => <div /> }
  ),
}))

const mockAskKnowledge = vi.fn()
const mockUpdateGap = vi.fn()
vi.mock('../lib/api', () => ({
  askKnowledge: (...a: any[]) => mockAskKnowledge(...a),
  fetchGaps: () => Promise.resolve([]),
  updateGap: (...a: any[]) => mockUpdateGap(...a),
}))

import AskMemexPage from './AskMemex'

beforeEach(() => {
  vi.clearAllMocks()
  mockAskKnowledge.mockResolvedValue({ answer: 'The answer is 42.', sources: [] })
})

// ── Rendering ─────────────────────────────────────────────────────────────────

describe('AskMemexPage — rendering', () => {
  it('renders the Ask My Knowledge heading', () => {
    render(<AskMemexPage />)
    expect(screen.getByText('Ask My Knowledge')).toBeInTheDocument()
  })

  it('renders the text input with correct placeholder', () => {
    render(<AskMemexPage />)
    expect(screen.getByPlaceholderText('Ask anything about your data...')).toBeInTheDocument()
  })

  it('renders the submit button', () => {
    render(<AskMemexPage />)
    const submitBtn = document.querySelector('button[type="submit"]')
    expect(submitBtn).toBeInTheDocument()
  })

  it('shows the empty state greeting when no messages', () => {
    render(<AskMemexPage />)
    expect(screen.getByText("Hello, I'm Memex.")).toBeInTheDocument()
  })

  it('shows suggestion chips in the empty state', () => {
    render(<AskMemexPage />)
    expect(screen.getByText(/thai restaurant recommendations/i)).toBeInTheDocument()
  })
})

describe('AskMemexPage — form submission', () => {
  it('calls askKnowledge when the form is submitted', async () => {
    render(<AskMemexPage />)
    const input = screen.getByPlaceholderText('Ask anything about your data...')
    fireEvent.change(input, { target: { value: 'What are my top recipes?' } })
    fireEvent.submit(document.querySelector('form')!)
    await waitFor(() =>
      expect(mockAskKnowledge).toHaveBeenCalledWith('What are my top recipes?')
    )
  })

  it('displays the AI response after a successful ask', async () => {
    render(<AskMemexPage />)
    const input = screen.getByPlaceholderText('Ask anything about your data...')
    fireEvent.change(input, { target: { value: 'What is Memex?' } })
    fireEvent.submit(document.querySelector('form')!)
    await waitFor(() =>
      expect(screen.getByText('The answer is 42.')).toBeInTheDocument()
    )
  })

  it('clears the input after submitting', async () => {
    render(<AskMemexPage />)
    const input = screen.getByPlaceholderText('Ask anything about your data...') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'A question?' } })
    fireEvent.submit(document.querySelector('form')!)
    await waitFor(() => expect(input.value).toBe(''))
  })

  it('does not call askKnowledge when input is empty', () => {
    render(<AskMemexPage />)
    fireEvent.submit(document.querySelector('form')!)
    expect(mockAskKnowledge).not.toHaveBeenCalled()
  })

  it('says so when the notes were found by keyword only', async () => {
    mockAskKnowledge.mockResolvedValue({ answer: 'Found it.', sources: [], semantic: false })
    render(<AskMemexPage />)
    fireEvent.change(screen.getByPlaceholderText('Ask anything about your data...'), { target: { value: 'A question?' } })
    fireEvent.submit(document.querySelector('form')!)
    expect(await screen.findByText(/found by keyword only/i)).toBeInTheDocument()
  })

  it('shows no keyword-only notice for a normal semantic answer', async () => {
    mockAskKnowledge.mockResolvedValue({ answer: 'Found it.', sources: [], semantic: true })
    render(<AskMemexPage />)
    fireEvent.change(screen.getByPlaceholderText('Ask anything about your data...'), { target: { value: 'A question?' } })
    fireEvent.submit(document.querySelector('form')!)
    await screen.findByText('Found it.')
    expect(screen.queryByText(/found by keyword only/i)).not.toBeInTheDocument()
  })

  it('does not blame Ollama when asking fails', async () => {
    mockAskKnowledge.mockRejectedValue(new Error('boom'))
    render(<AskMemexPage />)
    fireEvent.change(screen.getByPlaceholderText('Ask anything about your data...'), { target: { value: 'A question?' } })
    fireEvent.submit(document.querySelector('form')!)
    expect(await screen.findByText(/check your connection and AI provider settings/i)).toBeInTheDocument()
    expect(screen.queryByText(/Ollama is running/i)).not.toBeInTheDocument()
  })

  it('shows an error message in chat when askKnowledge fails', async () => {
    mockAskKnowledge.mockRejectedValue(new Error('Ollama offline'))
    render(<AskMemexPage />)
    const input = screen.getByPlaceholderText('Ask anything about your data...')
    fireEvent.change(input, { target: { value: 'A question?' } })
    fireEvent.submit(document.querySelector('form')!)
    await waitFor(() =>
      expect(screen.getByText(/couldn’t complete that search/i)).toBeInTheDocument()
    )
  })
})

describe('a question the library cannot answer', () => {
  const askIt = async () => {
    render(<AskMemexPage />)
    fireEvent.change(screen.getByPlaceholderText(/ask anything/i), { target: { value: 'What is the wifi code?' } })
    fireEvent.click(screen.getByLabelText('Send question'))
    await screen.findByText('Not in your library yet')
  }

  beforeEach(() => {
    mockAskKnowledge.mockResolvedValue({ answer: "I don't know.", sources: [], known: false, gapId: 'g1' })
    mockUpdateGap.mockResolvedValue({})
  })

  it('shows the not-in-your-library state, and Add a note opens capture with the question', async () => {
    const seen: any[] = []
    const onCapture = (e: Event) => seen.push((e as CustomEvent).detail)
    window.addEventListener('memex:open-capture', onCapture)
    await askIt()
    fireEvent.click(screen.getByRole('button', { name: /add a note/i }))
    window.removeEventListener('memex:open-capture', onCapture)
    expect(seen).toEqual([{ text: 'What is the wifi code?' }])
  })

  it('Dismiss hides the state and tells the server', async () => {
    await askIt()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    await waitFor(() => expect(screen.queryByText('Not in your library yet')).toBeNull())
    expect(mockUpdateGap).toHaveBeenCalledWith('g1', 'dismissed')
  })

  it('an answered question shows no such state', async () => {
    mockAskKnowledge.mockResolvedValue({ answer: 'Daily [1].', sources: [], known: true })
    render(<AskMemexPage />)
    fireEvent.change(screen.getByPlaceholderText(/ask anything/i), { target: { value: 'How often?' } })
    fireEvent.click(screen.getByLabelText('Send question'))
    await screen.findByText('Daily [1].')
    expect(screen.queryByText('Not in your library yet')).toBeNull()
  })
})

describe('a topic page among the sources', () => {
  it('is marked as a summary, and an ordinary note is not', async () => {
    mockAskKnowledge.mockResolvedValue({
      answer: 'Daily [1].', known: true,
      sources: [
        { id: 'n1', title: 'A real note', structured: {} },
        { id: 'p1', title: 'Topic: bread', structured: { topicPage: { scopeKey: 'tag:bread' } } },
      ],
    })
    render(<AskMemexPage />)
    fireEvent.change(screen.getByPlaceholderText(/ask anything/i), { target: { value: 'How often?' } })
    fireEvent.click(screen.getByLabelText('Send question'))
    await screen.findByText('Topic: bread')
    expect(screen.getAllByText('summary')).toHaveLength(1)
  })
})
