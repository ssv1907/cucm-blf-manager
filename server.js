// server.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import express from 'express'
import session from 'express-session'
import multer from 'multer'
import { Eta } from 'eta'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { IS_PRODUCTION } from './config/cucm.js'
import { initUploadDir } from './utils/fileHelper.js'
import { logger } from './services/logger.js'
import * as blfCtrl from './controllers/blfController.js'

const PORT = Number(process.env.PORT) || 3006
const HOST = process.env.BIND_HOST || '127.0.0.1'
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const viewsDir = path.join(__dirname, 'views')
const uploadDir = path.join(__dirname, 'uploads')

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
    const rendered = eta.render(relativePath, options)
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

app.get('/', blfCtrl.renderIndex)
app.post('/preview-inline', blfCtrl.handleInlinePreview)
app.get('/api/suggest', blfCtrl.handleLineSuggest)
app.post('/search', blfCtrl.handleLineSearch)
app.get('/device-details/:name', blfCtrl.handleDeviceDetails)
app.get('/download-excel/:name', blfCtrl.handleExcelExport)
app.post('/upload', upload.single('xlsxFile'), blfCtrl.handleExcelUpload)
app.post('/apply', blfCtrl.handleApplyBlf)

// Global Multer and Express error handler
app.use((err, req, res, next) => {
  logger.error('Unhandled Express middleware error', err)
  res.status(500).send(`Internal server error: ${err.message}`)
})

app.listen(PORT, HOST, () => {
  logger.info(`CUCM BLF Manager started on http://${HOST}:${PORT} [${IS_PRODUCTION ? 'production' : 'development'}]`)
})
