import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import NoteCard from './NoteCard'

const base = {
  id: 'n1',
  title: 'Topic: dinner',
  type: 'note' as const,
  content: '## What the notes say\n\n- Chicken is **marinated** in yoghurt. [1]\n',
  structured: {},
  source: 'manual' as const,
  reviewed: true,
  createdAt: new Date(),
  updatedAt: new Date(),
  categories: [],
  tags: [],
}

describe('NoteCard preview', () => {
  it('shows a Markdown note as plain text, without the # and ** marks', () => {
    render(<NoteCard item={base} />)
    expect(screen.getByText(/What the notes say Chicken is marinated in yoghurt/)).toBeInTheDocument()
    expect(screen.queryByText(/##|\*\*/)).toBeNull()
  })

  it('leaves an ordinary note as it was', () => {
    render(<NoteCard item={{ ...base, title: 'Shopping', content: 'Milk, eggs and bread' }} />)
    expect(screen.getByText('Milk, eggs and bread')).toBeInTheDocument()
  })
})
