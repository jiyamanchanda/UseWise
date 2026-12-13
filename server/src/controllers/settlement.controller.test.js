import test from 'node:test'
import assert from 'node:assert/strict'
import Expense from '../models/expense.js'
import Household from '../models/household.js'
import Settlement from '../models/settlement.js'
import {
  cancelSettlement,
  confirmSettlement,
  createSettlement,
  getSettlements,
  rejectSettlement,
} from './settlement.controller.js'
import { chain, makeRes, oid } from '../testHelpers.js'

// The models are replaced with in-memory data, so these tests cover the
// controller's validation, authorization and balance rules without MongoDB.

const alice = oid()
const bob = oid()
const carol = oid()
const outsider = oid()
const householdId = oid()

const household = {
  _id: householdId,
  members: [
    { user: alice, role: 'admin' },
    { user: bob, role: 'member' },
    { user: carol, role: 'member' },
  ],
}

// Alice paid 100 split three ways, so Bob and Carol each owe 33.33
const expenses = [
  {
    amount: 100,
    paidBy: alice,
    splitAmong: [
      { user: alice, share: 33.34 },
      { user: bob, share: 33.33 },
      { user: carol, share: 33.33 },
    ],
  },
]

// A stored payment document with the bits the controller uses
const makeSettlement = (overrides = {}) => {
  const doc = {
    _id: oid(),
    household: householdId,
    from: bob,
    to: alice,
    amountPaise: 3333,
    status: 'pending',
    saved: 0,
    async save() {
      this.saved += 1
    },
    async populate() {
      return this
    },
    ...overrides,
  }
  return doc
}

const setup = ({ payments = [], found = null, created = null } = {}) => {
  Household.findById = () => chain(household)
  Expense.find = () => chain(expenses)

  // Settlement.find serves both "confirmed payments" (balances) and the list
  Settlement.find = (query) =>
    chain(query?.status === 'confirmed' ? payments : payments)
  Settlement.findById = async () => found
  Settlement.create = async (data) => {
    const doc = makeSettlement({ ...data, _id: oid() })
    created?.push(doc)
    return doc
  }
}

const post = async (fn, { body = {}, params = {}, query = {}, userId }) => {
  const res = makeRes()
  await fn({ body, params, query, userId: userId.toString() }, res)
  return res
}

const validBody = () => ({
  householdId: householdId.toString(),
  to: alice.toString(),
  amount: 20,
  method: 'UPI',
})

// ---------- create ----------

test('create: records a pending payment from the logged-in user', async () => {
  const created = []
  setup({ created })

  const res = await post(createSettlement, { body: validBody(), userId: bob })

  assert.equal(res.statusCode, 201)
  assert.equal(created.length, 1)
  assert.equal(created[0].from.toString(), bob.toString())
  assert.equal(created[0].to.toString(), alice.toString())
  assert.equal(created[0].amountPaise, 2000)
  assert.equal(created[0].status, 'pending')
})

test('create: decimal amounts are stored as whole paise', async () => {
  const created = []
  setup({ created })

  const body = { ...validBody(), amount: '33.33' }
  const res = await post(createSettlement, { body, userId: bob })

  assert.equal(res.statusCode, 201)
  assert.equal(created[0].amountPaise, 3333)
})

test('create: paying exactly what is owed is allowed', async () => {
  setup()
  const body = { ...validBody(), amount: 33.33 }
  const res = await post(createSettlement, { body, userId: bob })
  assert.equal(res.statusCode, 201)
})

test('create: paying more than owed is refused with the limit', async () => {
  const created = []
  setup({ created })

  const body = { ...validBody(), amount: 33.34 }
  const res = await post(createSettlement, { body, userId: bob })

  assert.equal(res.statusCode, 400)
  assert.match(res.body.message, /at most ₹33\.33/)
  assert.equal(created.length, 0)
})

test('create: a confirmed earlier payment lowers the limit', async () => {
  setup({ payments: [{ from: bob, to: alice, amountPaise: 3000 }] })

  const body = { ...validBody(), amount: 5 }
  const res = await post(createSettlement, { body, userId: bob })

  assert.equal(res.statusCode, 400)
  assert.match(res.body.message, /at most ₹3\.33/)
})

