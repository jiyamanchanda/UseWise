import mongoose from 'mongoose'
import realtimePlugin from '../realtime/plugin.js'

export const CHORE_PRIORITIES = ['Low', 'Medium', 'High']
export const CHORE_STATUSES = ['pending', 'completed']

const choreSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100
    },

    description: {
      type: String,
      trim: true,
      maxlength: 500,
      default: ''
    },

    household: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Household',
      required: true
    },

    // The member who has to do the chore
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },

    // Who created it (can edit and delete it, along with admins)
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },

    // A calendar day, stored as midnight UTC so it never shifts by timezone
    dueDate: {
      type: Date,
      required: true
    },

    priority: {
      type: String,
      enum: CHORE_PRIORITIES,
      default: 'Medium'
    },

    status: {
      type: String,
      enum: CHORE_STATUSES,
      default: 'pending'
    },

    completedAt: {
      type: Date
    },

    completedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    }
  },
  { timestamps: true }
)

choreSchema.index({ household: 1, dueDate: 1 })

choreSchema.plugin(realtimePlugin, { type: 'chore' })

const Chore = mongoose.models.Chore || mongoose.model('Chore', choreSchema)

export default Chore
