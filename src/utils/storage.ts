import { INITIAL_TRANSACTIONS } from '../data/initialData'
import type { BudgetConfig, LegacyTransaction, Transaction } from '../types/finance'
import { migrateLedgerV4ToV5, migrateLegacyTransaction } from './ledgerMigration'

/**
 * Utilitas persistensi data transaksi dan batas budget di LocalStorage.
 * Menggunakan Web Storage API bawaan browser tanpa dependensi tambahan.
 */
export const STORAGE_KEY = 'pixel_ledger_transactions_v5'
export const STORAGE_BACKUP_KEY = 'pixel_ledger_transactions_backup_v5'
export const LEGACY_V4_STORAGE_KEY = 'pixel_ledger_transactions_v4'
export const LEGACY_V4_BACKUP_KEY = 'pixel_ledger_transactions_backup_v4'
export const STORAGE_BUDGET_KEY = 'pixel_ledger_budget_v1'
export const STORAGE_THEME_KEY = 'pixel_ledger_theme_v1'

export type ThemeId = 'neo-gold' | 'warm-paper' | 'cyber-arcade'

const VALID_THEMES: readonly ThemeId[] = ['neo-gold', 'warm-paper', 'cyber-arcade']

export const DEFAULT_BUDGET: BudgetConfig = {
  monthlyLimit: 1500000,
  excludeAdjustmentsFromBudget: true,
}

/** Cek ketersediaan LocalStorage (mis. private browsing / SSR) tanpa melempar error. */
function getStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

function parseTransactionArray(raw: string | null): LegacyTransaction[] | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as LegacyTransaction[]) : null
  } catch {
    return null
  }
}

/**
 * Membaca transaksi dari LocalStorage (v5) dengan auto-migrasi satu kali dari v4 tanpa menghapus arsip v4.
 * Jika data kosong, rusak, atau gagal di-parse, gunakan data awal sebagai fallback aman.
 */
export function loadTransactions(): Transaction[] {
  const storage = getStorage()
  if (!storage) return INITIAL_TRANSACTIONS

  try {
    // Bersihkan data contoh versi lama (v1-v3), PERTAHANKAN v4 sebagai arsip baca-saja
    storage.removeItem('pixel_ledger_transactions_v1')
    storage.removeItem('pixel_ledger_transactions_v2')
    storage.removeItem('pixel_ledger_transactions_v3')
    storage.removeItem('pixel_ledger_transactions_backup')
    storage.removeItem('pixel_ledger_transactions_backup_v3')

    // 1. Data v5 utama
    const primaryV5 = parseTransactionArray(storage.getItem(STORAGE_KEY))
    if (primaryV5 !== null) {
      return primaryV5.map(migrateLegacyTransaction)
    }

    // 2. Fallback ke snapshot cadangan v5 jika ada
    const backupV5 = parseTransactionArray(storage.getItem(STORAGE_BACKUP_KEY))
    if (backupV5 !== null && backupV5.length > 0) {
      const normalized = backupV5.map(migrateLegacyTransaction)
      storage.setItem(STORAGE_KEY, JSON.stringify(normalized))
      return normalized
    }

    // 3. Auto-migrasi satu kali dari v4 (utama atau backup v4) ke v5 (arsip v4 tetap utuh)
    const legacyV4 =
      parseTransactionArray(storage.getItem(LEGACY_V4_STORAGE_KEY)) ??
      parseTransactionArray(storage.getItem(LEGACY_V4_BACKUP_KEY))

    if (legacyV4 !== null && legacyV4.length > 0) {
      const migrated = migrateLedgerV4ToV5(legacyV4)
      const serialized = JSON.stringify(migrated)
      storage.setItem(STORAGE_KEY, serialized)
      storage.setItem(STORAGE_BACKUP_KEY, serialized)
      return migrated
    }

    return INITIAL_TRANSACTIONS
  } catch (error) {
    console.warn('Gagal membaca transaksi dari LocalStorage:', error)
    return INITIAL_TRANSACTIONS
  }
}