test('create: someone who is owed money cannot record a payment', async () => {
  setup()
  const body = { ...validBody(), to: bob.toString() }
  const res = await post(createSettlement, { body, userId: alice })

  assert.equal(res.statusCode, 400)
  assert.match(res.body.message, /do not owe/)
})

test('create: cannot pay yourself', async () => {
  setup()
  const body = { ...validBody(), to: bob.toString() }
  const res = await post(createSettlement, { body, userId: bob })
  assert.equal(res.statusCode, 400)
})

test('create: missing fields give 400', async () => {
  setup()
  for (const field of ['householdId', 'to', 'amount']) {
    const body = validBody()
    delete body[field]
    const res = await post(createSettlement, { body, userId: bob })
    assert.equal(res.statusCode, 400, `missing ${field}`)
  }
})

test('create: invalid IDs give 400', async () => {
  setup()
  let res = await post(createSettlement, {
    body: { ...validBody(), householdId: 'nope' },
    userId: bob,
  })
  assert.equal(res.statusCode, 400)

  res = await post(createSettlement, {
    body: { ...validBody(), to: 'nope' },
    userId: bob,
  })
  assert.equal(res.statusCode, 400)
})

test('create: bad amounts give 400', async () => {
  setup()
  for (const amount of [0, -5, 'abc', 0.004, NaN, {}, [], true]) {
    const res = await post(createSettlement, {
      body: { ...validBody(), amount },
      userId: bob,
    })
    assert.equal(res.statusCode, 400, `amount ${JSON.stringify(amount)}`)
  }
})

test('create: bad method or note gives 400', async () => {
  setup()
  let res = await post(createSettlement, {
    body: { ...validBody(), method: 'Bitcoin' },
    userId: bob,
  })
  assert.equal(res.statusCode, 400)

  res = await post(createSettlement, {
    body: { ...validBody(), note: 'x'.repeat(201) },
    userId: bob,
  })
  assert.equal(res.statusCode, 400)

  res = await post(createSettlement, {
    body: { ...validBody(), note: 42 },
    userId: bob,
  })
  assert.equal(res.statusCode, 400)
})

test('create: non-member gets 403', async () => {
  setup()
  const res = await post(createSettlement, {
    body: validBody(),
    userId: outsider,
  })
  assert.equal(res.statusCode, 403)
})

test('create: receiver must be in the household', async () => {
  setup()
  const body = { ...validBody(), to: outsider.toString() }
  const res = await post(createSettlement, { body, userId: bob })
  assert.equal(res.statusCode, 400)
})

test('create: unknown household gives 404', async () => {
  setup()
  Household.findById = () => chain(null)
  const res = await post(createSettlement, { body: validBody(), userId: bob })
  assert.equal(res.statusCode, 404)
})

// ---------- confirm / reject / cancel ----------

test('confirm: receiver confirms a pending payment', async () => {
  const found = makeSettlement()
  setup({ found })

  const res = await post(confirmSettlement, {
    params: { id: found._id.toString() },
    userId: alice,
  })

  assert.equal(res.statusCode, 200)
  assert.equal(found.status, 'confirmed')
  assert.ok(found.respondedAt instanceof Date)
  assert.equal(found.saved, 1)
})

test('confirm: the payer cannot confirm their own payment', async () => {
  const found = makeSettlement()
  setup({ found })

  const res = await post(confirmSettlement, {
    params: { id: found._id.toString() },
    userId: bob,
  })

  assert.equal(res.statusCode, 403)
  assert.equal(found.status, 'pending')
  assert.equal(found.saved, 0)
})

test('confirm: a third member cannot confirm', async () => {
  const found = makeSettlement()
  setup({ found })

  const res = await post(confirmSettlement, {
    params: { id: found._id.toString() },
    userId: carol,
  })

  assert.equal(res.statusCode, 403)
})

test('confirm: an outsider gets 403', async () => {
  const found = makeSettlement()
  setup({ found })

  const res = await post(confirmSettlement, {
    params: { id: found._id.toString() },
    userId: outsider,
  })

  assert.equal(res.statusCode, 403)
  assert.equal(found.status, 'pending')
})

