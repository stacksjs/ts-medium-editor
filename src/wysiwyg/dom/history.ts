export interface SelectionBookmark {
  start: number
  end: number
  blockIndex: number
}

export interface HistoryEntry {
  html: string
  bookmark: SelectionBookmark | null
  timestamp: number
}

/**
 * Deterministic Undo/Redo history stack with selection bookmarking and
 * burst coalescing for smooth typing.
 */
export class HistoryStack {
  private entries: HistoryEntry[] = []
  private index = -1
  private limit: number
  private coalesceMs: number

  constructor(limit: number = 100, coalesceMs: number = 400) {
    this.limit = Math.max(2, limit)
    this.coalesceMs = coalesceMs
  }

  public init(html: string, bookmark: SelectionBookmark | null = null): void {
    this.entries = [{ html, bookmark, timestamp: Date.now() }]
    this.index = 0
  }

  public push(html: string, bookmark: SelectionBookmark | null = null, force: boolean = false): void {
    const current = this.entries[this.index]
    if (current && current.html === html) {
      current.bookmark = bookmark
      return
    }

    const now = Date.now()
    // Drop any redo branch
    if (this.index < this.entries.length - 1) {
      this.entries.splice(this.index + 1)
    }

    // Coalesce rapid non-forced typing snapshots into the top entry (preserving initial entry at index 0)
    if (!force && this.index > 0 && current && now - current.timestamp < this.coalesceMs) {
      current.html = html
      current.bookmark = bookmark
      current.timestamp = now
      return
    }

    this.entries.push({ html, bookmark, timestamp: now })
    if (this.entries.length > this.limit) {
      this.entries.shift()
    }
    this.index = this.entries.length - 1
  }

  public canUndo(): boolean {
    return this.index > 0
  }

  public canRedo(): boolean {
    return this.index >= 0 && this.index < this.entries.length - 1
  }

  public undo(): HistoryEntry | null {
    if (!this.canUndo()) return null
    this.index--
    return this.entries[this.index] ?? null
  }

  public redo(): HistoryEntry | null {
    if (!this.canRedo()) return null
    this.index++
    return this.entries[this.index] ?? null
  }

  public clear(html: string = ''): void {
    this.init(html, null)
  }
}
