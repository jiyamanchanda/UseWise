
import mongoose from 'mongoose'
import realtimePlugin from '../realtime/plugin.js'

const householdSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true
    },

    inviteCode: {
      type: String,
      unique: true,
      sparse: true,
      uppercase: true,
      trim: true
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },

    members: [
      {
        user: {
          type: mongoose.Schema.Types.ObjectId,
          ref: 'User',
          required: true
        },
        role: {
          type: String,
          enum: ['admin', 'member'],
          default: 'member'
        },
        joinedAt: {
          type: Date,
          default: Date.now
        }
      }
    ]
  },
  { timestamps: true }
)

// Announces member joins, removals and renames, and keeps socket rooms in
// step with the member list
householdSchema.plugin(realtimePlugin, {
  type: 'household',
  householdOf: (doc) => doc._id,
  syncRooms: true
})

const Household = mongoose.models.Household ||
  mongoose.model('Household', householdSchema)

export default Household