test('confirm: cannot confirm twice', async () => {
  const found = makeSettlement({ status: 'confirmed' })
  setup({ found })

  const res = await post(confirmSettlement, {
    params: { id: found._id.toString() },
    userId: alice,
  })

  assert.equal(res.statusCode, 409)
  assert.equal(found.saved, 0)
})

test('confirm: refused if the payment now exceeds what is owed', async () => {
  // Bob owes 33.33 but a payment of 40 is somehow pending
  const found = makeSettlement({ amountPaise: 4000 })
  setup({ found })

  const res = await post(confirmSettlement, {
    params: { id: found._id.toString() },
    userId: alice,
  })

  assert.equal(res.statusCode, 409)
  assert.equal(found.status, 'pending')
})

test('confirm: second pending payment is refused once the first is confirmed', async () => {
  // Bob owes 33.33 and has already had 30 confirmed; another 30 is pending
  const found = makeSettlement({ amountPaise: 3000 })
  setup({ found, payments: [{ from: bob, to: alice, amountPaise: 3000 }] })

  const res = await post(confirmSettlement, {
    params: { id: found._id.toString() },
    userId: alice,
  })

  assert.equal(res.statusCode, 409)
})

test('confirm / reject / cancel: bad ID gives 400 and unknown gives 404', async () => {
  setup({ found: null })

  for (const fn of [confirmSettlement, rejectSettlement, cancelSettlement]) {
    let res = await post(fn, { params: { id: 'bad' }, userId: alice })
    assert.equal(res.statusCode, 400)

    res = await post(fn, { params: { id: oid().toString() }, userId: alice })
    assert.equal(res.statusCode, 404)
  }
})

test('reject: receiver rejects; payer cannot', async () => {
  let found = makeSettlement()
  setup({ found })

  let res = await post(rejectSettlement, {
    params: { id: found._id.toString() },
    userId: alice,
  })
  assert.equal(res.statusCode, 200)
  assert.equal(found.status, 'rejected')

  found = makeSettlement()
  setup({ found })
  res = await post(rejectSettlement, {
    params: { id: found._id.toString() },
    userId: bob,
  })
  assert.equal(res.statusCode, 403)
  assert.equal(found.status, 'pending')
})

test('cancel: payer cancels; receiver cannot', async () => {
  let found = makeSettlement()
  setup({ found })

  let res = await post(cancelSettlement, {
    params: { id: found._id.toString() },
    userId: bob,
  })
  assert.equal(res.statusCode, 200)
  assert.equal(found.status, 'cancelled')

  found = makeSettlement()
  setup({ found })
  res = await post(cancelSettlement, {
    params: { id: found._id.toString() },
    userId: alice,
  })
  assert.equal(res.statusCode, 403)
  assert.equal(found.status, 'pending')
})

test('a confirmed payment cannot be cancelled or rejected', async () => {
  for (const fn of [cancelSettlement, rejectSettlement]) {
    const found = makeSettlement({ status: 'confirmed' })
    setup({ found })

    const res = await post(fn, {
      params: { id: found._id.toString() },
      userId: fn === cancelSettlement ? bob : alice,
    })

    assert.equal(res.statusCode, 409)
    assert.equal(found.status, 'confirmed')
  }
})

// ---------- list ----------

test('list: members see payments, others get 403, bad input gives 400', async () => {
  setup({ payments: [makeSettlement()] })

  let res = await post(getSettlements, {
    query: { householdId: householdId.toString() },
    userId: carol,
  })
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.settlements.length, 1)

  res = await post(getSettlements, {
    query: { householdId: householdId.toString() },
    userId: outsider,
  })
  assert.equal(res.statusCode, 403)

  res = await post(getSettlements, { query: {}, userId: alice })
  assert.equal(res.statusCode, 400)

  res = await post(getSettlements, {
    query: { householdId: 'nope' },
    userId: alice,
  })
  assert.equal(res.statusCode, 400)
})

test('database failure gives a generic 500', async () => {
  setup()
  Household.findById = () => {
    throw new Error('secret connection string')
  }

  const res = await post(createSettlement, { body: validBody(), userId: bob })

  assert.equal(res.statusCode, 500)
  assert.ok(!JSON.stringify(res.body).includes('secret'))
})
