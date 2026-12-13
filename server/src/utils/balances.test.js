import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyPayments,
  computeNetBalances,
  suggestSettlements,
  toPaise,
} from './balances.js'

// Mirrors the equal-split rule in expense.controller.js: shares are in
// paise, and the remainder paise go to the first members.
const makeExpense = (paidBy, amountRupees, memberIds) => {
  const total = toPaise(amountRupees)
  const base = Math.floor(total / memberIds.length)
  const remainder = total % memberIds.length

  return {
    paidBy,
    amount: total / 100,
    splitAmong: memberIds.map((user, index) => ({
      user,
      share: (base + (index < remainder ? 1 : 0)) / 100,
    })),
  }
}

const sum = (values) => [...values].reduce((a, b) => a + b, 0)

// Apply settlements to nets and confirm everyone ends at zero.
const applySettlements = (nets, settlements) => {
  const after = new Map(nets)
  for (const { from, to, amountPaise } of settlements) {
    after.set(from, after.get(from) + amountPaise)
    after.set(to, after.get(to) - amountPaise)
  }
  return after
}

test('toPaise avoids floating point drift', () => {
  assert.equal(toPaise(0.1 + 0.2), 30)
  assert.equal(toPaise(33.33), 3333)
  assert.equal(toPaise(1234.56), 123456)
})

test('empty expense list gives no balances and no settlements', () => {
  const nets = computeNetBalances([])
  assert.equal(nets.size, 0)
  assert.deepEqual(suggestSettlements(nets), [])
})

test('equal three-way split of 100 rounds in paise and sums to zero', () => {
  // 10000 paise / 3 = 3334, 3333, 3333
  const nets = computeNetBalances([makeExpense('a', 100, ['a', 'b', 'c'])])

  assert.equal(nets.get('a'), 10000 - 3334)
  assert.equal(nets.get('b'), -3333)
  assert.equal(nets.get('c'), -3333)
  assert.equal(sum(nets.values()), 0)

  const settlements = suggestSettlements(nets)
  assert.equal(settlements.length, 2)
  assert.ok(settlements.every((s) => s.to === 'a'))
})

test('payer who is not in the split is owed the full amount', () => {
  const nets = computeNetBalances([makeExpense('a', 90, ['b', 'c'])])

  assert.equal(nets.get('a'), 9000)
  assert.equal(nets.get('b'), -4500)
  assert.equal(nets.get('c'), -4500)
  assert.equal(sum(nets.values()), 0)
})

test('expenses paid back and forth cancel out', () => {
  const nets = computeNetBalances([
    makeExpense('a', 100, ['a', 'b']),
    makeExpense('b', 100, ['a', 'b']),
  ])

  assert.equal(nets.get('a'), 0)
  assert.equal(nets.get('b'), 0)
  assert.deepEqual(suggestSettlements(nets), [])
})

test('users who are no longer members still balance to zero', () => {
  // 'gone' appears only in expenses, not in any household member list
  const nets = computeNetBalances([
    makeExpense('gone', 60, ['gone', 'a', 'b']),
    makeExpense('a', 30, ['a', 'b']),
  ])

  assert.equal(sum(nets.values()), 0)
  assert.ok(nets.has('gone'))
})

test('ObjectId-like values are treated as strings', () => {
  const id = { toString: () => 'abc123' }
  const nets = computeNetBalances([
    { paidBy: id, amount: 10, splitAmong: [{ user: id, share: 10 }] },
  ])
  assert.equal(nets.get('abc123'), 0)
})

test('settlement suggestions are deterministic and positive', () => {
  const nets = new Map([
    ['a', 500],
    ['b', -300],
    ['c', -200],
  ])
  const first = suggestSettlements(nets)
  const second = suggestSettlements(nets)

  assert.deepEqual(first, second)
  assert.deepEqual(first, [
    { from: 'b', to: 'a', amountPaise: 300 },
    { from: 'c', to: 'a', amountPaise: 200 },
  ])
  assert.ok(first.every((s) => Number.isInteger(s.amountPaise) && s.amountPaise > 0))
})

test('random households: nets sum to zero and settlements clear everyone', () => {
  // Small deterministic PRNG so failures are reproducible
  let seed = 12345
  const random = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }

  for (let round = 0; round < 300; round += 1) {
    const people = Array.from(
      { length: 2 + Math.floor(random() * 6) },
      (_, i) => `u${i}`
    )

    const expenses = Array.from(
      { length: 1 + Math.floor(random() * 15) },
      () => {
        const payer = people[Math.floor(random() * people.length)]
        const split = people.filter(() => random() < 0.6)
        const members = split.length > 0 ? split : [people[0]]
        const amount = Math.round(random() * 500000) / 100 + 0.01
        return makeExpense(payer, amount, members)
      }
    )

    const nets = computeNetBalances(expenses)
    assert.equal(sum(nets.values()), 0, `round ${round}: nets must sum to zero`)

    const settlements = suggestSettlements(nets)
    assert.ok(
      settlements.length <= Math.max(people.length - 1, 0),
      `round ${round}: too many settlements`
    )

    const after = applySettlements(nets, settlements)
    for (const [id, value] of after) {
      assert.equal(value, 0, `round ${round}: ${id} not settled`)
    }
  }
})

// ---- payments ----

test('a payment moves the payer toward zero and the receiver toward zero', () => {
  const nets = new Map([
    ['a', 6666],
    ['b', -3333],
    ['c', -3333],
  ])

  const after = applyPayments(nets, [{ from: 'b', to: 'a', amountPaise: 3333 }])

  assert.equal(after.get('a'), 3333)
  assert.equal(after.get('b'), 0)
  assert.equal(after.get('c'), -3333)
  assert.equal(sum(after.values()), 0)
})

test('applyPayments does not change its input', () => {
  const nets = new Map([['a', 100], ['b', -100]])
  applyPayments(nets, [{ from: 'b', to: 'a', amountPaise: 100 }])
  assert.equal(nets.get('a'), 100)
  assert.equal(nets.get('b'), -100)
})

test('payments from or to people not yet in the map still balance', () => {
  const after = applyPayments(new Map(), [{ from: 'x', to: 'y', amountPaise: 500 }])
  assert.equal(after.get('x'), 500)
  assert.equal(after.get('y'), -500)
  assert.equal(sum(after.values()), 0)
})

test('ObjectId-like ids work in payments', () => {
  const id = (s) => ({ toString: () => s })
  const after = applyPayments(new Map([['a', 100], ['b', -100]]), [
    { from: id('b'), to: id('a'), amountPaise: 100 },
  ])
  assert.equal(after.get('a'), 0)
  assert.equal(after.get('b'), 0)
})

test('paying every suggested settlement leaves everyone at zero', () => {
  const nets = new Map([['a', 7000], ['b', -2500], ['c', -4500]])
  const payments = suggestSettlements(nets).map((s) => ({
    from: s.from, to: s.to, amountPaise: s.amountPaise,
  }))
  const after = applyPayments(nets, payments)
  assert.ok([...after.values()].every((v) => v === 0))
})
