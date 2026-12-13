import mongoose from 'mongoose'
import Household from '../models/household.js'
import Settlement, { PAYMENT_METHODS } from '../models/settlement.js'
import { getHouseholdNets } from '../utils/householdNets.js'

const rupees = (paise) => (paise / 100).toFixed(2)

// Loads a household and checks the user belongs to it.
// Returns { household } or { status, message }.
const loadAsMember = async (householdId, userId) => {
  const household = await Household.findById(householdId)

  if (!household) {
    return { status: 404, message: 'Household not found' }
  }

  const isMember = household.members.some(
    member => member.user.toString() === userId
  )

  if (!isMember) {
    return { status: 403, message: 'You are not a member of this household' }
  }

  return { household }
}

// The most that `from` can currently pay `to`: limited by what `from` owes
// overall and by what `to` is owed overall. Only confirmed payments count.
const maxPayablePaise = async (householdId, fromId, toId) => {
  const nets = await getHouseholdNets(householdId)

  const debt = Math.max(-(nets.get(fromId) ?? 0), 0)
  const credit = Math.max(nets.get(toId) ?? 0, 0)

  return Math.min(debt, credit)
}

const populateSettlement = (settlement) =>
  settlement.populate([
    { path: 'from', select: 'name email' },
    { path: 'to', select: 'name email' }
  ])

// Shared by confirm / reject / cancel: finds the payment, checks the caller
// is the right person, and that it is still pending.
const loadPending = async (req, res, who) => {
  const { id } = req.params

  if (!mongoose.isValidObjectId(id)) {
    res.status(400).json({ success: false, message: 'Invalid payment ID' })
    return null
  }

  const settlement = await Settlement.findById(id)

  if (!settlement) {
    res.status(404).json({ success: false, message: 'Payment not found' })
    return null
  }

  const access = await loadAsMember(settlement.household, req.userId)

  if (access.status) {
    res.status(access.status).json({
      success: false,
      message: access.message
    })
    return null
  }

  if (settlement[who].toString() !== req.userId) {
    res.status(403).json({
      success: false,
      message:
        who === 'to'
          ? 'Only the person who received the money can do this'
          : 'Only the person who recorded the payment can do this'
    })
    return null
  }

  if (settlement.status !== 'pending') {
    res.status(409).json({
      success: false,
      message: `This payment is already ${settlement.status}`
    })
    return null
  }

  return settlement
}


// POST /api/settlements
// The payer records a payment. It stays pending until the receiver confirms.
export const createSettlement = async (req, res) => {
  try {
    const { householdId, to, amount, method, note } = req.body

    if (!householdId || !to || amount === undefined || amount === null) {
      return res.status(400).json({
        success: false,
        message: 'Household, receiver and amount are required'
      })
    }

    if (
      !mongoose.isValidObjectId(householdId) ||
      !mongoose.isValidObjectId(to)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Invalid household or member ID'
      })
    }

    if (typeof amount !== 'number' && typeof amount !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Amount must be a number'
      })
    }

    const amountPaise = Math.round(Number(amount) * 100)

    if (!Number.isFinite(amountPaise) || amountPaise < 1) {
      return res.status(400).json({
        success: false,
        message: 'Amount must be at least 0.01'
      })
    }

    const paymentMethod = method ?? 'UPI'

    if (!PAYMENT_METHODS.includes(paymentMethod)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid payment method'
      })
    }

    if (note !== undefined && typeof note !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Note must be text'
      })
    }

    if (note && note.length > 200) {
      return res.status(400).json({
        success: false,
        message: 'Note must be 200 characters or fewer'
      })
    }

    if (to === req.userId) {
      return res.status(400).json({
        success: false,
        message: 'You cannot record a payment to yourself'
      })
    }

    const access = await loadAsMember(householdId, req.userId)

    if (access.status) {
      return res.status(access.status).json({
        success: false,
        message: access.message
      })
    }

    const receiverIsMember = access.household.members.some(
      member => member.user.toString() === to
    )

    if (!receiverIsMember) {
      return res.status(400).json({
        success: false,
        message: 'The person you are paying must be a member of this household'
      })
    }

    const maxPaise = await maxPayablePaise(householdId, req.userId, to)

    if (maxPaise === 0) {
      return res.status(400).json({
        success: false,
        message: 'You do not owe this person anything right now'
      })
    }

    if (amountPaise > maxPaise) {
      return res.status(400).json({
        success: false,
        message: `You can pay this person at most ₹${rupees(maxPaise)} right now`
      })
    }

    const settlement = await Settlement.create({
      household: householdId,
      from: req.userId,
      to,
      amountPaise,
      method: paymentMethod,
      note: note?.trim() ?? ''
    })

    await populateSettlement(settlement)

    return res.status(201).json({
      success: true,
      message: 'Payment recorded. Waiting for the receiver to confirm.',
      settlement
    })

  } catch (error) {
    console.error('Create settlement error:', error.message)

    if (error.name === 'ValidationError') {
      return res.status(400).json({
        success: false,
        message: 'Invalid payment data'
      })
    }

    return res.status(500).json({
      success: false,
      message: 'Failed to record payment'
    })
  }
}


