import test from 'node:test'
import assert from 'node:assert/strict'
import { splitEqually } from './split.js'

const totalPaise = (shares) =>
  shares.reduce((sum, s) => sum + Math.round(s.share * 100), 0)

test('100 rupees three ways is 33.34, 33.33, 33.33', () => {
  const shares = splitEqually(10000, ['a', 'b', 'c'])
  assert.deepEqual(shares.map((s) => s.share), [33.34, 33.33, 33.33])
  assert.equal(totalPaise(shares), 10000)
})

test('even split has no remainder', () => {
  assert.deepEqual(
    splitEqually(9000, ['a', 'b', 'c']).map((s) => s.share),
    [30, 30, 30]
  )
})

test('one person gets everything', () => {
  assert.deepEqual(splitEqually(12345, ['a']), [{ user: 'a', share: 123.45 }])
})

test('shares always add up to the total, for many totals and sizes', () => {
  for (let total = 1; total <= 500; total += 7) {
    for (let people = 1; people <= 9; people += 1) {
      const ids = Array.from({ length: people }, (_, i) => `u${i}`)
      assert.equal(totalPaise(splitEqually(total, ids)), total)
    }
  }
})

test('one paisa across three people goes to the first person only', () => {
  assert.deepEqual(
    splitEqually(1, ['a', 'b', 'c']).map((s) => s.share),
    [0.01, 0, 0]
  )
})
