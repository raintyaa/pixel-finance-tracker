import type {
  DayLedgerSummary,
  LedgerIntegrityReport,
  LegacyTransaction,
  PeriodSummary,
  Transaction,
  TransactionKind,
  TransactionType,
  WeekLedgerSummary,
} from '../types/finance'

export const OPENING_BALANCE_CATEGORY = 'Saldo Awal'
export const ADJUSTMENT_CATEGORY = 'Penyesuaian Saldo'
export const ADMIN_FEE_CATEGORY = 'Biaya Admin'
export const ALLOWANCE_CATEGORY = 'Uang Saku'

const VALID_KINDS: readonly TransactionKind[] = [
  'income',
  'expense',
  'opening_balance',
  'adjustment',
]

/**
 * Menormalkan nominal Rupiah menjadi bilangan bulat non-negatif.
 */
export function normalizeRupiahAmount(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.round(value))
}

/**
 * Menentukan klasifikasi akuntansi bawaan berdasarkan arah kas (`type`) dan kategori.
 */
export function inferKindFromCategory(type: TransactionType, category: string): TransactionKind {
  if (category === OPENING_BALANCE_CATEGORY) return 'opening_balance'
  if (category === ADJUSTMENT_CATEGORY) return 'adjustment'
  return type === 'income' ? 'income' : 'expense'
}

/**
 * Menyelesaikan `TransactionKind` secara deterministik, baik dari field `kind` v5
 * maupun fallback otomatis untuk data legacy v4 / backup v1.0.
 */
export function resolveTransactionKind(
  tx: Pick<
    LegacyTransaction,
    'type' | 'category' | 'kind' | 'isClosedToBalance' | 'isAdjustmentExpense'
  >
): TransactionKind {
  if (tx.kind && VALID_KINDS.includes(tx.kind)) {
    return tx.kind
  }

  // Fallback untuk data legacy v4
  if (tx.isClosedToBalance === true) return 'adjustment'
  if (tx.type === 'expense' && tx.isAdjustmentExpense === false) return 'adjustment'
  if (tx.type === 'expense' && tx.isAdjustmentExpense === true) return 'expense'
  if (tx.category === OPENING_BALANCE_CATEGORY) return 'opening_balance'
  if (tx.category === ADJUSTMENT_CATEGORY) return 'adjustment'

  return tx.type === 'income' ? 'income' : 'expense'
}

/** Pemasukan operasional murni (dihitung ke kartu Uang Masuk & rasio simpan). */
export function isOperationalIncome(tx: Transaction | LegacyTransaction): boolean {
  return resolveTransactionKind(tx) === 'income'
}

/** Pengeluaran operasional murni (dihitung ke Pengeluaran, Budget, & Analisis). */
export function isOperationalExpense(tx: Transaction | LegacyTransaction): boolean {
  return resolveTransactionKind(tx) === 'expense'
}

/** Saldo awal kas (hanya memengaruhi Sisa Saldo Kas). */
export function isOpeningBalance(tx: Transaction | LegacyTransaction): boolean {
  return resolveTransactionKind(tx) === 'opening_balance'
}

/** Koreksi / transfer / penyeimbang kas (hanya memengaruhi Sisa Saldo Kas). */
export function isBalanceAdjustment(tx: Transaction | LegacyTransaction): boolean {
  return resolveTransactionKind(tx) === 'adjustment'
}

/** Entri non-operasional (Saldo Awal atau Penyesuaian Kas). */
export function isNonOperationalEntry(tx: Transaction | LegacyTransaction): boolean {
  const kind = resolveTransactionKind(tx)
  return kind === 'opening_balance' || kind === 'adjustment'
}

/**
 * Satu persamaan kas bertanda tunggal:
 * income -> +amount, expense -> -amount.
 */
export function getSignedCashFlow(tx: Pick<Transaction, 'type' | 'amount'>): number {
  const amount = normalizeRupiahAmount(tx.amount)
  return tx.type === 'income' ? amount : -amount
}

/**
 * Menghitung Sisa Saldo Kas riil seluruh riwayat dari jumlah aliran kas bertanda.
 */
export function calculateRealBalance(transactions: Transaction[]): number {
  return transactions.reduce((acc, tx) => acc + getSignedCashFlow(tx), 0)
}

/**
 * Menyaring transaksi sesuai cakupan periode (`month` YYYY-MM vs `all`).
 */