// GET /api/settlements?householdId=...
export const getSettlements = async (req, res) => {
  try {
    const { householdId } = req.query

    if (!householdId) {
      return res.status(400).json({
        success: false,
        message: 'Household ID is required'
      })
    }

    if (!mongoose.isValidObjectId(householdId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid household ID'
      })
    }

    const access = await loadAsMember(householdId, req.userId)

    if (access.status) {
      return res.status(access.status).json({
        success: false,
        message: access.message
      })
    }

    const settlements = await Settlement.find({ household: householdId })
      .populate('from', 'name email')
      .populate('to', 'name email')
      .sort({ createdAt: -1 })
      .limit(100)

    return res.status(200).json({
      success: true,
      count: settlements.length,
      settlements
    })

  } catch (error) {
    console.error('Get settlements error:', error.message)

    return res.status(500).json({
      success: false,
      message: 'Failed to fetch payments'
    })
  }
}


// PATCH /api/settlements/:id/confirm
// Only the person who received the money. This is the step that changes
// balances.
export const confirmSettlement = async (req, res) => {
  try {
    const settlement = await loadPending(req, res, 'to')
    if (!settlement) return

    // Balances may have moved since the payment was recorded (an expense
    // edited, another payment confirmed), so check the limit again.
    const maxPaise = await maxPayablePaise(
      settlement.household,
      settlement.from.toString(),
      settlement.to.toString()
    )

    if (settlement.amountPaise > maxPaise) {
      return res.status(409).json({
        success: false,
        message:
          'This payment is more than what is currently owed. Reject it and ask for a new one.'
      })
    }

    settlement.status = 'confirmed'
    settlement.respondedAt = new Date()
    await settlement.save()
    await populateSettlement(settlement)

    return res.status(200).json({
      success: true,
      message: 'Payment confirmed',
      settlement
    })

  } catch (error) {
    console.error('Confirm settlement error:', error.message)

    return res.status(500).json({
      success: false,
      message: 'Failed to confirm payment'
    })
  }
}


// PATCH /api/settlements/:id/reject  (receiver says the money did not arrive)
export const rejectSettlement = async (req, res) => {
  try {
    const settlement = await loadPending(req, res, 'to')
    if (!settlement) return

    settlement.status = 'rejected'
    settlement.respondedAt = new Date()
    await settlement.save()
    await populateSettlement(settlement)

    return res.status(200).json({
      success: true,
      message: 'Payment rejected',
      settlement
    })

  } catch (error) {
    console.error('Reject settlement error:', error.message)

    return res.status(500).json({
      success: false,
      message: 'Failed to reject payment'
    })
  }
}


// PATCH /api/settlements/:id/cancel  (payer withdraws a pending payment)
export const cancelSettlement = async (req, res) => {
  try {
    const settlement = await loadPending(req, res, 'from')
    if (!settlement) return

    settlement.status = 'cancelled'
    settlement.respondedAt = new Date()
    await settlement.save()
    await populateSettlement(settlement)

    return res.status(200).json({
      success: true,
      message: 'Payment cancelled',
      settlement
    })

  } catch (error) {
    console.error('Cancel settlement error:', error.message)

    return res.status(500).json({
      success: false,
      message: 'Failed to cancel payment'
    })
  }
}
