interface PaginationProps {
  page: number
  pageCount: number
  /** Index of the first item on this page, 1-based, for the range summary. */
  rangeStart: number
  rangeEnd: number
  total: number
  onPageChange: (page: number) => void
}

/**
 * Page controls for the case queue.
 *
 * Prev/Next plus a position readout rather than numbered buttons: the case count
 * is unbounded, and a reviewer works the queue in order rather than jumping to
 * page 7.
 */
export function Pagination({
  page,
  pageCount,
  rangeStart,
  rangeEnd,
  total,
  onPageChange,
}: PaginationProps) {
  if (pageCount <= 1) {
    return (
      <p className="pagination-summary">
        {total} {total === 1 ? 'case' : 'cases'}
      </p>
    )
  }

  return (
    <nav className="pagination" aria-label="Case queue pages">
      <p className="pagination-summary">
        Showing {rangeStart}–{rangeEnd} of {total}
      </p>

      <div className="pagination-controls">
        <button
          type="button"
          className="button button-ghost"
          onClick={() => onPageChange(page - 1)}
          disabled={page <= 1}
        >
          Previous
        </button>
        <span className="pagination-position" aria-current="page">
          Page {page} of {pageCount}
        </span>
        <button
          type="button"
          className="button button-ghost"
          onClick={() => onPageChange(page + 1)}
          disabled={page >= pageCount}
        >
          Next
        </button>
      </div>
    </nav>
  )
}
