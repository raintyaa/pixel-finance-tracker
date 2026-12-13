import { describe, expect, it } from 'vitest'
import type { Transaction } from '../types/finance'
import {
  getAllowanceUsage,
  getBudgetHealth,
  getMonthlyAllowanceIncome,
  isActiveExpense,
  isBudgetExpense,
} from '../utils/analytics'
import {
  applyTransactionEdit,
  calculateRealBalance,
  createReconciliationEntries,
  summarizePeriod,
} from '../utils/ledger'

describe('finance logic & v5 accounting rules', () => {
  // Mock data transaksi autentik November (skema bersih v5)
  const sampleTransactions: Transaction[] = [
    {
      id: 'tx-initial-balance',
      kind: 'opening_balance',
      type: 'income',
      amount: 1308855,
      description: 'Saldo Awal Akumulasi Kas',
      category: 'Saldo Awal',
      date: '2026-10-31',
      dayOfWeek: 6,
    },
    {
      id: 'tx-income-nov',
      kind: 'income',
      type: 'income',
      amount: 1500000,
      description: 'Pemasukan Kas November',
      category: 'Uang Saku',
      date: '2026-11-01',
      dayOfWeek: 0,
    },
    {
      id: 'tx-nov-geprek',
      kind: 'expense',
      type: 'expense',
      amount: 10000,
      description: 'Beli Ayam Geprek',
      category: 'Makanan & Minuman',
      date: '2026-11-01',
      dayOfWeek: 0,
    },
    {
      id: 'tx-nov-beras',
      kind: 'expense',
      type: 'expense',
      amount: 57500,
      description: 'Beli Beras',
      category: 'Makanan & Minuman',
      date: '2026-11-01',
      dayOfWeek: 0,
    },
    {
      id: 'tx-nov-listrik',
      kind: 'expense',
      type: 'expense',
      amount: 36500,
      description: 'Beli Token Listrik',
      category: 'Tagihan & Utilitas',
      date: '2026-11-02',
      dayOfWeek: 1,
    },
    {
      id: 'tx-nov-bensin',
      kind: 'expense',
      type: 'expense',
      amount: 20000,
      description: 'bensin',
      category: 'Transportasi',
      date: '2026-11-02',
      dayOfWeek: 1,
    },
    {
      id: 'tx-nov-kopi',
      kind: 'expense',
      type: 'expense',
      amount: 17000,
      description: 'Beli Kopi',
      category: 'Makanan & Minuman',
      date: '2026-11-03',
      dayOfWeek: 2,
    },
  ]

  const calculateMonthlyExpense = (txs: Transaction[], monthPrefix: string) =>
    summarizePeriod(txs, 'month', monthPrefix).totalExpense

  it('calculates real running balance correctly and separates opening_balance from operational Uang Masuk', () => {
    const realBalance = calculateRealBalance(sampleTransactions)
    const allSummary = summarizePeriod(sampleTransactions, 'all', '2026-11')

    expect(realBalance).toBe(2667855) // 1.308.855 + 1.500.000 - 141.000
    expect(allSummary.openingBalanceTotal).toBe(1308855)
    expect(allSummary.totalIncome).toBe(1500000)
    expect(allSummary.totalExpense).toBe(141000)
  })

  it('calculates active monthly expense correctly for November 2026', () => {
    expect(calculateMonthlyExpense(sampleTransactions, '2026-11')).toBe(141000)
  })

  describe('Rekonsiliasi & Penyesuaian Saldo Riil (Simetris)', () => {
    it('treats admin fee as operational expense while keeping transfer adjustment out of monthly expense and budget', () => {
      // Saldo 2.667.855 ditransfer 800.500 + biaya admin 6.500 => target 1.860.855
      const entries = createReconciliationEntries({
        currentBalance: calculateRealBalance(sampleTransactions),
        targetBalance: 1860855,
        date: '2026-11-21',
        treatAsOperational: false,
        hasAdminFee: true,
        adminFeeAmount: 6500,
        customNote: 'Transfer ke DANA',
        now: 1700000000000,
      })

      const updatedTxs = [...entries, ...sampleTransactions]

      expect(calculateRealBalance(updatedTxs)).toBe(2667855 - 807000) // 1.860.855
      expect(calculateMonthlyExpense(updatedTxs, '2026-11')).toBe(141000 + 6500)
      expect(
        updatedTxs
          .filter((tx) => tx.date.startsWith('2026-11') && isBudgetExpense(tx))
          .reduce((acc, tx) => acc + tx.amount, 0)
      ).toBe(141000 + 6500)
    })

    it('includes balance adjustment in BOTH monthly expense and budget when treatAsOperational is true', () => {
      const entries = createReconciliationEntries({
        currentBalance: calculateRealBalance(sampleTransactions),
        targetBalance: 2667855 - 111400,
        date: '2026-11-26',
        treatAsOperational: true,
        customNote: 'Pengeluaran tak tercatat',
        now: 1700000000000,
      })

      const updatedTxs = [...entries, ...sampleTransactions]
      expect(calculateMonthlyExpense(updatedTxs, '2026-11')).toBe(141000 + 111400)
      expect(
        updatedTxs
          .filter((tx) => tx.date.startsWith('2026-11') && isBudgetExpense(tx))
          .reduce((acc, tx) => acc + tx.amount, 0)
      ).toBe(141000 + 111400)
    })

    it('keeps upward balance adjustment out of Uang Masuk by default unless treatAsOperational is true', () => {
      const nonOperational = createReconciliationEntries({
        currentBalance: calculateRealBalance(sampleTransactions),
        targetBalance: 2667855 + 144000,
        date: '2026-11-26',
        treatAsOperational: false,
        now: 1700000000000,
      })

      const afterNonOp = [...nonOperational, ...sampleTransactions]
      expect(calculateRealBalance(afterNonOp)).toBe(2667855 + 144000)
      expect(summarizePeriod(afterNonOp, 'month', '2026-11').totalIncome).toBe(1500000)

      const operational = createReconciliationEntries({
        currentBalance: calculateRealBalance(sampleTransactions),
        targetBalance: 2667855 + 144000,
        date: '2026-11-26',
        treatAsOperational: true,
        now: 1700000000000,
      })

      const afterOp = [...operational, ...sampleTransactions]
      expect(summarizePeriod(afterOp, 'month', '2026-11').totalIncome).toBe(1500000 + 144000)
    })
  })

  describe('Budget HP Bar Status Thresholds (100% -> 0% draining)', () => {
    it('returns full 100% HP and 3 hearts when expense is 0', () => {
      const res = getBudgetHealth(0, 1500000)
      expect(res.status).toBe('healthy')
      expect(res.statusLabel).toBe('DOMPET SEHAT')
      expect(res.remainingHpPercentage).toBe(100)
      expect(res.hearts).toBe(3)
    })

    it('returns healthy status when remaining HP is above 50%', () => {
      const res = getBudgetHealth(141000, 1500000)
      expect(res.status).toBe('healthy')
      expect(res.statusLabel).toBe('DOMPET SEHAT')
      expect(res.remainingHpPercentage).toBe(91)
      expect(res.usedPercentage).toBe(9)
      expect(res.hearts).toBe(3)
    })

    it('returns warning status (2 hearts) when remaining HP is between 21% and 50%', () => {
      const res = getBudgetHealth(900000, 1500000)
      expect(res.status).toBe('warning')
      expect(res.statusLabel).toBe('MULAI MENIPIS')
      expect(res.remainingHpPercentage).toBe(40)
      expect(res.hearts).toBe(2)
    })

    it('returns critical status (1 heart) when remaining HP is 0% to 20% without exceeding limit', () => {
      const res = getBudgetHealth(1350000, 1500000)
      expect(res.status).toBe('critical')
      expect(res.statusLabel).toBe('HAMPIR HABIS')
      expect(res.remainingHpPercentage).toBe(10)
      expect(res.hearts).toBe(1)

      const exactLimit = getBudgetHealth(1500000, 1500000)
      expect(exactLimit.status).toBe('critical')
      expect(exactLimit.remainingHpPercentage).toBe(0)
      expect(exactLimit.hearts).toBe(1)
    })

    it('returns over status (0% HP, 0 hearts) when expense exceeds budget limit', () => {
      const res = getBudgetHealth(1800000, 1500000)
      expect(res.status).toBe('over')
      expect(res.statusLabel).toBe('OVER BUDGET!')
      expect(res.remainingHpPercentage).toBe(0)
      expect(res.remainingBudget).toBe(-300000)
      expect(res.hearts).toBe(0)
    })
  })

  describe('Transaction Edit Kind Preservation & Conversion', () => {
    it('preserves adjustment kind when editing a Penyesuaian Saldo transaction', () => {
      const transferAdjustTx: Transaction = {
        id: 'tx-transfer-1',
        kind: 'adjustment',
        type: 'expense',
        amount: 200000,
        description: 'Transfer ke DANA',
        category: 'Penyesuaian Saldo',
        date: '2026-11-12',
        dayOfWeek: 4,
      }

      const { primary } = applyTransactionEdit(
        {
          type: 'expense',
          amount: 210000,
          description: 'Transfer ke DANA (koreksi)',
          category: 'Penyesuaian Saldo',
          date: '2026-11-12',
          dayOfWeek: 4,
        },
        transferAdjustTx
      )

      expect(primary.kind).toBe('adjustment')
      expect(isActiveExpense(primary)).toBe(false)
    })

    it('updates kind cleanly when converting an adjustment entry into operational income', () => {
      const adjustTx: Transaction = {
        id: 'tx-convert-1',
        kind: 'adjustment',
        type: 'expense',
        amount: 100000,
        description: 'Salah catat',
        category: 'Penyesuaian Saldo',
        date: '2026-11-15',
        dayOfWeek: 0,
      }

      const { primary } = applyTransactionEdit(
        {
          type: 'income',
          amount: 100000,
          description: 'Refund dana',
          category: 'Pemasukan Lain / Hadiah',
          date: '2026-11-15',
          dayOfWeek: 0,
        },
        adjustTx
      )

      expect(primary.id).toBe('tx-convert-1')
      expect(primary.type).toBe('income')
      expect(primary.kind).toBe('income')
    })
  })

  describe('Allowance-Adjusted Monthly Budget (Kategori Uang Saku)', () => {
    it('sums only operational income transactions with category Uang Saku in the active month', () => {
      const decTxs: Transaction[] = [
        {
          id: 'tx-dec-saku-1',
          kind: 'income',
          type: 'income',
          amount: 600000,
          description: 'Transfer uang saku tahap 1',
          category: 'Uang Saku',
          date: '2026-12-01',
          dayOfWeek: 2,
        },
        {
          id: 'tx-dec-saku-2',
          kind: 'income',
          type: 'income',
          amount: 400000,
          description: 'Transfer uang saku tahap 2',
          category: 'Uang Saku',
          date: '2026-12-03',
          dayOfWeek: 4,
        },
        {
          id: 'tx-dec-gift',
          kind: 'income',
          type: 'income',
          amount: 250000,
          description: 'Hadiah',
          category: 'Pemasukan Lain / Hadiah',
          date: '2026-12-02',
          dayOfWeek: 3,
        },
        {
          id: 'tx-dec-adj',
          kind: 'adjustment',
          type: 'income',
          amount: 144000,
          description: 'Koreksi Saldo',
          category: 'Penyesuaian Saldo',
          date: '2026-12-04',
          dayOfWeek: 5,
        },
        {
          id: 'tx-nov-saku',
          kind: 'income',
          type: 'income',
          amount: 1500000,
          description: 'Uang saku bulan lalu',
          category: 'Uang Saku',
          date: '2026-11-01',
          dayOfWeek: 0,
        },
      ]

      expect(getMonthlyAllowanceIncome(decTxs, '2026-12')).toBe(1000000)
      expect(getMonthlyAllowanceIncome(decTxs, '2026-10')).toBe(0)
    })

    it('computes dedicated Uang Saku usage bar against received allowance (500.000 received, 316.270 spent)', () => {
      const usage = getAllowanceUsage(316270, 500000)
      expect(usage.hasAllowance).toBe(true)
      expect(usage.received).toBe(500000)
      expect(usage.health?.activeBudget).toBe(500000)
      expect(usage.health?.remainingBudget).toBe(183730)
      expect(usage.health?.remainingHpPercentage).toBe(37)
      expect(usage.health?.status).toBe('warning')
    })

    it('reports over-allowance status when expense exceeds received Uang Saku', () => {
      const usage = getAllowanceUsage(620000, 500000)
      expect(usage.hasAllowance).toBe(true)
      expect(usage.health?.status).toBe('over')
      expect(usage.health?.remainingHpPercentage).toBe(0)
      expect(usage.health?.remainingBudget).toBe(-120000)
    })

    it('marks allowance as unreceived when Uang Saku is 0', () => {
      const usage = getAllowanceUsage(316270, 0)
      expect(usage.hasAllowance).toBe(false)
      expect(usage.received).toBe(0)
      expect(usage.health).toBeNull()
    })
  })

  describe('Income Edit Balance Mode via Counter-Adjustment', () => {
    it('updates BOTH Uang Masuk and Sisa Saldo Kas when affectBalance is true (default)', () => {
      const initial = sampleTransactions.find((tx) => tx.id === 'tx-income-nov')!
      const beforeBalance = calculateRealBalance(sampleTransactions)

      const { primary, counterAdjustment } = applyTransactionEdit(
        {
          type: 'income',
          amount: 1800000,
          description: initial.description,
          category: initial.category,
          date: initial.date,
          dayOfWeek: initial.dayOfWeek,
        },
        initial,
        { affectBalance: true }
      )

      const updatedList = sampleTransactions.map((tx) => (tx.id === primary.id ? primary : tx))
      expect(counterAdjustment).toBeNull()
      expect(calculateRealBalance(updatedList)).toBe(beforeBalance + 300000)
      expect(summarizePeriod(updatedList, 'month', '2026-11').totalIncome).toBe(1800000)
    })

    it('updates Uang Masuk and Uang Saku without changing Sisa Saldo Kas when affectBalance is false', () => {
      const initial = sampleTransactions.find((tx) => tx.id === 'tx-income-nov')!
      const beforeBalance = calculateRealBalance(sampleTransactions)

      const { primary, counterAdjustment } = applyTransactionEdit(
        {
          type: 'income',
          amount: 1800000,
          description: 'Uang Saku direvisi',
          category: 'Uang Saku',
          date: initial.date,
          dayOfWeek: initial.dayOfWeek,
        },
        initial,
        { affectBalance: false, now: 1700000000000 }
      )

      expect(counterAdjustment).not.toBeNull()
      const updatedList = [
        counterAdjustment!,
        ...sampleTransactions.map((tx) => (tx.id === primary.id ? primary : tx)),
      ]

      expect(calculateRealBalance(updatedList)).toBe(beforeBalance)
      expect(summarizePeriod(updatedList, 'month', '2026-11').totalIncome).toBe(1800000)
      expect(getMonthlyAllowanceIncome(updatedList, '2026-11')).toBe(1800000)
    })
  })
})
