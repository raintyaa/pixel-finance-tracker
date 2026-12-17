import { describe, expect, it } from 'vitest'
import type { Transaction } from '../types/finance'
import { getCategoryBreakdown, getDayOfWeekBreakdown } from '../utils/analytics'
import {
  applyTransactionEdit,
  calculateRealBalance,
  createReconciliationEntries,
  getMonthlyAllowancePeriodSummary,
  inferKindFromCategory,
  normalizeRupiahAmount,
  summarizeDay,
  summarizePeriod,
  summarizeWeek,
  verifyLedgerIntegrity,
} from '../utils/ledger'

describe('core financial ledger engine v5', () => {
  const sampleLedger: Transaction[] = [
    {
      id: 'tx-open',
      kind: 'opening_balance',
      type: 'income',
      amount: 1000000,
      description: 'Saldo Awal Dompet',
      category: 'Saldo Awal',
      date: '2026-11-30',
      dayOfWeek: 1,
    },
    {
      id: 'tx-inc-1',
      kind: 'income',
      type: 'income',
      amount: 1356000,
      description: 'Uang Saku Desember',
      category: 'Uang Saku',
      date: '2026-12-01',
      dayOfWeek: 2,
    },
    {
      id: 'tx-exp-1',
      kind: 'expense',
      type: 'expense',
      amount: 356000,
      description: 'Belanja Bulanan',
      category: 'Belanja',
      date: '2026-12-05',
      dayOfWeek: 6,
    },
    {
      id: 'tx-adj-up',
      kind: 'adjustment',
      type: 'income',
      amount: 144000,
      description: 'Koreksi Kas Naik',
      category: 'Penyesuaian Saldo',
      date: '2026-12-06',
      dayOfWeek: 0,
    },
    {
      id: 'tx-adj-down',
      kind: 'adjustment',
      type: 'expense',
      amount: 50000,
      description: 'Transfer Antar Rekening',
      category: 'Penyesuaian Saldo',
      date: '2026-12-07',
      dayOfWeek: 1,
    },
  ]

  it('verifies ledger integrity across all 4 TransactionKinds', () => {
    const report = verifyLedgerIntegrity(sampleLedger)
    // 1.000.000 + 1.356.000 - 356.000 + 144.000 - 50.000 = 2.094.000
    expect(report.isBalanced).toBe(true)
    expect(report.realBalance).toBe(2094000)
    expect(report.expectedBalance).toBe(2094000)
    expect(report.openingBalanceTotal).toBe(1000000)
    expect(report.allTimeIncome).toBe(1356000)
    expect(report.allTimeExpense).toBe(356000)
    expect(report.allTimeAdjustmentNet).toBe(94000)
    expect(report.invalidAmountCount).toBe(0)
  })

  it('flags non-integer or negative amounts in verifyLedgerIntegrity', () => {
    const broken: Transaction[] = [
      ...sampleLedger,
      {
        id: 'tx-bad',
        kind: 'expense',
        type: 'expense',
        amount: -100,
        description: 'Corrupt',
        category: 'Lain-lain',
        date: '2026-12-08',
        dayOfWeek: 2,
      },
    ]

    const report = verifyLedgerIntegrity(broken)
    expect(report.isBalanced).toBe(false)
    expect(report.invalidAmountCount).toBe(1)
  })

  it('keeps opening_balance out of Uang Masuk and savingsRate in both month and all-time scopes', () => {
    const decSummary = summarizePeriod(sampleLedger, 'month', '2026-12')
    expect(decSummary.totalIncome).toBe(1356000)
    expect(decSummary.totalExpense).toBe(356000)
    expect(decSummary.netCashFlow).toBe(1000000)
    expect(decSummary.savingsRate).toBe(Math.round((1000000 / 1356000) * 100))

    const allSummary = summarizePeriod(sampleLedger, 'all', '2026-12')
    expect(allSummary.totalIncome).toBe(1356000)
    expect(allSummary.openingBalanceTotal).toBe(1000000)
    expect(allSummary.adjustmentNet).toBe(94000)
    expect(allSummary.savingsRate).toBe(Math.round((1000000 / 1356000) * 100))
  })

  it('keeps adjustment entries out of Analytics category and day-of-week breakdowns', () => {
    const categories = getCategoryBreakdown(sampleLedger)
    expect(categories).toHaveLength(1)
    expect(categories[0].category).toBe('Belanja')
    expect(categories[0].total).toBe(356000)

    const days = getDayOfWeekBreakdown(sampleLedger)
    const totalAcrossDays = days.reduce((s, d) => s + d.total, 0)
    expect(totalAcrossDays).toBe(356000)
    expect(days[6].total).toBe(356000) // Sabtu (2026-12-05)
    expect(days[1].total).toBe(0) // Adjustment on Monday excluded
  })

  describe('symmetrical createReconciliationEntries', () => {
    it('creates non-operational adjustment when balance increases and treatAsOperational is false', () => {
      const entries = createReconciliationEntries({
        currentBalance: 1000000,
        targetBalance: 1144000,
        date: '2026-12-08',
        treatAsOperational: false,
        now: 1700000000000,
      })

      expect(entries).toHaveLength(1)
      expect(entries[0].kind).toBe('adjustment')
      expect(entries[0].type).toBe('income')
      expect(entries[0].amount).toBe(144000)

      const nextLedger = [...sampleLedger, ...entries]
      expect(calculateRealBalance(nextLedger)).toBe(2094000 + 144000)
      expect(summarizePeriod(nextLedger, 'month', '2026-12').totalIncome).toBe(1356000)
    })

    it('creates operational income when balance increases and treatAsOperational is true', () => {
      const entries = createReconciliationEntries({
        currentBalance: 1000000,
        targetBalance: 1200000,
        date: '2026-12-08',
        treatAsOperational: true,
        customNote: 'Bonus Proyek',
        now: 1700000000000,
      })

      expect(entries).toHaveLength(1)
      expect(entries[0].kind).toBe('income')
      expect(entries[0].type).toBe('income')
      expect(entries[0].amount).toBe(200000)

      const nextLedger = [...sampleLedger, ...entries]
      expect(summarizePeriod(nextLedger, 'month', '2026-12').totalIncome).toBe(1356000 + 200000)
    })

    it('splits admin fee as operational expense while keeping transfer remainder as adjustment', () => {
      const entries = createReconciliationEntries({
        currentBalance: 1000000,
        targetBalance: 493500,
        date: '2026-12-08',
        treatAsOperational: false,
        hasAdminFee: true,
        adminFeeAmount: 6500,
        now: 1700000000000,
      })

      expect(entries).toHaveLength(2)
      expect(entries[0].kind).toBe('expense')
      expect(entries[0].category).toBe('Biaya Admin')
      expect(entries[0].amount).toBe(6500)

      expect(entries[1].kind).toBe('adjustment')
      expect(entries[1].amount).toBe(500000)

      const nextLedger = [...sampleLedger, ...entries]
      expect(calculateRealBalance(nextLedger)).toBe(2094000 - 506500)
      expect(summarizePeriod(nextLedger, 'month', '2026-12').totalExpense).toBe(356000 + 6500)
    })
  })

  describe('applyTransactionEdit counter-adjustment invariance', () => {
    const baseInc = sampleLedger[1] // 1.356.000
    const baseExp = sampleLedger[2] // 356.000
    const initialBalance = calculateRealBalance(sampleLedger)

    it('handles income increase & decrease with affectBalance=false while preserving Sisa Saldo Kas', () => {
      // Naik: 1.356.000 -> 1.500.000
      const up = applyTransactionEdit(
        {
          type: 'income',
          amount: 1500000,
          description: baseInc.description,
          category: baseInc.category,
          date: baseInc.date,
          dayOfWeek: baseInc.dayOfWeek,
        },
        baseInc,
        { affectBalance: false, now: 123 }
      )

      expect(up.counterAdjustment).not.toBeNull()
      expect(up.counterAdjustment?.kind).toBe('adjustment')
      expect(up.counterAdjustment?.type).toBe('expense')
      expect(up.counterAdjustment?.amount).toBe(144000)

      const ledgerUp = [
        ...sampleLedger.map((tx) => (tx.id === up.primary.id ? up.primary : tx)),
        up.counterAdjustment!,
      ]
      expect(calculateRealBalance(ledgerUp)).toBe(initialBalance)
      expect(summarizePeriod(ledgerUp, 'month', '2026-12').totalIncome).toBe(1500000)
      expect(verifyLedgerIntegrity(ledgerUp).isBalanced).toBe(true)

      // Turun: 1.500.000 -> 1.200.000
      const down = applyTransactionEdit(
        {
          type: 'income',
          amount: 1200000,
          description: up.primary.description,
          category: up.primary.category,
          date: up.primary.date,
          dayOfWeek: up.primary.dayOfWeek,
        },
        up.primary,
        { affectBalance: false, now: 456 }
      )

      expect(down.counterAdjustment?.kind).toBe('adjustment')
      expect(down.counterAdjustment?.type).toBe('income')
      expect(down.counterAdjustment?.amount).toBe(300000)

      const ledgerDown = [
        ...ledgerUp.map((tx) => (tx.id === down.primary.id ? down.primary : tx)),
        down.counterAdjustment!,
      ]
      expect(calculateRealBalance(ledgerDown)).toBe(initialBalance)
      expect(summarizePeriod(ledgerDown, 'month', '2026-12').totalIncome).toBe(1200000)
      expect(verifyLedgerIntegrity(ledgerDown).isBalanced).toBe(true)
    })

    it('handles expense increase & decrease with affectBalance=false while preserving Sisa Saldo Kas', () => {
      // Naik: 356.000 -> 400.000
      const expUp = applyTransactionEdit(
        {
          type: 'expense',
          amount: 400000,
          description: baseExp.description,
          category: baseExp.category,
          date: baseExp.date,
          dayOfWeek: baseExp.dayOfWeek,
        },
        baseExp,
        { affectBalance: false, now: 789 }
      )

      expect(expUp.counterAdjustment?.kind).toBe('adjustment')
      expect(expUp.counterAdjustment?.type).toBe('income')
      expect(expUp.counterAdjustment?.amount).toBe(44000)

      const ledgerExpUp = [
        ...sampleLedger.map((tx) => (tx.id === expUp.primary.id ? expUp.primary : tx)),
        expUp.counterAdjustment!,
      ]
      expect(calculateRealBalance(ledgerExpUp)).toBe(initialBalance)
      expect(summarizePeriod(ledgerExpUp, 'month', '2026-12').totalExpense).toBe(400000)
      expect(verifyLedgerIntegrity(ledgerExpUp).isBalanced).toBe(true)

      // Turun: 400.000 -> 300.000
      const expDown = applyTransactionEdit(
        {
          type: 'expense',
          amount: 300000,
          description: expUp.primary.description,
          category: expUp.primary.category,
          date: expUp.primary.date,
          dayOfWeek: expUp.primary.dayOfWeek,
        },
        expUp.primary,
        { affectBalance: false, now: 999 }
      )

      expect(expDown.counterAdjustment?.type).toBe('expense')
      expect(expDown.counterAdjustment?.amount).toBe(100000)

      const ledgerExpDown = [
        ...ledgerExpUp.map((tx) => (tx.id === expDown.primary.id ? expDown.primary : tx)),
        expDown.counterAdjustment!,
      ]
      expect(calculateRealBalance(ledgerExpDown)).toBe(initialBalance)
      expect(summarizePeriod(ledgerExpDown, 'month', '2026-12').totalExpense).toBe(300000)
      expect(verifyLedgerIntegrity(ledgerExpDown).isBalanced).toBe(true)
    })

    it('updates both balance and operational total cleanly when affectBalance=true', () => {
      const res = applyTransactionEdit(
        {
          type: 'income',
          amount: 1456000,
          description: baseInc.description,
          category: baseInc.category,
          date: baseInc.date,
          dayOfWeek: baseInc.dayOfWeek,
        },
        baseInc,
        { affectBalance: true }
      )

      expect(res.counterAdjustment).toBeNull()
      const nextLedger = sampleLedger.map((tx) => (tx.id === res.primary.id ? res.primary : tx))
      expect(calculateRealBalance(nextLedger)).toBe(initialBalance + 100000)
      expect(summarizePeriod(nextLedger, 'month', '2026-12').totalIncome).toBe(1456000)
    })
  })

  it('summarizes day, week, Rupiah normalization, and kind inference accurately', () => {
    const daySummary = summarizeDay(sampleLedger.filter((tx) => tx.date === '2026-12-06'))
    // 2026-12-06 only holds adjustment (+144.000), so operational dayIncome = 0
    expect(daySummary.dayIncome).toBe(0)
    expect(daySummary.dayExpense).toBe(0)
    expect(daySummary.transactionCount).toBe(1)

    const weekSummary = summarizeWeek([
      { dayIncome: 1356000, dayExpense: 70000, transactions: [sampleLedger[1]] },
      { dayIncome: 0, dayExpense: 140000, transactions: [sampleLedger[2]] },
    ])
    expect(weekSummary.totalIncome).toBe(1356000)
    expect(weekSummary.totalExpense).toBe(210000)
    expect(weekSummary.netCashFlow).toBe(1146000)
    expect(weekSummary.avgDailyExpense).toBe(30000)
    expect(weekSummary.maxDailyExpense).toBe(140000)
    expect(weekSummary.transactionCount).toBe(2)

    expect(normalizeRupiahAmount(25000.6)).toBe(25001)
    expect(normalizeRupiahAmount(-500)).toBe(0)
    expect(normalizeRupiahAmount(Number.NaN)).toBe(0)

    expect(inferKindFromCategory('income', 'Saldo Awal')).toBe('opening_balance')
    expect(inferKindFromCategory('income', 'Penyesuaian Saldo')).toBe('adjustment')
    expect(inferKindFromCategory('expense', 'Penyesuaian Saldo')).toBe('adjustment')
    expect(inferKindFromCategory('income', 'Uang Saku')).toBe('income')
    expect(inferKindFromCategory('expense', 'Makanan & Minuman')).toBe('expense')
  })

  describe('getMonthlyAllowancePeriodSummary (hitung mulai tanggal Uang Saku pertama masuk)', () => {
    it('excludes expenses before first Uang Saku date while counting expenses on or after it', () => {
      const decTxs: Transaction[] = [
        {
          id: 'tx-dec-exp-before-1',
          kind: 'expense',
          type: 'expense',
          amount: 450000,
          description: 'Belanja awal bulan (sebelum uang saku)',
          category: 'Belanja',
          date: '2026-12-03',
          dayOfWeek: 4,
        },
        {
          id: 'tx-dec-exp-before-2',
          kind: 'expense',
          type: 'expense',
          amount: 100000,
          description: 'Makan sebelum uang saku',
          category: 'Makanan & Minuman',
          date: '2026-12-09',
          dayOfWeek: 3,
        },
        {
          id: 'tx-dec-saku-1',
          kind: 'income',
          type: 'income',
          amount: 600000,
          description: 'Uang Saku Tahap 1',
          category: 'Uang Saku',
          date: '2026-12-10',
          dayOfWeek: 4,
        },
        {
          id: 'tx-dec-exp-same-day',
          kind: 'expense',
          type: 'expense',
          amount: 150000,
          description: 'Makan hari masuk uang saku',
          category: 'Makanan & Minuman',
          date: '2026-12-10',
          dayOfWeek: 4,
        },
        {
          id: 'tx-dec-saku-2',
          kind: 'income',
          type: 'income',
          amount: 400000,
          description: 'Uang Saku Tahap 2',
          category: 'Uang Saku',
          date: '2026-12-14',
          dayOfWeek: 1,
        },
        {
          id: 'tx-dec-exp-after',
          kind: 'expense',
          type: 'expense',
          amount: 200000,
          description: 'Belanja sesudah uang saku',
          category: 'Belanja',
          date: '2026-12-16',
          dayOfWeek: 3,
        },
        {
          id: 'tx-dec-adj-after',
          kind: 'adjustment',
          type: 'expense',
          amount: 50000,
          description: 'Transfer ke e-wallet',
          category: 'Penyesuaian Saldo',
          date: '2026-12-16',
          dayOfWeek: 3,
        },
        {
          id: 'tx-jan-exp',
          kind: 'expense',
          type: 'expense',
          amount: 99000,
          description: 'Pengeluaran bulan depan',
          category: 'Makanan & Minuman',
          date: '2027-01-02',
          dayOfWeek: 6,
        },
      ]

      const summary = getMonthlyAllowancePeriodSummary(decTxs, '2026-12')
      expect(summary.received).toBe(1000000)
      expect(summary.firstReceivedDate).toBe('2026-12-10')
      expect(summary.spentSinceReceived).toBe(150000 + 200000) // 350.000
    })

    it('returns zeroed summary when no Uang Saku exists in the target month', () => {
      const summary = getMonthlyAllowancePeriodSummary(sampleLedger, '2026-11')
      expect(summary).toEqual({
        received: 0,
        firstReceivedDate: null,
        spentSinceReceived: 0,
      })
    })
  })
})
