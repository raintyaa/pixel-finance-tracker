// 1. Tipe Arah Kas: Pengeluaran (expense) atau Pemasukan (income)
export type TransactionType = 'expense' | 'income'

// 1B. Klasifikasi Akuntansi Tegas (v5)
export type TransactionKind =
    | 'income'
    | 'expense'
    | 'opening_balance'
    | 'adjustment'

// 2. Definisi Kategori
export interface Category {
    id: string
    name: string
    icon: string // Simbol / representasi ikon pixel (misal: 🍔, 🚗, 💰)
    type: TransactionType
}

// 3. Model Utama Transaksi Harian (Accounting Engine v5)
export interface Transaction {
    id: string
    kind?: TransactionKind // Klasifikasi akuntansi eksplisit (diwajibkan pada finalisasi v5)
    type: TransactionType
    amount: number // Nominal uang bulat non-negatif dalam Rupiah (contoh: 25000)
    description: string // Keterangan transaksi (contoh: "Makan siang nasi padang")
    category: string // Nama atau ID kategori
    date: string // Format ISO "YYYY-MM-DD"
    dayOfWeek: number // 0 = Minggu, 1 = Senin, 2 = Selasa, ..., 6 = Sabtu
    /** @deprecated Dipertahankan sementara selama migrasi bertahap v4 -> v5 */
    isClosedToBalance?: boolean
    /** @deprecated Dipertahankan sementara selama migrasi bertahap v4 -> v5 */
    isAdjustmentExpense?: boolean
    /** @deprecated Dipertahankan sementara selama migrasi bertahap v4 -> v5 */
    balanceAmount?: number
}

// 3B. Model Transaksi Legacy (v4 & Backup v1.0) untuk Migrasi Deterministik
export interface LegacyTransaction {
    id: string
    kind?: TransactionKind
    type: TransactionType
    amount: number
    description: string
    category: string
    date: string
    dayOfWeek: number
    isClosedToBalance?: boolean
    isAdjustmentExpense?: boolean
    balanceAmount?: number
}

// 4. Model Navigasi Periode Mingguan (Bulan & Minggu ke-N)
export interface WeekPeriod {
    year: number // Contoh: 2026
    month: number // 1 - 12 (Januari - Desember)
    weekNumber: number // 1 - 5 (Minggu ke-1 s/d Minggu ke-5)
    startDate: string // Tanggal awal minggu (Hari Minggu)
    endDate: string // Tanggal akhir minggu (Hari Sabtu)
}

// 5. Model Ringkasan Keuangan Periode, Harian, Mingguan & Integritas Buku Kas
export interface PeriodSummary {
    totalIncome: number
    totalExpense: number
    netCashFlow: number
    savingsRate: number | null
    adjustmentNet: number
    openingBalanceTotal: number
    activeIncomeCount: number
    activeExpenseCount: number
}

export interface DayLedgerSummary {
    dayIncome: number
    dayExpense: number
    netFlow: number
    transactionCount: number
}

export interface WeekLedgerSummary {
    totalIncome: number
    totalExpense: number
    netCashFlow: number
    avgDailyExpense: number
    maxDailyExpense: number
    transactionCount: number
}

export interface LedgerIntegrityReport {
    isBalanced: boolean
    realBalance: number
    expectedBalance: number
    openingBalanceTotal: number
    allTimeIncome: number
    allTimeExpense: number
    allTimeAdjustmentNet: number
    invalidAmountCount: number
}

export interface WeeklySummary {
    totalIncome: number
    totalExpense: number
    netBalance: number // Saldo bersih (Pemasukan - Pengeluaran)
}

// 6. Model Batas Budget Bulanan (Hari 11)
export interface BudgetConfig {
    monthlyLimit: number // Batas pengeluaran bulanan dalam Rupiah (contoh: 2500000)
    categoryLimits?: Record<string, number> // Batas opsional per kategori
    /** @deprecated Dipertahankan sementara selama migrasi bertahap v4 -> v5 */
    excludeAdjustmentsFromBudget?: boolean
}

// 7. Model Cadangan Data Eksternal (Hari 12)
export interface BackupData {
    version: string
    exportedAt: string
    appName: string
    transactions: Transaction[]
    budget?: BudgetConfig
}