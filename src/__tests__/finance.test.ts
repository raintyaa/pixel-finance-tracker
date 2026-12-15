import { describe, expect, it } from 'vitest'
import type { BudgetConfig, Transaction } from '../types/finance'
import {
  buildTransactionPayload,
  calculateRealBalance,
  getAllowanceUsage,
  getBudgetHealth,
  getMonthlyAllowanceIncome,
  isActiveExpense,
  isBudgetExpense,
} from '../utils/analytics'

describe('finance logic & accounting rules', () => {
  // Mock data transaksi autentik November
  const sampleTransactions: Transaction[] = [
    {
      id: 'tx-initial-balance',
      type: 'income',
      amount: 1308855,
      description: 'Saldo Awal Akumulasi Kas',
      category: 'Saldo Awal',
      date: '2026-10-31',
      dayOfWeek: 6,
    },
    {
      id: 'tx-income-nov',
      type: 'income',
      amount: 1500000,
      description: 'Pemasukan Kas November',
      category: 'Uang Saku',
      date: '2026-11-01',
      dayOfWeek: 0,
    },
    {
      id: 'tx-nov-geprek',
      type: 'expense',
      amount: 10000,
      description: 'Beli Ayam Geprek',
      category: 'Makanan & Minuman',
      date: '2026-11-01',
      dayOfWeek: 0,
    },
    {
      id: 'tx-nov-beras',
      type: 'expense',
      amount: 57500,
      description: 'Beli Beras',
      category: 'Makanan & Minuman',
      date: '2026-11-01',
      dayOfWeek: 0,
    },
    {
      id: 'tx-nov-listrik',
      type: 'expense',
      amount: 36500,
      description: 'Beli Token Listrik',
      category: 'Tagihan & Utilitas',
      date: '2026-11-02',
      dayOfWeek: 1,
    },
    {
      id: 'tx-nov-bensin',
      type: 'expense',
      amount: 20000,
      description: 'bensin',
      category: 'Transportasi',
      date: '2026-11-02',
      dayOfWeek: 1,
    },
    {
      id: 'tx-nov-kopi',
      type: 'expense',
      amount: 17000,
      description: 'Beli Kopi',
      category: 'Makanan & Minuman',
      date: '2026-11-03',
      dayOfWeek: 2,
    },
  ]

  const calculateBalance = (txs: Transaction[]) => {
    const allTimeIncome = txs
      .filter((tx) => tx.type === 'income')
      .reduce((acc, tx) => acc + tx.amount, 0)

    const allTimeExpense = txs
      .filter((tx) => tx.type === 'expense')
      .reduce((acc, tx) => acc + tx.amount, 0)

    return {
      allTimeIncome,
      allTimeExpense,
      realBalance: allTimeIncome - allTimeExpense,
    }
  }

  const calculateMonthlyExpense = (txs: Transaction[], monthPrefix: string) => {
    return txs
      .filter((tx) => tx.date.startsWith(monthPrefix) && isActiveExpense(tx))
      .reduce((acc, tx) => acc + tx.amount, 0)
  }

  const calculateBudgetExpense = (
    txs: Transaction[],
    monthPrefix: string,
    budget: BudgetConfig
  ) => {
    const excludeLegacy = budget.excludeAdjustmentsFromBudget ?? true
    return txs
      .filter((tx) => tx.date.startsWith(monthPrefix) && isBudgetExpense(tx, excludeLegacy))
      .reduce((acc, tx) => acc + tx.amount, 0)
  }

  it('calculates real running balance correctly (Pemasukan - Pengeluaran)', () => {
    const { allTimeIncome, allTimeExpense, realBalance } = calculateBalance(sampleTransactions)

    expect(allTimeIncome).toBe(1308855 + 1500000) // 2.808.855
    expect(allTimeExpense).toBe(10000 + 57500 + 36500 + 20000 + 17000) // 141.000
    expect(realBalance).toBe(2667855)
  })

  it('calculates active monthly expense correctly for November 2026', () => {
    const novExpense = calculateMonthlyExpense(sampleTransactions, '2026-11')
    expect(novExpense).toBe(141000)
  })

  describe('Reset Pengeluaran dengan Kunci Saldo (isClosedToBalance: true)', () => {
    it('sets monthly expense to Rp 0 while maintaining exact real cash balance', () => {
      // Simulasikan pengguna melakukan "Reset Pengeluaran (Saldo Tetap)"
      const closedTransactions = sampleTransactions.map((tx) =>
        tx.type === 'expense' && tx.date.startsWith('2026-11')
          ? { ...tx, isClosedToBalance: true }
          : tx
      )

      // 1. Saldo kas riil tetap utuh karena uang fisik memang sudah keluar
      const { realBalance } = calculateBalance(closedTransactions)
      expect(realBalance).toBe(2667855)

      // 2. Beban pengeluaran bulanan aktif menjadi Rp 0
      const monthlyExpense = calculateMonthlyExpense(closedTransactions, '2026-11')
      expect(monthlyExpense).toBe(0)

      // 3. Beban budget juga menjadi Rp 0
      const budgetExpense = calculateBudgetExpense(closedTransactions, '2026-11', {
        monthlyLimit: 1500000,
        excludeAdjustmentsFromBudget: true,
      })
      expect(budgetExpense).toBe(0)
    })
  })

  describe('Penyesuaian Saldo Riil & Biaya Admin', () => {
    it('treats admin fee as monthly expense while exempting transfer from budget', () => {
      // Skenario: Saldo 2.667.855 ditransfer ke DANA sebesar 800.500 dengan biaya admin 6.500
      // Saldo baru menjadi 1.860.855 (berkurang 807.000)
      const adminFeeTx: Transaction = {
        id: 'tx-admin-fee',
        type: 'expense',
        amount: 6500,
        description: 'Biaya Admin Transfer DANA',
        category: 'Biaya Admin',
        date: '2026-11-21',
        dayOfWeek: 6,
        isAdjustmentExpense: true, // Pasti dihitung beban
      }

      const transferTx: Transaction = {
        id: 'tx-transfer',
        type: 'expense',
        amount: 800500,
        description: 'Transfer ke DANA',
        category: 'Penyesuaian Saldo',
        date: '2026-11-21',
        dayOfWeek: 6,
        isAdjustmentExpense: false, // Tidak dihitung beban bulanan
      }

      const updatedTxs = [adminFeeTx, transferTx, ...sampleTransactions]

      // Saldo kas riil berkurang total 807.000
      const { realBalance } = calculateBalance(updatedTxs)
      expect(realBalance).toBe(2667855 - 807000) // 1.860.855

      // Pengeluaran bulanan hanya bertambah 6.500 (dari 141.000 menjadi 147.500)
      const monthlyExpense = calculateMonthlyExpense(updatedTxs, '2026-11')
      expect(monthlyExpense).toBe(141000 + 6500) // 147.500

      // Budget bulanan juga hanya bertambah 6.500 (transfer non-beban tetap dikecualikan)
      const budgetExpense = calculateBudgetExpense(updatedTxs, '2026-11', {
        monthlyLimit: 1500000,
        excludeAdjustmentsFromBudget: true,
      })
      expect(budgetExpense).toBe(141000 + 6500)
    })

    it('includes balance adjustment in BOTH monthly expense and budget when explicitly checked (isAdjustmentExpense: true)', () => {
      const explicitExpenseAdjustTx: Transaction = {
        id: 'tx-explicit-adjust-expense',
        type: 'expense',
        amount: 111400,
        description: 'Penyesuaian Saldo (Pengeluaran tak tercatat)',
        category: 'Penyesuaian Saldo',
        date: '2026-11-26',
        dayOfWeek: 4,
        isAdjustmentExpense: true,
      }

      const updatedTxs = [explicitExpenseAdjustTx, ...sampleTransactions]
      const monthlyExpense = calculateMonthlyExpense(updatedTxs, '2026-11')
      const budgetExpense = calculateBudgetExpense(updatedTxs, '2026-11', {
        monthlyLimit: 1500000,
        excludeAdjustmentsFromBudget: true,
      })

      expect(monthlyExpense).toBe(141000 + 111400) // 252.400
      expect(budgetExpense).toBe(141000 + 111400) // 252.400 (wajib memotong budget)
    })

    it('excludes legacy Penyesuaian Saldo without isAdjustmentExpense flag from budget when excludeAdjustmentsFromBudget is true', () => {
      const legacyAdjustTx: Transaction = {
        id: 'tx-legacy-adjust',
        type: 'expense',
        amount: 200000,
        description: 'Koreksi Saldo Lama',
        category: 'Penyesuaian Saldo',
        date: '2026-11-10',
        dayOfWeek: 2,
      }

      const updatedTxs = [legacyAdjustTx, ...sampleTransactions]
      const budgetExpense = calculateBudgetExpense(updatedTxs, '2026-11', {
        monthlyLimit: 1500000,
        excludeAdjustmentsFromBudget: true,
      })

      expect(budgetExpense).toBe(141000)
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
      const res = getBudgetHealth(141000, 1500000) // ~91% HP left
      expect(res.status).toBe('healthy')
      expect(res.statusLabel).toBe('DOMPET SEHAT')
      expect(res.remainingHpPercentage).toBe(91)
      expect(res.usedPercentage).toBe(9)
      expect(res.hearts).toBe(3)
    })

    it('returns warning status (2 hearts) when remaining HP is between 21% and 50%', () => {
      const res = getBudgetHealth(900000, 1500000) // 40% HP left
      expect(res.status).toBe('warning')
      expect(res.statusLabel).toBe('MULAI MENIPIS')
      expect(res.remainingHpPercentage).toBe(40)
      expect(res.hearts).toBe(2)
    })

    it('returns critical status (1 heart) when remaining HP is 0% to 20% without exceeding limit', () => {
      const res = getBudgetHealth(1350000, 1500000) // 10% HP left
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

  describe('Transaction Edit Status Flag Preservation', () => {
    it('preserves isClosedToBalance when editing an archived expense', () => {
      const archivedTx: Transaction = {
        id: 'tx-archived-1',
        type: 'expense',
        amount: 50000,
        description: 'Makan siang',
        category: 'Makanan & Minuman',
        date: '2026-11-10',
        dayOfWeek: 2,
        isClosedToBalance: true,
      }

      const edited = buildTransactionPayload(
        {
          type: 'expense',
          amount: 55000,
          description: 'Makan siang + es teh',
          category: 'Makanan & Minuman',
          date: '2026-11-10',
          dayOfWeek: 2,
        },
        archivedTx
      )

      expect(edited.id).toBe('tx-archived-1')
      expect(edited.amount).toBe(55000)
      expect(edited.isClosedToBalance).toBe(true)
      expect(isActiveExpense(edited)).toBe(false)
    })

    it('preserves isAdjustmentExpense (both false and true) when editing a balance adjustment expense', () => {
      const transferAdjustTx: Transaction = {
        id: 'tx-transfer-1',
        type: 'expense',
        amount: 200000,
        description: 'Transfer ke DANA',
        category: 'Penyesuaian Saldo',
        date: '2026-11-12',
        dayOfWeek: 4,
        isAdjustmentExpense: false,
      }

      const editedTransfer = buildTransactionPayload(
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

      expect(editedTransfer.isAdjustmentExpense).toBe(false)
      expect(isActiveExpense(editedTransfer)).toBe(false)

      const budgetAdjustTx: Transaction = {
        id: 'tx-budget-adj-1',
        type: 'expense',
        amount: 45000,
        description: 'Lupa catat parkir',
        category: 'Penyesuaian Saldo',
        date: '2026-11-12',
        dayOfWeek: 4,
        isAdjustmentExpense: true,
      }

      const editedBudgetAdjust = buildTransactionPayload(
        {
          type: 'expense',
          amount: 48000,
          description: 'Lupa catat parkir & tol',
          category: 'Penyesuaian Saldo',
          date: '2026-11-12',
          dayOfWeek: 4,
        },
        budgetAdjustTx
      )

      expect(editedBudgetAdjust.isAdjustmentExpense).toBe(true)
      expect(isBudgetExpense(editedBudgetAdjust, true)).toBe(true)
    })

    it('clears expense-only status flags if an edited expense is converted to income', () => {
      const archivedTx: Transaction = {
        id: 'tx-convert-1',
        type: 'expense',
        amount: 100000,
        description: 'Salah catat',
        category: 'Lain-lain',
        date: '2026-11-15',
        dayOfWeek: 0,
        isClosedToBalance: true,
        isAdjustmentExpense: false,
      }

      const converted = buildTransactionPayload(
        {
          type: 'income',
          amount: 100000,
          description: 'Refund dana',
          category: 'Pemasukan Lain / Hadiah',
          date: '2026-11-15',
          dayOfWeek: 0,
        },
        archivedTx
      )

      expect(converted.id).toBe('tx-convert-1')
      expect(converted.type).toBe('income')
      expect(converted.isClosedToBalance).toBeUndefined()
      expect(converted.isAdjustmentExpense).toBeUndefined()
    })
  })

  describe('Allowance-Adjusted Monthly Budget (Kategori Uang Saku)', () => {
    it('sums only income transactions with category Uang Saku in the active month', () => {
      const decTxs: Transaction[] = [
        {
          id: 'tx-dec-saku-1',
          type: 'income',
          amount: 600000,
          description: 'Transfer uang saku tahap 1',
          category: 'Uang Saku',
          date: '2026-12-01',
          dayOfWeek: 2,
        },
        {
          id: 'tx-dec-saku-2',
          type: 'income',
          amount: 400000,
          description: 'Transfer uang saku tahap 2',
          category: 'Uang Saku',
          date: '2026-12-03',
          dayOfWeek: 4,
        },
        {
          id: 'tx-dec-gift',
          type: 'income',
          amount: 250000,
          description: 'Hadiah',
          category: 'Pemasukan Lain / Hadiah',
          date: '2026-12-02',
          dayOfWeek: 3,
        },
        {
          id: 'tx-nov-saku',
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
      expect(usage.health).not.toBeNull()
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

    it('marks allowance as unreceived (hasAllowance: false, health: null) when Uang Saku is 0', () => {
      const usage = getAllowanceUsage(316270, 0)
      expect(usage.hasAllowance).toBe(false)
      expect(usage.received).toBe(0)
      expect(usage.health).toBeNull()
    })

    it('uses full received Uang Saku even when it exceeds monthly budget limit', () => {
      const usage = getAllowanceUsage(316270, 2000000)
      expect(usage.hasAllowance).toBe(true)
      expect(usage.health?.activeBudget).toBe(2000000)
      expect(usage.health?.remainingBudget).toBe(1683730)
      expect(usage.health?.remainingHpPercentage).toBe(84)
      expect(usage.health?.status).toBe('healthy')
    })
  })

  describe('Income Edit Balance Mode (Hitung ke Saldo vs Hanya Nominal Uang Masuk)', () => {
    it('updates BOTH Uang Masuk and Sisa Saldo Kas when affectBalance is true (default)', () => {
      const initial = sampleTransactions.find((tx) => tx.id === 'tx-income-nov')!
      const beforeBalance = calculateRealBalance(sampleTransactions)

      const edited = buildTransactionPayload(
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

      const updatedList = sampleTransactions.map((tx) => (tx.id === edited.id ? edited : tx))
      const afterBalance = calculateRealBalance(updatedList)
      const novIncome = updatedList
        .filter((tx) => tx.type === 'income' && tx.date.startsWith('2026-11'))
        .reduce((sum, tx) => sum + tx.amount, 0)

      expect(edited.balanceAmount).toBeUndefined()
      expect(novIncome).toBe(1800000)
      expect(afterBalance).toBe(beforeBalance + 300000)
    })

    it('updates Uang Masuk and Uang Saku without changing Sisa Saldo Kas when affectBalance is false', () => {
      const initial = sampleTransactions.find((tx) => tx.id === 'tx-income-nov')!
      const beforeBalance = calculateRealBalance(sampleTransactions)

      const edited = buildTransactionPayload(
        {
          type: 'income',
          amount: 1800000,
          description: 'Uang Saku direvisi',
          category: 'Uang Saku',
          date: initial.date,
          dayOfWeek: initial.dayOfWeek,
        },
        initial,
        { affectBalance: false }
      )

      const updatedList = sampleTransactions.map((tx) => (tx.id === edited.id ? edited : tx))
      const afterBalance = calculateRealBalance(updatedList)
      const novIncome = updatedList
        .filter((tx) => tx.type === 'income' && tx.date.startsWith('2026-11'))
        .reduce((sum, tx) => sum + tx.amount, 0)

      expect(edited.amount).toBe(1800000)
      expect(edited.balanceAmount).toBe(1500000)
      expect(novIncome).toBe(1800000)
      expect(getMonthlyAllowanceIncome(updatedList, '2026-11')).toBe(1800000)
      expect(afterBalance).toBe(beforeBalance)
    })

    it('handles consecutive edits on the same income cleanly (non-balance edit then balance-affecting edit)', () => {
      const initial = sampleTransactions.find((tx) => tx.id === 'tx-income-nov')!
      const beforeBalance = calculateRealBalance(sampleTransactions)

      // Edit 1: 1.500.000 -> 1.800.000 tanpa mengubah saldo
      const edit1 = buildTransactionPayload(
        {
          type: 'income',
          amount: 1800000,
          description: initial.description,
          category: initial.category,
          date: initial.date,
          dayOfWeek: initial.dayOfWeek,
        },
        initial,
        { affectBalance: false }
      )

      // Edit 2: 1.800.000 -> 2.000.000 tetap tanpa mengubah saldo
      const edit2 = buildTransactionPayload(
        {
          type: 'income',
          amount: 2000000,
          description: edit1.description,
          category: edit1.category,
          date: edit1.date,
          dayOfWeek: edit1.dayOfWeek,
        },
        edit1,
        { affectBalance: false }
      )

      const listAfterEdit2 = sampleTransactions.map((tx) => (tx.id === edit2.id ? edit2 : tx))
      expect(calculateRealBalance(listAfterEdit2)).toBe(beforeBalance)
      expect(edit2.amount).toBe(2000000)
      expect(edit2.balanceAmount).toBe(1500000)

      // Edit 3: 2.000.000 -> 2.250.000 (+250.000) kali ini ikut dihitung ke Sisa Saldo Kas
      const edit3 = buildTransactionPayload(
        {
          type: 'income',
          amount: 2250000,
          description: edit2.description,
          category: edit2.category,
          date: edit2.date,
          dayOfWeek: edit2.dayOfWeek,
        },
        edit2,
        { affectBalance: true }
      )

      const listAfterEdit3 = sampleTransactions.map((tx) => (tx.id === edit3.id ? edit3 : tx))
      expect(edit3.amount).toBe(2250000)
      expect(edit3.balanceAmount).toBe(1750000)
      expect(calculateRealBalance(listAfterEdit3)).toBe(beforeBalance + 250000)
    })
  })
})
