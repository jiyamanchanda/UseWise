import mongoose from 'mongoose'
import realtimePlugin from '../realtime/plugin.js'

export const PAYMENT_METHODS = ['UPI', 'Cash', 'Bank Transfer', 'Other']

// pending   -> recorded by the payer, waiting for the receiver
// confirmed -> receiver confirmed; this is the only status that changes balances
// rejected  -> receiver says the money never arrived
// cancelled -> payer withdrew it before the receiver answered
export const SETTLEMENT_STATUSES = [
  'pending',
  'confirmed',
  'rejected',
  'cancelled'
]

const settlementSchema = new mongoose.Schema(
  {
    household: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Household',
      required: true
    },

    // The person who paid
    from: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },

    // The person who received the money
    to: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },

    // Whole paise, like the balance maths, so there is no rounding drift
    amountPaise: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isInteger,
        message: 'Amount must be a whole number of paise'
      }
    },

    method: {
      type: String,
      enum: PAYMENT_METHODS,
      default: 'UPI'
    },

    note: {
      type: String,
      trim: true,
      maxlength: 200,
      default: ''
    },

    status: {
      type: String,
      enum: SETTLEMENT_STATUSES,
      default: 'pending'
    },

    // When the receiver confirmed or rejected, or the payer cancelled
    respondedAt: {
      type: Date
    }
  },
  { timestamps: true }
)

settlementSchema.index({ household: 1, createdAt: -1 })

settlementSchema.plugin(realtimePlugin, { type: 'settlement' })

const Settlement =
  mongoose.models.Settlement ||
  mongoose.model('Settlement', settlementSchema)

export default Settlement
