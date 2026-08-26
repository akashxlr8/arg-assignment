import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { createQuery } from '../api/client'
import { displayValue, fieldLabel, sectionLabel } from '../lib/format'
import type { AnnotatedField } from '../types'

/** The field a reviewer is challenging, as held by the parent screen. */
export interface QueryTarget {
  sectionKey: string
  fieldKey: string
  field: AnnotatedField
}

interface QueryModalProps {
  caseId: string
  target: QueryTarget
  onClose: () => void
  /** Called with the created query's field path once the backend accepts it. */
  onCreated: (fieldPath: string) => void
}

/**
 * Modal for raising a query against a conflicting field.
 *
 * It restates the disputed values so the reviewer can write the question without
 * scrolling back to the row, and keeps their text on the screen if the POST
 * fails — a failed submit must never cost someone their typing.
 *
 * Mounted only while a field is targeted, so mount/unmount is open/close: focus
 * moves to the textarea on mount and back to the triggering button on unmount.
 */
export function QueryModal({ caseId, target, onClose, onCreated }: QueryModalProps) {
  const { sectionKey, fieldKey, field } = target
  const fieldPath = `${sectionKey}.${fieldKey}`

  const [question, setQuestion] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null
    textareaRef.current?.focus()
    return () => trigger?.focus?.()
  }, [])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setSubmitting(true)
    setError(null)

    try {
      await createQuery({ caseId, fieldPath, question: question.trim() })
      onCreated(fieldPath)
      onClose()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not raise the query.')
      setSubmitting(false)
    }
  }

  return (
    <div className="modal-overlay" onMouseDown={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="query-modal-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="modal-header">
          <h2 id="query-modal-title">Raise query</h2>
          <p className="modal-subtitle">
            {sectionLabel(sectionKey)} · {fieldLabel(fieldKey)}
          </p>
        </header>

        <div className="modal-context">
          <div>
            <span className="modal-context-tag">Follow-up value</span>
            <span className="modal-context-value">{displayValue(field.value)}</span>
          </div>
          <div>
            <span className="modal-context-tag">Previous value</span>
            <span className="modal-context-value modal-context-previous">
              {displayValue(field.previous_value)}
            </span>
          </div>
        </div>

        <form className="modal-form" onSubmit={handleSubmit}>
          <label className="modal-label" htmlFor="query-question">
            Question for the reporting site
          </label>
          <textarea
            id="query-question"
            ref={textareaRef}
            className="modal-textarea"
            rows={4}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="e.g. The follow-up changes the onset date — please confirm which is correct."
          />

          {error && <p className="modal-error">{error}</p>}

          <div className="modal-actions">
            <button type="button" className="button button-ghost" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="button button-primary"
              disabled={submitting || question.trim() === ''}
            >
              {submitting ? 'Submitting…' : 'Submit query'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
