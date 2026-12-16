import { emitHouseholdUpdate, publishHouseholdChange } from './emitter.js'

// Mongoose plugin: announces every save and delete of a model to the
// household it belongs to. Attaching it to a schema means the controllers
// need no changes, and nothing can be saved without also being announced.
//
// Options:
//   type        what changed: 'expense', 'settlement', 'inventory', 'chore', 'household'
//   householdOf how to find the household id from a document
//   syncRooms   true for the household model itself, so socket rooms follow
//               the member list
export default function realtimePlugin(
  schema,
  { type, householdOf = (doc) => doc.household, syncRooms = false }
) {
  const publish = (doc, action) => {
    // Realtime must never break a save, so every failure is swallowed.
    try {
      if (!doc) return

      const householdId = householdOf(doc)
      if (!householdId) return

      const payload = { type, action, id: String(doc._id) }

      if (syncRooms) {
        publishHouseholdChange(doc, payload).catch((error) => {
          console.error('Realtime publish failed:', error.message)
        })
      } else {
        emitHouseholdUpdate(householdId, payload)
      }
    } catch (error) {
      console.error('Realtime publish failed:', error.message)
    }
  }

  schema.pre('save', function () {
    this.$locals.realtimeAction = this.isNew ? 'created' : 'updated'
  })

  schema.post('save', function (doc) {
    publish(doc, doc.$locals.realtimeAction || 'updated')
  })

  // Model.findByIdAndDelete / findOneAndDelete
  schema.post('findOneAndDelete', function (doc) {
    publish(doc, 'deleted')
  })
}