export function getPeriodTransactions(
  transactions: Transaction[],
  scope: 'month' | 'all',
  monthPrefix: string
): Transaction[] {
  return scope === 'month'
    ? transactions.filter((tx) => tx.date.startsWith(monthPrefix))
    : transactions
}

/**
 * Merangkum metrik operasional & kas untuk periode tertentu.
 * `Saldo Awal` dan `Penyesuaian Kas` dipisahkan agar tidak mencemari Uang Masuk & Pengeluaran.
 */
export function summarizePeriod(
  transactions: Transaction[],
  scope: 'month' | 'all',
  monthPrefix: string
): PeriodSummary {
  const scoped = getPeriodTransactions(transactions, scope, monthPrefix)

  let totalIncome = 0
  let totalExpense = 0
  let adjustmentNet = 0
  let openingBalanceTotal = 0
  let activeIncomeCount = 0
  let activeExpenseCount = 0

  for (const tx of scoped) {
    const kind = resolveTransactionKind(tx)
    const amount = normalizeRupiahAmount(tx.amount)

    if (kind === 'income') {
      totalIncome += amount
      activeIncomeCount += 1
    } else if (kind === 'expense') {
      totalExpense += amount
      activeExpenseCount += 1
    } else if (kind === 'opening_balance') {
      openingBalanceTotal += getSignedCashFlow(tx)
    } else {
      adjustmentNet += getSignedCashFlow(tx)
    }
  }

  const netCashFlow = totalIncome - totalExpense
  const savingsRate = totalIncome > 0 ? Math.round((netCashFlow / totalIncome) * 100) : null

  return {
    totalIncome,
    totalExpense,
    netCashFlow,
    savingsRate,
    adjustmentNet,
    openingBalanceTotal,
    activeIncomeCount,
    activeExpenseCount,
  }
}

/**
 * Menghitung total pemasukan operasional berkategori `Uang Saku` pada bulan aktif (YYYY-MM).
 */
export function getMonthlyAllowanceIncome(
  transactions: Transaction[],
  monthPrefix: string
): number {
  return transactions
    .filter(
      (tx) =>
        isOperationalIncome(tx) &&
        tx.category === ALLOWANCE_CATEGORY &&
        tx.date.startsWith(monthPrefix)
    )
    .reduce((sum, tx) => sum + normalizeRupiahAmount(tx.amount), 0)
}

export interface MonthlyAllowanceSummary {
  received: number
  firstReceivedDate: string | null
  spentSinceReceived: number
}

/**
 * Merangkum pemasukan `Uang Saku` bulan aktif beserta total pengeluaran operasional
 * yang terjadi sejak tanggal `Uang Saku` pertama masuk hingga akhir bulan aktif.
 */
export function getMonthlyAllowancePeriodSummary(
  transactions: Transaction[],
  monthPrefix: string
): MonthlyAllowanceSummary {
  const allowanceEntries = transactions.filter(
    (tx) =>
      isOperationalIncome(tx) &&
      tx.category === ALLOWANCE_CATEGORY &&
      tx.date.startsWith(monthPrefix) &&
      normalizeRupiahAmount(tx.amount) > 0
  )

  if (allowanceEntries.length === 0) {
    return {
      received: 0,
      firstReceivedDate: null,
      spentSinceReceived: 0,
    }
  }

  let received = 0
  let firstReceivedDate = allowanceEntries[0].date

  for (const tx of allowanceEntries) {
    received += normalizeRupiahAmount(tx.amount)
    if (tx.date < firstReceivedDate) {
      firstReceivedDate = tx.date
    }
  }

  const spentSinceReceived = transactions
    .filter(
      (tx) =>
        isOperationalExpense(tx) &&
        tx.date.startsWith(monthPrefix) &&
        tx.date >= firstReceivedDate
    )
    .reduce((sum, tx) => sum + normalizeRupiahAmount(tx.amount), 0)

  return {
    received,
    firstReceivedDate,
    spentSinceReceived,
  }
}

/**
 * Merangkum arus operasional harian pada satu kolom WeeklyTable.
 */
export function summarizeDay(dayTransactions: Transaction[]): DayLedgerSummary {
  let dayIncome = 0
  let dayExpense = 0

  for (const tx of dayTransactions) {
    const kind = resolveTransactionKind(tx)
    const amount = normalizeRupiahAmount(tx.amount)
    if (kind === 'income') {
      dayIncome += amount
    } else if (kind === 'expense') {
      dayExpense += amount
    }
  }

  return {
    dayIncome,
    dayExpense,
    netFlow: dayIncome - dayExpense,
    transactionCount: dayTransactions.length,
  }
}

