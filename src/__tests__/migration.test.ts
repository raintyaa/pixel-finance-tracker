import { describe, expect, it } from 'vitest'
import { INITIAL_TRANSACTIONS } from '../data/initialData'
import type { LegacyTransaction } from '../types/finance'
import { calculateRealBalance, summarizePeriod, verifyLedgerIntegrity } from '../utils/ledger'
import {
  calculateLegacyRealBalance,
  DECEMBER_2026_TARGET_INCOME,
  migrateLedgerV4ToV5,
  migrateLegacyTransaction,
} from '../utils/ledgerMigration'

describe('v4-to-v5 ledger migration & December 2026 calibration', () => {
  it('Scenario A: calibrates Dec 2026 income from 1.256.000 + 144.000 adjustment to exact 1.356.000 while keeping Sisa Saldo Kas and expenses', () => {
    const legacyV4: LegacyTransaction[] = [
      {
        id: 'tx-open',
        type: 'income',
        amount: 1308855,
        description: 'Saldo Awal Akumulasi Kas',
        category: 'Saldo Awal',
        date: '2026-10-31',
        dayOfWeek: 6,
      },
      {
        id: 'tx-nov-inc',
        type: 'income',
        amount: 1500000,
        description: 'Uang Saku Nov',
        category: 'Uang Saku',
        date: '2026-11-01',
        dayOfWeek: 0,
      },
      {
        id: 'tx-dec-saku',
        type: 'income',
        amount: 1256000,
        description: 'Uang Saku Desember',
        category: 'Uang Saku',
        date: '2026-12-02',
        dayOfWeek: 3,
      },
      {
        id: 'tx-dec-adj-up',
        type: 'income',
        amount: 144000,
        description: 'Koreksi Kas Desember',
        category: 'Penyesuaian Saldo',
        date: '2026-12-08',
        dayOfWeek: 2,
      },
      {
        id: 'tx-dec-exp-1',
        type: 'expense',
        amount: 410000,
        description: 'Makan & Harian',
        category: 'Makanan & Minuman',
        date: '2026-12-09',
        dayOfWeek: 3,
      },
      {
        id: 'tx-dec-exp-2',
        type: 'expense',
        amount: 85000,
        description: 'Bensin & Transport',
        category: 'Transportasi',
        date: '2026-12-12',
        dayOfWeek: 6,
      },
      {
        id: 'tx-dec-admin',
        type: 'expense',
        amount: 6500,
        description: 'Biaya Admin Transfer',
        category: 'Biaya Admin',
        date: '2026-12-12',
        dayOfWeek: 6,
        isAdjustmentExpense: true,
      },
      {
        id: 'tx-dec-transfer',
        type: 'expense',
        amount: 200000,
        description: 'Transfer ke e-wallet',
        category: 'Penyesuaian Saldo',
        date: '2026-12-13',
        dayOfWeek: 0,
        isAdjustmentExpense: false,
      },
    ]

    const expectedRealBalance = calculateLegacyRealBalance(legacyV4)
    const migrated = migrateLedgerV4ToV5(legacyV4)

    // 1. Seluruh histori Desember tetap dipertahankan
    expect(migrated.some((tx) => tx.id === 'tx-dec-saku')).toBe(true)
    expect(migrated.some((tx) => tx.id === 'tx-dec-exp-1')).toBe(true)
    expect(migrated.some((tx) => tx.id === 'tx-dec-exp-2')).toBe(true)
    expect(migrated.some((tx) => tx.id === 'tx-dec-admin')).toBe(true)
    expect(migrated.some((tx) => tx.id === 'tx-dec-transfer')).toBe(true)

    // 2. Sisa Saldo Kas persis sama dengan saldo sebelum migrasi
    expect(calculateRealBalance(migrated)).toBe(expectedRealBalance)

    // 3. Uang Masuk Desember = tepat Rp 1.356.000
    const decSummary = summarizePeriod(migrated, 'month', '2026-12')
    expect(decSummary.totalIncome).toBe(DECEMBER_2026_TARGET_INCOME)

    // 4. Pengeluaran Desember mengikuti histori (410.000 + 85.000 + 6.500 = 501.500; transfer dikecualikan)
    expect(decSummary.totalExpense).toBe(501500)

    // 5. Persamaan akuntansi penuh valid
    expect(verifyLedgerIntegrity(migrated).isBalanced).toBe(true)
  })

  it('Scenario B: reclassifies/splits excess operational Dec 2026 income down to 1.356.000 without losing balance', () => {
    const legacyOverIncome: LegacyTransaction[] = [
      {
        id: 'tx-dec-1',
        type: 'income',
        amount: 1256000,
        description: 'Uang Saku Des',
        category: 'Uang Saku',
        date: '2026-12-01',
        dayOfWeek: 2,
      },
      {
        id: 'tx-dec-2',
        type: 'income',
        amount: 144000,
        description: 'Tambahan Dana',
        category: 'Pemasukan Lain / Hadiah',
        date: '2026-12-05',
        dayOfWeek: 6,
      },
      {
        id: 'tx-dec-exp',
        type: 'expense',
        amount: 300000,
        description: 'Kebutuhan Des',
        category: 'Belanja',
        date: '2026-12-10',
        dayOfWeek: 4,
      },
    ]

    const originalBalance = calculateLegacyRealBalance(legacyOverIncome)
    const migrated = migrateLedgerV4ToV5(legacyOverIncome)

    expect(calculateRealBalance(migrated)).toBe(originalBalance)
    expect(summarizePeriod(migrated, 'month', '2026-12').totalIncome).toBe(1356000)
    expect(summarizePeriod(migrated, 'month', '2026-12').totalExpense).toBe(300000)
    expect(verifyLedgerIntegrity(migrated).isBalanced).toBe(true)
  })

  it('Scenario C: preserves legacy balanceAmount and archived November isClosedToBalance entries accurately', () => {
    const legacyMixed: LegacyTransaction[] = [
      {
        id: 'tx-nov-inc-shadow',
        type: 'income',
        amount: 1800000,
        balanceAmount: 1500000,
        description: 'Uang Saku Nov (edit tanpa ubah saldo)',
        category: 'Uang Saku',
        date: '2026-11-01',
        dayOfWeek: 0,
      },
      {
        id: 'tx-nov-closed',
        type: 'expense',
        amount: 200000,
        description: 'Pengeluaran Diarsipkan',
        category: 'Makanan & Minuman',
        date: '2026-11-05',
        dayOfWeek: 4,
        isClosedToBalance: true,
      },
      {
        id: 'tx-dec-inc',
        type: 'income',
        amount: 1400000,
        description: 'Uang Saku Des',
        category: 'Uang Saku',
        date: '2026-12-01',
        dayOfWeek: 2,
      },
    ]

    const originalBalance = calculateLegacyRealBalance(legacyMixed) // 1.500.000 - 200.000 + 1.400.000 = 2.700.000
    const migrated = migrateLedgerV4ToV5(legacyMixed)

    expect(calculateRealBalance(migrated)).toBe(originalBalance)
    expect(summarizePeriod(migrated, 'month', '2026-12').totalIncome).toBe(1356000)
    // Archived Nov expense remains adjustment (0 operational expense in Nov)
    expect(summarizePeriod(migrated, 'month', '2026-11').totalExpense).toBe(0)
    expect(verifyLedgerIntegrity(migrated).isBalanced).toBe(true)
  })

  it('Scenario D: leaves Oct/Nov initial data untouched without fabricating December entries', () => {
    const initialAsLegacy = INITIAL_TRANSACTIONS as LegacyTransaction[]
    const originalBalance = calculateLegacyRealBalance(initialAsLegacy)
    const migrated = migrateLedgerV4ToV5(initialAsLegacy)

    expect(migrated).toHaveLength(INITIAL_TRANSACTIONS.length)
    expect(migrated.some((tx) => tx.date.startsWith('2026-12'))).toBe(false)
    expect(calculateRealBalance(migrated)).toBe(originalBalance)
    expect(summarizePeriod(migrated, 'month', '2026-11').totalIncome).toBe(1500000)
    expect(verifyLedgerIntegrity(migrated).isBalanced).toBe(true)
  })

  it('is idempotent when normalizing already-migrated transactions or re-running balanced migration', () => {
    const v4Dec: LegacyTransaction[] = [
      {
        id: 'tx-dec-saku',
        type: 'income',
        amount: 1256000,
        description: 'Uang Saku',
        category: 'Uang Saku',
        date: '2026-12-01',
        dayOfWeek: 2,
      },
    ]

    const firstPass = migrateLedgerV4ToV5(v4Dec)
    const secondPass = migrateLedgerV4ToV5(firstPass)
    expect(secondPass).toEqual(firstPass)

    const norm1 = migrateLegacyTransaction(firstPass[0])
    const norm2 = migrateLegacyTransaction(norm1)
    expect(norm2).toEqual(norm1)
  })
})
