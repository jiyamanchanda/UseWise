// Holds the Socket.IO server and the helpers that publish updates.
//
// This file deliberately imports no models, so models can import the
// realtime plugin without creating an import cycle. If the socket server
// has not been started (for example in unit tests), every helper does
// nothing, so normal API behaviour never depends on realtime.

let io = null

export const setIO = (instance) => {
  io = instance
}

export const getIO = () => io

export const householdRoom = (householdId) => `household:${householdId}`
export const userRoom = (userId) => `user:${userId}`

// Tell everyone in a household that something changed. Clients react by
// reloading the data they are showing, so the payload stays small.
export const emitHouseholdUpdate = (householdId, payload) => {
  if (!io || !householdId) return

  io.to(householdRoom(householdId)).emit('household:update', {
    householdId: String(householdId),
    ...payload,
  })
}

// Used when a household's member list may have changed. In order:
// 1. every current member's open sockets join the room (so someone who just
//    joined with an invite code starts receiving updates immediately),
// 2. the update is sent (a removed member still receives this last one),
// 3. sockets of people who are no longer members leave the room.
export const publishHouseholdChange = async (household, payload) => {
  if (!io) return

  const room = householdRoom(household._id)
  const memberIds = new Set(household.members.map((m) => String(m.user)))

  for (const id of memberIds) {
    io.in(userRoom(id)).socketsJoin(room)
  }

  emitHouseholdUpdate(household._id, payload)

  const sockets = await io.in(room).fetchSockets()

  for (const socket of sockets) {
    if (!memberIds.has(socket.data.userId)) {
      socket.leave(room)
    }
  }
}