/**
 * Merangkum akumulasi mingguan dari 7 hari di WeeklyTable.
 */
export function summarizeWeek(
  days: Array<{ dayIncome: number; dayExpense: number; transactions: Transaction[] }>
): WeekLedgerSummary {
  const totalIncome = days.reduce((acc, d) => acc + d.dayIncome, 0)
  const totalExpense = days.reduce((acc, d) => acc + d.dayExpense, 0)
  const maxDailyExpense = days.reduce((max, d) => Math.max(max, d.dayExpense), 0)
  const transactionCount = days.reduce((acc, d) => acc + d.transactions.length, 0)

  return {
    totalIncome,
    totalExpense,
    netCashFlow: totalIncome - totalExpense,
    avgDailyExpense: Math.round(totalExpense / 7),
    maxDailyExpense,
    transactionCount,
  }
}

function getDayOfWeekSafe(isoDate: string): number {
  const parts = isoDate.split('-').map(Number)
  if (parts.length !== 3 || parts.some((n) => isNaN(n))) return 0
  const [y, m, d] = parts
  return new Date(y, m - 1, d).getDay()
}

export interface ReconciliationParams {
  currentBalance: number
  targetBalance: number
  date: string
  customNote?: string
  treatAsOperational: boolean
  hasAdminFee?: boolean
  adminFeeAmount?: number
  adminFeeNote?: string
  now?: number
}

/**
 * Menghasilkan entri rekonsiliasi saldo yang simetris untuk kenaikan maupun penurunan kas.
 */
export function createReconciliationEntries(params: ReconciliationParams): Transaction[] {
  const {
    currentBalance,
    targetBalance,
    date,
    customNote,
    treatAsOperational,
    hasAdminFee = false,
    adminFeeAmount = 0,
    adminFeeNote,
    now = Date.now(),
  } = params

  const normalizedTarget = normalizeRupiahAmount(targetBalance)
  const difference = normalizedTarget - Math.round(currentBalance)
  if (difference === 0) return []

  const dayOfWeek = getDayOfWeekSafe(date)
  const trimmedNote = customNote?.trim() || ''

  if (difference < 0) {
    const totalDecrease = Math.abs(difference)
    const entries: Transaction[] = []

    if (hasAdminFee && adminFeeAmount > 0) {
      const actualAdminFee = Math.min(normalizeRupiahAmount(adminFeeAmount), totalDecrease)
      const remainingDecrease = totalDecrease - actualAdminFee

      if (actualAdminFee > 0) {
        entries.push({
          id: `tx-${now}-admin-fee`,
          kind: 'expense',
          type: 'expense',
          amount: actualAdminFee,
          description: adminFeeNote?.trim() || 'Biaya Admin Transfer',
          category: ADMIN_FEE_CATEGORY,
          date,
          dayOfWeek,
        })
      }

      if (remainingDecrease > 0) {
        entries.push({
          id: `tx-${now}-adjust-bal`,
          kind: treatAsOperational ? 'expense' : 'adjustment',
          type: 'expense',
          amount: remainingDecrease,
          description:
            trimmedNote ||
            (treatAsOperational
              ? 'Pengeluaran tak tercatat (Koreksi Saldo)'
              : 'Transfer / Penyesuaian Kas'),
          category: treatAsOperational ? 'Lain-lain' : ADJUSTMENT_CATEGORY,
          date,
          dayOfWeek,
        })
      }

      return entries
    }

    return [
      {
        id: `tx-${now}-${Math.floor(Math.random() * 100000)}`,
        kind: treatAsOperational ? 'expense' : 'adjustment',
        type: 'expense',
        amount: totalDecrease,
        description:
          trimmedNote ||
          (treatAsOperational
            ? 'Pengeluaran tak tercatat (Koreksi Saldo)'
            : 'Transfer / Penyesuaian Kas'),
        category: treatAsOperational ? 'Lain-lain' : ADJUSTMENT_CATEGORY,
        date,
        dayOfWeek,
      },
    ]
  }

  // Selisih bertambah (simetris: adjustment secara bawaan, atau income operasional jika dicentang)
  return [
    {
      id: `tx-${now}-${Math.floor(Math.random() * 100000)}`,
      kind: treatAsOperational ? 'income' : 'adjustment',
      type: 'income',
      amount: difference,
      description:
        trimmedNote ||
        (treatAsOperational
          ? 'Pemasukan tambahan (Koreksi Saldo)'
          : 'Penyesuaian Saldo (Koreksi Kas Naik)'),
      category: treatAsOperational ? 'Pemasukan Lain / Hadiah' : ADJUSTMENT_CATEGORY,
      date,
      dayOfWeek,
    },
  ]
}

