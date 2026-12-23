import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import request from 'supertest'
import handler from '../api/index.js'

describe('Vercel Serverless Entry & Routing Compatibility', () => {
  it('routes /api/health, /api/* endpoints, and /api 404 fallback through api/index.js', async () => {
    const health = await request(handler).get('/api/health')
    expect(health.status).toBe(200)
    expect(health.body.status).toBe('ok')
    expect(health.body.service).toBe('company-inbox-crm-api')

    const protectedPaths = [
      ['get', '/api/auth/me'],
      ['get', '/api/users'],
      ['delete', '/api/users/11111111-1111-4111-8111-111111111111'],
      ['get', '/api/clients'],
      ['get', '/api/leads'],
      ['get', '/api/projects'],
      ['get', '/api/project-updates'],
      ['get', '/api/communications'],
      ['get', '/api/follow-ups'],
      ['get', '/api/conversations'],
      ['get', '/api/emails'],
      ['get', '/api/email-sync-history'],
      ['get', '/api/gmail/status'],
      ['post', '/api/gmail/disconnect'],
      ['get', '/api/reports/dashboard'],
      ['get', '/api/activity-logs'],
    ]

    for (const [method, url] of protectedPaths) {
      const res = await request(handler)[method](url)
      expect(res.status, `${method.toUpperCase()} ${url} should require auth`).toBe(401)
    }

    const notFound = await request(handler).get('/api/does-not-exist')
    expect(notFound.status).toBe(404)
    expect(notFound.body.error).toContain('API route not found')
  })

  it('defines valid vercel.json build, outputDirectory, API rewrites, and SPA fallback', () => {
    const raw = fs.readFileSync(path.resolve('vercel.json'), 'utf8')
    const config = JSON.parse(raw)

    expect(config.buildCommand).toBe('npm run build')
    expect(config.outputDirectory).toBe('dist')
    expect(Array.isArray(config.rewrites)).toBe(true)

    const apiWildcard = config.rewrites.find((r) => r.source === '/api/(.*)')
    const apiRoot = config.rewrites.find((r) => r.source === '/api')
    const spaFallback = config.rewrites.find((r) => r.destination === '/index.html')

    expect(apiWildcard?.destination).toBe('/api/index.js')
    expect(apiRoot?.destination).toBe('/api/index.js')
    expect(spaFallback).toBeTruthy()

    // Ensure SPA fallback regex never intercepts /api routes or Vite /assets chunks
    const spaRe = new RegExp(`^${spaFallback.source}$`)
    expect(spaRe.test('/dashboard')).toBe(true)
    expect(spaRe.test('/clients/123')).toBe(true)
    expect(spaRe.test('/api')).toBe(false)
    expect(spaRe.test('/api/health')).toBe(false)
    expect(spaRe.test('/assets/index-123.js')).toBe(false)
  })
})
