// server.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import crypto from 'node:crypto'
import fs from 'node:fs'
import express from 'express'
import session from 'express-session'
import multer from 'multer'
import { Eta } from 'eta'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { IS_PRODUCTION } from './config/cucm.js'
import { initUploadDir, removeTempFile } from './utils/fileHelper.js'
import { logger } from './services/logger.js'
import * as blfCtrl from './controllers/blfController.js'

const PORT = Number(process.env.PORT) || 3006
const HOST = process.env.BIND_HOST || '127.0.0.1'
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const viewsDir = path.join(__dirname, 'views')
const uploadDir = path.join(__dirname, 'uploads')

const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'))
const APP_VERSION = String(pkg.version || '1.0.0')

/**
 * Resolves the session signing secret and requires an explicit value in production.
 *
 * @returns {string} Session secret string.
 */
function resolveSessionSecret() {
  const secret = (process.env.SESSION_SECRET || '').trim()
  if (secret) return secret
  if (IS_PRODUCTION) {
    throw new Error('SESSION_SECRET is required when NODE_ENV=production')
  }
  return 'cucm-blf-manager-dev-secret'
}

/**
 * Constant-time string comparison for CSRF tokens.
 *
 * @param {string} expected - Expected token from session.
 * @param {string} actual - Submitted token from request.
 * @returns {boolean} True when both tokens are non-empty and match.
 */
function isValidCsrfToken(expected, actual) {
  if (!expected || !actual || typeof expected !== 'string' || typeof actual !== 'string') {
    return false
  }
  const bufExpected = Buffer.from(expected, 'utf8')
  const bufActual = Buffer.from(actual, 'utf8')
  if (bufExpected.length !== bufActual.length) {
    return false
  }
  return crypto.timingSafeEqual(bufExpected, bufActual)
}

/**
 * Ensures each session holds a CSRF token, exposes shared locals, and validates tokens on state-changing requests.
 *
 * @param {import('express').Request} req - Express request object.
 * @param {import('express').Response} res - Express response object.
 * @param {import('express').NextFunction} next - Next middleware callback.
 * @returns {void}
 */
function csrfProtection(req, res, next) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex')
  }
  res.locals.csrfToken = req.session.csrfToken
  res.locals.appVersion = APP_VERSION

  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return next()
  }

  const submittedToken = String(req.body?._csrf || req.get('x-csrf-token') || '')
  if (!isValidCsrfToken(req.session.csrfToken, submittedToken)) {
    if (req.file?.path) {
      removeTempFile(req.file.path)
    }
    logger.warn('CSRF token validation failed', {
      clientIp: req.ip,
      method: req.method,
      path: req.originalUrl,
    })
    return res.status(403).send('Invalid or expired CSRF token. Refresh the page and try again.')
  }

  return next()
}

// Ensure upload directory exists and purge stale files on startup
initUploadDir(uploadDir)

const app = express()

// Trust reverse proxy headers (Nginx) when running in production behind HTTPS
if (IS_PRODUCTION) {
  app.set('trust proxy', 1)
}

const eta = new Eta({
  views: viewsDir,
  defaultExtension: '.html',
  cache: IS_PRODUCTION,
})

// Register Eta template engine for .html views
app.engine('html', (filePath, options, callback) => {
  try {
    const relativePath = path.relative(viewsDir, filePath)
    const rendered = eta.render(relativePath, { ...options._locals, ...options })
    callback(null, rendered)
  } catch (err) {
    callback(err)
  }
})

app.set('view engine', 'html')
app.set('views', viewsDir)

app.use(express.static(path.join(__dirname, 'public')))
app.use(express.urlencoded({ extended: true, limit: '1mb' }))

// Configure session cookies: secure in production (HTTPS), plain HTTP in development
app.use(
  session({
    secret: resolveSessionSecret(),
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: IS_PRODUCTION,
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 1000 * 60 * 15, // 15 minutes
    },
  }),
)

// Configure Multer for temporary .xlsx uploads
const upload = multer({
  dest: uploadDir,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB max file size
  },
})

// --- ROUTES ---

app.get('/', csrfProtection, blfCtrl.renderIndex)
app.get('/api/suggest', csrfProtection, blfCtrl.handleLineSuggest)
app.get('/device-details/:name', csrfProtection, blfCtrl.handleDeviceDetails)
app.get('/download-excel/:name', csrfProtection, blfCtrl.handleExcelExport)
app.post('/preview-inline', csrfProtection, blfCtrl.handleInlinePreview)
app.post('/search', csrfProtection, blfCtrl.handleLineSearch)
app.post('/upload', upload.single('xlsxFile'), csrfProtection, blfCtrl.handleExcelUpload)
app.post('/apply', csrfProtection, blfCtrl.handleApplyBlf)

// Global Multer and Express error handler
app.use((err, req, res, next) => {
  logger.error('Unhandled Express middleware error', err)
  res.status(500).send(`Internal server error: ${err.message}`)
})

app.listen(PORT, HOST, () => {
  logger.info(`CUCM BLF Manager v${APP_VERSION} started on http://${HOST}:${PORT} [${IS_PRODUCTION ? 'production' : 'development'}]`)
})