export interface TransactionDraftInput {
  type: TransactionType
  amount: number
  description: string
  category: string
  date: string
  dayOfWeek: number
  kind?: TransactionKind
}

export interface ApplyTransactionEditOptions {
  affectBalance?: boolean
  fallbackId?: string
  now?: number
}

/**
 * Membangun transaksi baru atau hasil edit tanpa field bayangan.
 * Jika mode edit memilih `affectBalance === false` dan arah `type` tidak berubah,
 * sistem menghasilkan transaksi penyeimbang (`counterAdjustment`, `kind: 'adjustment'`)
 * agar Sisa Saldo Kas tetap utuh secara transparan.
 */
export function applyTransactionEdit(
  draft: TransactionDraftInput,
  initialData?: Transaction | null,
  options?: ApplyTransactionEditOptions
): { primary: Transaction; counterAdjustment: Transaction | null } {
  const now = options?.now ?? Date.now()
  const normalizedAmount = normalizeRupiahAmount(draft.amount)

  let nextKind: TransactionKind
  if (draft.kind && VALID_KINDS.includes(draft.kind)) {
    nextKind = draft.kind
  } else if (
    initialData &&
    initialData.type === draft.type &&
    draft.category === initialData.category &&
    initialData.kind &&
    VALID_KINDS.includes(initialData.kind)
  ) {
    nextKind = initialData.kind
  } else {
    nextKind = inferKindFromCategory(draft.type, draft.category)
  }

  const primary: Transaction = {
    id:
      initialData?.id ??
      options?.fallbackId ??
      `tx-${now}-${Math.floor(Math.random() * 100000)}`,
    kind: nextKind,
    type: draft.type,
    amount: normalizedAmount,
    description: draft.description,
    category: draft.category,
    date: draft.date,
    dayOfWeek: draft.dayOfWeek,
  }

  let counterAdjustment: Transaction | null = null

  if (initialData && options?.affectBalance === false) {
    const oldSigned = getSignedCashFlow(initialData)
    const newSigned = getSignedCashFlow(primary)
    const neededCashOffset = oldSigned - newSigned

    if (neededCashOffset !== 0) {
      counterAdjustment = {
        id: `tx-${now}-rebalance-${Math.floor(Math.random() * 100000)}`,
        kind: 'adjustment',
        type: neededCashOffset > 0 ? 'income' : 'expense',
        amount: Math.abs(neededCashOffset),
        category: ADJUSTMENT_CATEGORY,
        description: `Penyeimbang Saldo (Edit: ${primary.description || primary.category})`,
        date: primary.date,
        dayOfWeek: primary.dayOfWeek,
      }
    }
  }

  return { primary, counterAdjustment }
}

/**
 * Memverifikasi persamaan integritas buku kas secara menyeluruh:
 * `Saldo Kas Riil === Saldo Awal + Pemasukan Operasional - Pengeluaran Operasional + Net Koreksi Kas`.
 */
export function verifyLedgerIntegrity(transactions: Transaction[]): LedgerIntegrityReport {
  const realBalance = calculateRealBalance(transactions)
  let openingBalanceTotal = 0
  let allTimeIncome = 0
  let allTimeExpense = 0
  let allTimeAdjustmentNet = 0
  let invalidAmountCount = 0

  for (const tx of transactions) {
    if (!Number.isInteger(tx.amount) || tx.amount < 0) {
      invalidAmountCount += 1
    }

    const kind = resolveTransactionKind(tx)
    const signed = getSignedCashFlow(tx)
    const amount = normalizeRupiahAmount(tx.amount)

    if (kind === 'opening_balance') {
      openingBalanceTotal += signed
    } else if (kind === 'income') {
      allTimeIncome += amount
    } else if (kind === 'expense') {
      allTimeExpense += amount
    } else {
      allTimeAdjustmentNet += signed
    }
  }

  const expectedBalance =
    openingBalanceTotal + allTimeIncome - allTimeExpense + allTimeAdjustmentNet

  return {
    isBalanced: realBalance === expectedBalance && invalidAmountCount === 0,
    realBalance,
    expectedBalance,
    openingBalanceTotal,
    allTimeIncome,
    allTimeExpense,
    allTimeAdjustmentNet,
    invalidAmountCount,
  }
}
