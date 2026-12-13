import mongoose from 'mongoose'

// Test-only helpers shared by the controller tests.

export const oid = () => new mongoose.Types.ObjectId()

// Minimal Express response that records the status code and JSON body
export const makeRes = () => ({
  statusCode: null,
  body: null,
  status(code) {
    this.statusCode = code
    return this
  },
  json(payload) {
    this.body = payload
    return this
  },
})

// Stand-in for a Mongoose query: supports .select() / .lean() / .populate() /
// .sort() / .limit() chaining and can be awaited.
export const chain = (value) => {
  const q = {
    select: () => q,
    lean: () => q,
    populate: () => q,
    sort: () => q,
    limit: () => q,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  }
  return q
}
