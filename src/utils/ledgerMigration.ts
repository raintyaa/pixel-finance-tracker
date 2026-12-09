import type { LegacyTransaction, Transaction } from '../types/finance'
import { getDayOfWeekFromDate } from './date'
import {
  ADJUSTMENT_CATEGORY,
  ALLOWANCE_CATEGORY,
  calculateRealBalance,
  isOperationalIncome,
  normalizeRupiahAmount,
  resolveTransactionKind,
} from './ledger'

export const DECEMBER_2026_PREFIX = '2026-12'
export const DECEMBER_2026_TARGET_INCOME = 1356000

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export interface MigrationOptions {
  calibrateDecember2026?: boolean
  targetDecemberIncome?: number
}

function getSafeDayOfWeek(date: string, fallbackDayOfWeek?: number): number {
  if (ISO_DATE_PATTERN.test(date)) {
    return getDayOfWeekFromDate(date)
  }
  return typeof fallbackDayOfWeek === 'number' && !isNaN(fallbackDayOfWeek)
    ? fallbackDayOfWeek
    : 0
}

/**
 * Menghitung Sisa Saldo Kas riil menggunakan aturan legacy v4 (`balanceAmount ?? amount`),
 * agar saldo pasca-migrasi tepat sama dengan tampilan sebelum migrasi.
 */
export function calculateLegacyRealBalance(legacyTxs: LegacyTransaction[]): number {
  let income = 0
  let expense = 0

  for (const tx of legacyTxs) {
    const rawBalance =
      typeof tx.balanceAmount === 'number' && Number.isFinite(tx.balanceAmount)
        ? tx.balanceAmount
        : Number(tx.amount)
    const normalized = normalizeRupiahAmount(rawBalance)

    if (tx.type === 'income') {
      income += normalized
    } else if (tx.type === 'expense') {
      expense += normalized
    }
  }

  return income - expense
}

/**
 * Menormalkan satu entri transaksi legacy/v5 menjadi struktur bersih v5 (idempoten).
 * Seluruh field legacy (`isClosedToBalance`, `isAdjustmentExpense`, `balanceAmount`) dihapus.
 */
export function migrateLegacyTransaction(tx: LegacyTransaction): Transaction {
  const date = typeof tx.date === 'string' ? tx.date : '2026-01-01'
  return {
    id: String(tx.id),
    kind: resolveTransactionKind(tx),
    type: tx.type,
    amount: normalizeRupiahAmount(Number(tx.amount)),
    description: String(tx.description || ''),
    category: String(tx.category || 'Lain-lain'),
    date,
    dayOfWeek: getSafeDayOfWeek(date, tx.dayOfWeek),
  }
}

function pickLatestDate(txs: Transaction[], prefix?: string): string {
  const filtered = prefix ? txs.filter((tx) => tx.date.startsWith(prefix)) : txs
  if (filtered.length === 0) return prefix ? `${prefix}-01` : '2026-12-01'
  return filtered.reduce(
    (latest, tx) => (tx.date > latest ? tx.date : latest),
    filtered[0].date
  )
}

/**
 * Memigrasikan seluruh ledger v4 ke skema akuntansi v5:
 * 1. Mempertahankan 100% histori transaksi yang ada.
 * 2. Mengkalibrasi `Uang Masuk` Desember 2026 ke target (bawaan Rp 1.356.000) bila ada data Desember 2026.
 * 3. Mengunci `Sisa Saldo Kas` persis sama dengan saldo riil sebelum migrasi melalui entri `adjustment`.
 */
export function migrateLedgerV4ToV5(
  legacyTxs: LegacyTransaction[],
  options?: MigrationOptions
): Transaction[] {
  const calibrateDecember2026 = options?.calibrateDecember2026 ?? true
  const targetDecemberIncome = options?.targetDecemberIncome ?? DECEMBER_2026_TARGET_INCOME

  const originalRealBalance = calculateLegacyRealBalance(legacyTxs)
  const migrated: Transaction[] = legacyTxs.map(migrateLegacyTransaction)

  const hasDecember2026 = migrated.some((tx) => tx.date.startsWith(DECEMBER_2026_PREFIX))

  if (calibrateDecember2026 && hasDecember2026) {
    const currentDecIncome = migrated
      .filter((tx) => tx.date.startsWith(DECEMBER_2026_PREFIX) && isOperationalIncome(tx))
      .reduce((sum, tx) => sum + tx.amount, 0)

    const decDelta = targetDecemberIncome - currentDecIncome

    if (decDelta > 0) {
      const decIncomes = migrated.filter(
        (tx) => tx.date.startsWith(DECEMBER_2026_PREFIX) && isOperationalIncome(tx)
      )
      const calDate =
        decIncomes.length > 0
          ? pickLatestDate(decIncomes, DECEMBER_2026_PREFIX)
          : `${DECEMBER_2026_PREFIX}-01`

      migrated.push({
        id: 'tx-v5-dec-income-calibration',
        kind: 'income',
        type: 'income',
        amount: decDelta,
        description: 'Kalibrasi Pemasukan Desember 2026 (Migrasi v5)',
        category: ALLOWANCE_CATEGORY,
        date: calDate,
        dayOfWeek: getSafeDayOfWeek(calDate),
      })
    } else if (decDelta < 0) {
      let remainingExcess = Math.abs(decDelta)
      const candidates = migrated
        .filter((tx) => tx.date.startsWith(DECEMBER_2026_PREFIX) && isOperationalIncome(tx))
        .sort((a, b) => {
          const aIsAllowance = a.category === ALLOWANCE_CATEGORY ? 1 : 0
          const bIsAllowance = b.category === ALLOWANCE_CATEGORY ? 1 : 0
          if (aIsAllowance !== bIsAllowance) return aIsAllowance - bIsAllowance
          return b.date.localeCompare(a.date)
        })

      const reclassifiedEntries: Transaction[] = []

      for (const tx of candidates) {
        if (remainingExcess <= 0) break

        if (tx.amount <= remainingExcess) {
          tx.kind = 'adjustment'
          remainingExcess -= tx.amount
        } else {
          tx.amount -= remainingExcess
          reclassifiedEntries.push({
            id: `${tx.id}-v5-reclass`,
            kind: 'adjustment',
            type: 'income',
            amount: remainingExcess,
            description: `Revisi Klasifikasi Pemasukan (${tx.description || tx.category})`,
            category: ADJUSTMENT_CATEGORY,
            date: tx.date,
            dayOfWeek: tx.dayOfWeek,
          })
          remainingExcess = 0
        }
      }

      migrated.push(...reclassifiedEntries)
    }
  }

  // Kunci Sisa Saldo Kas agar tetap identik dengan saldo sebelum migrasi
  const balanceGap = originalRealBalance - calculateRealBalance(migrated)
  if (balanceGap !== 0) {
    const lockDate = hasDecember2026
      ? pickLatestDate(migrated, DECEMBER_2026_PREFIX)
      : pickLatestDate(migrated)

    migrated.push({
      id: 'tx-v5-migration-balance-lock',
      kind: 'adjustment',
      type: balanceGap > 0 ? 'income' : 'expense',
      amount: Math.abs(balanceGap),
      description: 'Penyeimbang Migrasi Sistem Akuntansi v5',
      category: ADJUSTMENT_CATEGORY,
      date: lockDate,
      dayOfWeek: getSafeDayOfWeek(lockDate),
    })
  }

  return migrated
}
