// Splits a total evenly between people, in whole paise. Any leftover paise
// go one each to the first people in the list, so the shares always add up
// to exactly the total. Shares are returned in rupees, like the expense
// model stores them.
//
// Same rule the create-expense endpoint uses.
export const splitEqually = (totalPaise, userIds) => {
  const baseShare = Math.floor(totalPaise / userIds.length)
  const remainder = totalPaise % userIds.length

  return userIds.map((user, index) => ({
    user,
    share: (baseShare + (index < remainder ? 1 : 0)) / 100
  }))
}
