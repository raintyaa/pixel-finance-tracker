import { DEFAULT_CATEGORIES } from '../data/initialData'
import type { Transaction, TransactionType } from '../types/finance'
import { DAYS_OF_WEEK } from './date'
import {
  ALLOWANCE_CATEGORY,
  applyTransactionEdit,
  calculateRealBalance,
  getMonthlyAllowanceIncome,
  isNonOperationalEntry,
  isOperationalExpense,
} from './ledger'

export {
  ALLOWANCE_CATEGORY,
  applyTransactionEdit,
  calculateRealBalance,
  getMonthlyAllowanceIncome,
}

export interface CategoryStat {
  category: string
  icon: string
  total: number
  count: number
  percentage: number
}

export interface DayStat {
  dayIndex: number
  dayName: string
  total: number
  count: number
  isHighest: boolean
}

export interface HistoryFilters {
  query: string
  type: 'all' | TransactionType
  category: string
  includeArchived: boolean
}

export interface TransactionDraft {
  type: TransactionType
  amount: number
  description: string
  category: string
  date: string
  dayOfWeek: number
}

export interface BuildTransactionOptions {
  fallbackId?: string
  /**
   * Khusus mode edit transaksi pemasukan:
   * - true (bawaan): selisih perubahan nominal ikut diterapkan ke Sisa Saldo Kas.
   * - false: hanya mengubah nominal catatan & Uang Masuk tanpa mengubah Sisa Saldo Kas.
   */
  affectBalance?: boolean
}

/**
 * @deprecated Gunakan `getSignedCashFlow` di `ledger.ts`. Dipertahankan sementara hingga Commit finalisasi tipe v5.
 */
export function getTransactionBalanceAmount(tx: Transaction): number {
  return tx.balanceAmount !== undefined ? tx.balanceAmount : tx.amount
}

/**
 * Membangun objek Transaction dari form melalui `applyTransactionEdit` di core ledger.
 */
export function buildTransactionPayload(
  draft: TransactionDraft,
  initialData?: Transaction | null,
  options?: BuildTransactionOptions
): Transaction {
  return applyTransactionEdit(draft, initialData, options).primary
}

/**
 * Menentukan apakah sebuah transaksi dihitung sebagai beban pengeluaran operasional aktif.
 */
export function isActiveExpense(tx: Transaction): boolean {
  return isOperationalExpense(tx)
}

/**
 * Menentukan apakah sebuah transaksi memotong batas budget bulanan (identik dengan pengeluaran aktif).
 */
export function isBudgetExpense(
  tx: Transaction,
  _excludeLegacyAdjustments = true
): boolean {
  void _excludeLegacyAdjustments
  return isOperationalExpense(tx)
}

/**
 * Mencari ikon kategori berdasarkan nama kategori dari daftar baku.
 */
export function getCategoryIcon(categoryName: string): string {
  const found = DEFAULT_CATEGORIES.find((c) => c.name === categoryName)
  return found ? found.icon : '📦'
}

/**
 * Mengelompokkan beban pengeluaran aktif per kategori, diurutkan dari nominal terbesar.
 */
export function getCategoryBreakdown(transactions: Transaction[]): CategoryStat[] {
  const activeExpenses = transactions.filter(isActiveExpense)
  const grandTotal = activeExpenses.reduce((sum, tx) => sum + tx.amount, 0)

  if (grandTotal === 0) return []

  const grouped = new Map<string, { total: number; count: number }>()

  for (const tx of activeExpenses) {
    const key = tx.category || 'Lain-lain'
    const current = grouped.get(key) ?? { total: 0, count: 0 }
    current.total += tx.amount
    current.count += 1
    grouped.set(key, current)
  }

  return Array.from(grouped.entries())
    .map(([category, { total, count }]) => ({
      category,
      icon: getCategoryIcon(category),
      total,
      count,
      percentage: Math.round((total / grandTotal) * 100),
    }))
    .sort((a, b) => b.total - a.total)
}

/**
 * Menghitung pola pengeluaran aktif berdasarkan hari dalam sepekan (Minggu s/d Sabtu).
 */
