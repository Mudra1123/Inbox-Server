import { createApp } from '../server/app.js'

// Reuse a single Express app instance across warm Vercel Serverless invocations.
// Local development continues using server/index.js (app.listen).
const app = createApp()

export default function handler(req, res) {
  return app(req, res)
}