/**
 * Menyimpan seluruh transaksi ke LocalStorage sebagai JSON string.
 * Error seperti quota exceeded atau private browsing ditangani agar aplikasi tetap berjalan.
 */
export function saveTransactions(transactions: Transaction[]): void {
  const storage = getStorage()
  if (!storage) return

  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(transactions))
    if (transactions.length > 0) {
      storage.setItem(STORAGE_BACKUP_KEY, JSON.stringify(transactions))
    }
  } catch (error) {
    console.warn('Gagal menyimpan transaksi ke LocalStorage:', error)
  }
}

/**
 * Menghapus data transaksi dari LocalStorage (termasuk arsip v4 agar reset pabrik bersih).
 * Data awal akan dimuat kembali pada pembacaan berikutnya.
 */
export function resetTransactionsToDefault(): void {
  const storage = getStorage()
  if (!storage) return

  try {
    storage.removeItem(STORAGE_KEY)
    storage.removeItem(STORAGE_BACKUP_KEY)
    storage.removeItem(LEGACY_V4_STORAGE_KEY)
    storage.removeItem(LEGACY_V4_BACKUP_KEY)
    storage.removeItem('pixel_ledger_transactions_v1')
    storage.removeItem('pixel_ledger_transactions_v2')
    storage.removeItem('pixel_ledger_transactions_v3')
    storage.removeItem('pixel_ledger_transactions_backup')
    storage.removeItem('pixel_ledger_transactions_backup_v3')
  } catch (error) {
    console.warn('Gagal mereset transaksi di LocalStorage:', error)
  }
}

/**
 * Membaca batas budget dari LocalStorage.
 * Mengembalikan konfigurasi default jika belum pernah disetel atau terjadi kegagalan parse.
 */
export function loadBudget(): BudgetConfig {
  const storage = getStorage()
  if (!storage) return DEFAULT_BUDGET

  try {
    const raw = storage.getItem(STORAGE_BUDGET_KEY)
    if (!raw) return DEFAULT_BUDGET

    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return DEFAULT_BUDGET

    const candidate = parsed as Partial<BudgetConfig>
    const monthlyLimit =
      typeof candidate.monthlyLimit === 'number' && candidate.monthlyLimit >= 0
        ? candidate.monthlyLimit
        : DEFAULT_BUDGET.monthlyLimit

    const excludeAdjustmentsFromBudget =
      typeof candidate.excludeAdjustmentsFromBudget === 'boolean'
        ? candidate.excludeAdjustmentsFromBudget
        : DEFAULT_BUDGET.excludeAdjustmentsFromBudget

    return {
      monthlyLimit,
      categoryLimits: candidate.categoryLimits,
      excludeAdjustmentsFromBudget,
    }
  } catch (error) {
    console.warn('Gagal membaca batas budget dari LocalStorage:', error)
    return DEFAULT_BUDGET
  }
}

/**
 * Menyimpan batas budget ke LocalStorage.
 */
export function saveBudget(budget: BudgetConfig): void {
  const storage = getStorage()
  if (!storage) return

  try {
    storage.setItem(STORAGE_BUDGET_KEY, JSON.stringify(budget))
  } catch (error) {
    console.warn('Gagal menyimpan batas budget ke LocalStorage:', error)
  }
}

/**
 * Membaca tema kartrid yang dipilih pengguna dari LocalStorage.
 */
export function loadTheme(): ThemeId {
  const storage = getStorage()
  if (!storage) return 'neo-gold'

  try {
    const raw = storage.getItem(STORAGE_THEME_KEY) as ThemeId | null
    return raw && VALID_THEMES.includes(raw) ? raw : 'neo-gold'
  } catch {
    return 'neo-gold'
  }
}

/**
 * Menyimpan pilihan tema kartrid ke LocalStorage.
 */
export function saveTheme(theme: ThemeId): void {
  const storage = getStorage()
  if (!storage) return

  try {
    storage.setItem(STORAGE_THEME_KEY, theme)
  } catch (error) {
    console.warn('Gagal menyimpan tema ke LocalStorage:', error)
  }
}