export function getDayOfWeekBreakdown(transactions: Transaction[]): DayStat[] {
  const totals = Array.from({ length: 7 }, () => ({ total: 0, count: 0 }))

  for (const tx of transactions) {
    if (!isActiveExpense(tx)) continue
    const idx = tx.dayOfWeek >= 0 && tx.dayOfWeek <= 6 ? tx.dayOfWeek : 0
    totals[idx].total += tx.amount
    totals[idx].count += 1
  }

  const maxTotal = totals.reduce((max, item) => Math.max(max, item.total), 0)

  return DAYS_OF_WEEK.map((dayName, dayIndex) => ({
    dayIndex,
    dayName,
    total: totals[dayIndex].total,
    count: totals[dayIndex].count,
    isHighest: maxTotal > 0 && totals[dayIndex].total === maxTotal,
  }))
}

/**
 * Menyaring dan mengurutkan riwayat transaksi berdasarkan pencarian, tipe, kategori, dan arsip.
 */
export function filterTransactions(
  transactions: Transaction[],
  filters: HistoryFilters
): Transaction[] {
  const normalizedQuery = filters.query.trim().toLowerCase()

  return transactions
    .filter((tx) => {
      if (filters.type !== 'all' && tx.type !== filters.type) {
        return false
      }

      if (filters.category !== 'all' && tx.category !== filters.category) {
        return false
      }

      if (!filters.includeArchived && isNonOperationalEntry(tx)) {
        return false
      }

      if (normalizedQuery) {
        const desc = (tx.description || '').toLowerCase()
        const cat = (tx.category || '').toLowerCase()
        if (!desc.includes(normalizedQuery) && !cat.includes(normalizedQuery)) {
          return false
        }
      }

      return true
    })
    .sort((a, b) => b.date.localeCompare(a.date))
}

export type BudgetStatusLevel = 'healthy' | 'warning' | 'critical' | 'over'

export interface AllowanceUsageInfo {
  received: number
  hasAllowance: boolean
  health: BudgetHealth | null
}

/**
 * Menghitung bar penggunaan pemasukan 'Uang Saku' bulan berjalan:
 * - Jika belum ada uang saku masuk (0): hasAllowance = false, health = null
 * - Jika ada uang saku masuk (> 0): kesehatan bar dihitung terhadap nominal uang saku cair tersebut
 */
export function getAllowanceUsage(
  expense: number,
  allowanceIncome: number
): AllowanceUsageInfo {
  const received = Math.max(0, allowanceIncome)
  if (received === 0) {
    return {
      received: 0,
      hasAllowance: false,
      health: null,
    }
  }

  return {
    received,
    hasAllowance: true,
    health: getBudgetHealth(expense, received),
  }
}

export interface BudgetHealth {
  activeBudget: number
  remainingBudget: number
  usedPercentage: number
  remainingHpPercentage: number
  status: BudgetStatusLevel
  statusLabel: string
  hearts: 0 | 1 | 2 | 3
}

/**
 * Menghitung daya tahan HP anggaran (100% -> 0% seiring kenaikan pengeluaran).
 */
export function getBudgetHealth(expense: number, limit: number): BudgetHealth {
  const activeBudget = limit > 0 ? limit : 1500000
  const remainingBudget = activeBudget - expense
  const usedPercentage = Math.round((expense / activeBudget) * 100)
  const remainingHpPercentage = Math.max(
    0,
    Math.min(100, Math.round((remainingBudget / activeBudget) * 100))
  )

  if (remainingBudget < 0) {
    return {
      activeBudget,
      remainingBudget,
      usedPercentage,
      remainingHpPercentage: 0,
      status: 'over',
      statusLabel: 'OVER BUDGET!',
      hearts: 0,
    }
  }

  if (remainingHpPercentage <= 20) {
    return {
      activeBudget,
      remainingBudget,
      usedPercentage,
      remainingHpPercentage,
      status: 'critical',
      statusLabel: 'HAMPIR HABIS',
      hearts: 1,
    }
  }

  if (remainingHpPercentage <= 50) {
    return {
      activeBudget,
      remainingBudget,
      usedPercentage,
      remainingHpPercentage,
      status: 'warning',
      statusLabel: 'MULAI MENIPIS',
      hearts: 2,
    }
  }

  return {
    activeBudget,
    remainingBudget,
    usedPercentage,
    remainingHpPercentage,
    status: 'healthy',
    statusLabel: 'DOMPET SEHAT',
    hearts: 3,
  }
}
