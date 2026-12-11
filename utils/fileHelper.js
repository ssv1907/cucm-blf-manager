// utils/fileHelper.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import fs from 'node:fs'
import path from 'node:path'
import { logger } from '../services/logger.js'

/**
 * Ensures the upload directory exists and removes any leftover temporary files on server startup.
 *
 * @param {string} [dirPath='uploads'] - Relative or absolute path to the upload directory.
 * @returns {void}
 */
export function initUploadDir(dirPath = 'uploads') {
  const resolvedDir = path.resolve(dirPath)

  if (!fs.existsSync(resolvedDir)) {
    fs.mkdirSync(resolvedDir, { recursive: true })
    return
  }

  const existingFiles = fs.readdirSync(resolvedDir)
  for (const fileName of existingFiles) {
    const fullPath = path.join(resolvedDir, fileName)
    fs.unlinkSync(fullPath)
  }
}

/**
 * Safely deletes a single temporary uploaded file from disk without throwing if it is already missing.
 *
 * @param {string|undefined} filePath - Filesystem path to the temporary file.
 * @returns {void}
 */
export function removeTempFile(filePath) {
  if (!filePath) return

  fs.unlink(filePath, (err) => {
    if (err && err.code !== 'ENOENT') {
      logger.warn(`Failed to delete temporary file: ${filePath}`, { error: err.message })
    }
  })
}
