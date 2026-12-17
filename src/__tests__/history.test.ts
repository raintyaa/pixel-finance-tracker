import { describe, expect, it } from 'vitest'
import type { BudgetConfig, Transaction } from '../types/finance'
import {
  createUndoSnapshot,
  isGlobalRedoShortcut,
  isGlobalUndoShortcut,
  popUndoSnapshot,
  pushUndoSnapshot,
  type UndoSnapshot,
} from '../utils/history'

const baseTx: Transaction = {
  id: 'tx-1',
  kind: 'expense',
  type: 'expense',
  amount: 25000,
  description: 'Kopi',
  category: 'Makanan & Minuman',
  date: '2026-12-10',
  dayOfWeek: 4,
}

const baseBudget: BudgetConfig = {
  monthlyLimit: 1500000,
}

describe('undo history utilities (Ctrl+Z)', () => {
  it('deep-clones transactions and budget so later mutations do not corrupt saved snapshots', () => {
    const txs = [{ ...baseTx }]
    const budget: BudgetConfig = { ...baseBudget, categoryLimits: { 'Makanan & Minuman': 500000 } }
    const snap = createUndoSnapshot('Ubah transaksi', {
      transactions: txs,
      budget,
      theme: 'neo-gold',
    })

    txs[0].amount = 999999
    txs.push({ ...baseTx, id: 'tx-2' })
    budget.monthlyLimit = 3000000
    if (budget.categoryLimits) budget.categoryLimits['Makanan & Minuman'] = 100000

    expect(snap.transactions).toHaveLength(1)
    expect(snap.transactions[0].amount).toBe(25000)
    expect(snap.budget.monthlyLimit).toBe(1500000)
    expect(snap.budget.categoryLimits?.['Makanan & Minuman']).toBe(500000)
    expect(snap.theme).toBe('neo-gold')
  })

  it('pushes and pops snapshots in LIFO order and enforces max capacity', () => {
    let stack: UndoSnapshot[] = []
    for (let i = 1; i <= 5; i++) {
      stack = pushUndoSnapshot(
        stack,
        createUndoSnapshot(`Aksi ${i}`, {
          transactions: [{ ...baseTx, amount: i * 1000 }],
          budget: baseBudget,
          theme: 'neo-gold',
        }),
        3
      )
    }

    expect(stack).toHaveLength(3)
    expect(stack.map((s) => s.label)).toEqual(['Aksi 3', 'Aksi 4', 'Aksi 5'])

    const firstPop = popUndoSnapshot(stack)
    expect(firstPop.snapshot?.label).toBe('Aksi 5')
    expect(firstPop.remaining.map((s) => s.label)).toEqual(['Aksi 3', 'Aksi 4'])

    const emptyPop = popUndoSnapshot([])
    expect(emptyPop.snapshot).toBeNull()
    expect(emptyPop.remaining).toEqual([])
  })

  it('recognizes Ctrl+Z and Cmd+Z globally while ignoring Shift/Alt and editable fields', () => {
    expect(
      isGlobalUndoShortcut({
        key: 'z',
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        target: null,
      })
    ).toBe(true)

    expect(
      isGlobalUndoShortcut({
        key: 'Z',
        ctrlKey: false,
        metaKey: true,
        shiftKey: false,
        altKey: false,
        target: { tagName: 'BODY' } as unknown as EventTarget,
      })
    ).toBe(true)

    // Ctrl+Shift+Z (Redo) should NOT trigger Undo
    expect(
      isGlobalUndoShortcut({
        key: 'z',
        ctrlKey: true,
        metaKey: false,
        shiftKey: true,
        altKey: false,
      })
    ).toBe(false)

    // Typing inside input / textarea / select / contentEditable should keep native text undo
    for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
      expect(
        isGlobalUndoShortcut({
          key: 'z',
          ctrlKey: true,
          metaKey: false,
          shiftKey: false,
          altKey: false,
          target: { tagName } as unknown as EventTarget,
        })
      ).toBe(false)
    }

    expect(
      isGlobalUndoShortcut({
        key: 'z',
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        target: { tagName: 'DIV', isContentEditable: true } as unknown as EventTarget,
      })
    ).toBe(false)
  })

  it('recognizes Ctrl+Y, Cmd+Y, Ctrl+Shift+Z, and Cmd+Shift+Z globally while ignoring Alt and editable fields', () => {
    expect(
      isGlobalRedoShortcut({
        key: 'y',
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        target: null,
      })
    ).toBe(true)

    expect(
      isGlobalRedoShortcut({
        key: 'Y',
        ctrlKey: false,
        metaKey: true,
        shiftKey: false,
        altKey: false,
        target: { tagName: 'BODY' } as unknown as EventTarget,
      })
    ).toBe(true)

    expect(
      isGlobalRedoShortcut({
        key: 'z',
        ctrlKey: true,
        metaKey: false,
        shiftKey: true,
        altKey: false,
      })
    ).toBe(true)

    expect(
      isGlobalRedoShortcut({
        key: 'Z',
        ctrlKey: false,
        metaKey: true,
        shiftKey: true,
        altKey: false,
      })
    ).toBe(true)

    // Alt or Ctrl+Shift+Y or plain Y should not trigger Redo
    expect(
      isGlobalRedoShortcut({
        key: 'y',
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: true,
      })
    ).toBe(false)

    expect(
      isGlobalRedoShortcut({
        key: 'y',
        ctrlKey: true,
        metaKey: false,
        shiftKey: true,
        altKey: false,
      })
    ).toBe(false)

    expect(
      isGlobalRedoShortcut({
        key: 'y',
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: false,
      })
    ).toBe(false)

    for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
      expect(
        isGlobalRedoShortcut({
          key: 'y',
          ctrlKey: true,
          metaKey: false,
          shiftKey: false,
          altKey: false,
          target: { tagName } as unknown as EventTarget,
        })
      ).toBe(false)
    }

    expect(
      isGlobalRedoShortcut({
        key: 'y',
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        target: { tagName: 'DIV', isContentEditable: true } as unknown as EventTarget,
      })
    ).toBe(false)
  })
})
