import type { BudgetConfig, Transaction } from '../types/finance'
import type { ThemeId } from './storage'

export interface UndoSnapshot {
  label: string
  transactions: Transaction[]
  budget: BudgetConfig
  theme: ThemeId
}

export const MAX_UNDO_HISTORY = 50

function cloneBudget(budget: BudgetConfig): BudgetConfig {
  return {
    ...budget,
    categoryLimits: budget.categoryLimits ? { ...budget.categoryLimits } : undefined,
  }
}

/**
 * Membuat salinan immutable dari kondisi aplikasi sebelum perubahan diterapkan.
 */
export function createUndoSnapshot(
  label: string,
  state: {
    transactions: Transaction[]
    budget: BudgetConfig
    theme: ThemeId
  }
): UndoSnapshot {
  return {
    label,
    transactions: state.transactions.map((tx) => ({ ...tx })),
    budget: cloneBudget(state.budget),
    theme: state.theme,
  }
}

/**
 * Menambahkan snapshot baru ke tumpukan riwayat Undo dengan batas maksimum.
 */
export function pushUndoSnapshot(
  stack: UndoSnapshot[],
  snapshot: UndoSnapshot,
  maxEntries = MAX_UNDO_HISTORY
): UndoSnapshot[] {
  const next = [...stack, snapshot]
  if (next.length > maxEntries) {
    return next.slice(next.length - maxEntries)
  }
  return next
}

/**
 * Mengambil snapshot terakhir dari tumpukan Undo (LIFO).
 */
export function popUndoSnapshot(stack: UndoSnapshot[]): {
  snapshot: UndoSnapshot | null
  remaining: UndoSnapshot[]
} {
  if (stack.length === 0) {
    return { snapshot: null, remaining: stack }
  }
  return {
    snapshot: stack[stack.length - 1],
    remaining: stack.slice(0, -1),
  }
}

interface ShortcutEventLike {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
  target?: EventTarget | null
}

function isEditableTarget(target?: EventTarget | null): boolean {
  const candidate = target as {
    tagName?: string
    isContentEditable?: boolean
    closest?: (selector: string) => unknown
  } | null | undefined

  if (!candidate) return false

  const tag = candidate.tagName?.toUpperCase()
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || candidate.isContentEditable) {
    return true
  }

  return typeof candidate.closest === 'function' && Boolean(candidate.closest('[contenteditable="true"]'))
}

/**
 * Mengecek apakah event keyboard merupakan shortcut Undo global (Ctrl+Z / Cmd+Z)
 * tanpa Shift/Alt, dan tidak sedang mengetik di dalam input/textarea/select/contentEditable.
 */
export function isGlobalUndoShortcut(event: ShortcutEventLike): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) {
    return false
  }

  if (event.key.toLowerCase() !== 'z') {
    return false
  }

  return !isEditableTarget(event.target)
}

/**
 * Mengecek apakah event keyboard merupakan shortcut Redo global
 * (`Ctrl+Y`, `Cmd+Y`, `Ctrl+Shift+Z`, atau `Cmd+Shift+Z`) di luar elemen teks.
 */
export function isGlobalRedoShortcut(event: ShortcutEventLike): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) {
    return false
  }

  const key = event.key.toLowerCase()
  const isCtrlY = key === 'y' && !event.shiftKey
  const isShiftZ = key === 'z' && event.shiftKey

  if (!isCtrlY && !isShiftZ) {
    return false
  }

  return !isEditableTarget(event.target)
}
