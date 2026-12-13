import { useEffect, useRef } from 'react'
import { subscribe } from '../services/socket'

// Calls onUpdate whenever someone in the household changes something this
// page shows, so the page can reload its data.
//
//   householdId  household to watch (nothing happens while it is empty)
//   types        which changes matter: 'expense', 'settlement', 'inventory',
//                'household' (members joining, leaving or renaming)
//   onUpdate     function that reloads the data
//
// Bursts of updates (for example several edits in a row) trigger a single
// reload. A reconnect after a dropped connection also reloads, in case
// updates were missed.
export function useHouseholdUpdates(householdId, types, onUpdate) {
  const onUpdateRef = useRef(onUpdate)

  // Always call the latest version of onUpdate without resubscribing
  useEffect(() => {
    onUpdateRef.current = onUpdate
  })

  const typesKey = types.join(',')

  useEffect(() => {
    if (!householdId) return

    const wanted = typesKey.split(',')
    let timer = null

    const unsubscribe = subscribe((update) => {
      const isResync = update.type === 'resync'

      if (!isResync) {
        if (update.householdId !== householdId) return
        if (!wanted.includes(update.type)) return
      }

      clearTimeout(timer)
      timer = setTimeout(() => onUpdateRef.current(update), 150)
    })

    return () => {
      clearTimeout(timer)
      unsubscribe()
    }
  }, [householdId, typesKey])
}
