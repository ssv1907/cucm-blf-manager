// services/logger.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import fs from 'node:fs'
import path from 'node:path'

const LOGS_DIR = path.resolve('./logs')
const IS_DEBUG_ENABLED = String(process.env.DEBUG_SOAP || 'false').toLowerCase() === 'true'

/**
 * Ensures the logs directory exists on the filesystem.
 *
 * @returns {void}
 */
function ensureLogsDir() {
  if (!fs.existsSync(LOGS_DIR)) {
    fs.mkdirSync(LOGS_DIR, { recursive: true })
  }
}

/**
 * Returns the current date string in YYYY-MM-DD format (UTC) for daily log rotation.
 *
 * @returns {string} Formatted date string.
 */
function getDateStamp() {
  return new Date().toISOString().split('T').at(0)
}

/**
 * Formats a structured log line with an ISO UTC timestamp, severity level, message, and optional metadata.
 *
 * @param {string} level - Log severity level (INFO, WARN, ERROR, DEBUG, AUDIT).
 * @param {string} message - Human-readable log message.
 * @param {Object|null} [meta=null] - Optional structured context data.
 * @returns {string} Formatted single-line log string.
 */
function formatLogEntry(level, message, meta = null) {
  const timestamp = new Date().toISOString()
  const metaSuffix = meta ? ` | ${JSON.stringify(meta)}` : ''
  return `[${timestamp}] [${level}] ${message}${metaSuffix}`
}

/**
 * Appends a log entry line asynchronously to a daily rotated file inside the logs directory.
 *
 * @param {string} category - Log file prefix (e.g., 'audit', 'error').
 * @param {string} line - Formatted log entry string.
 * @returns {void}
 */
function writeToFile(category, line) {
  try {
    ensureLogsDir()
    const filePath = path.join(LOGS_DIR, `${category}-${getDateStamp()}.log`)
    fs.appendFile(filePath, `${line}\n`, 'utf8', (err) => {
      if (err) {
        console.error(`[LOGGER FILE ERROR] Failed to write ${category} log:`, err.message)
      }
    })
  } catch (err) {
    console.error(`[LOGGER INIT ERROR] Failed to prepare logs directory:`, err.message)
  }
}

/**
 * Application logger supporting console output and daily rotated audit/error log files.
 */
export const logger = {
  /**
   * Logs an informational message to stdout.
   *
   * @param {string} message - Informational message.
   * @param {Object|null} [meta=null] - Optional context metadata.
   * @returns {void}
   */
  info(message, meta = null) {
    console.log(formatLogEntry('INFO', message, meta))
  },

  /**
   * Logs a warning message to stderr.
   *
   * @param {string} message - Warning message.
   * @param {Object|null} [meta=null] - Optional context metadata.
   * @returns {void}
   */
  warn(message, meta = null) {
    console.warn(formatLogEntry('WARN', message, meta))
  },

  /**
   * Logs an error message to stderr and persists it to the daily error log file.
   *
   * @param {string} message - Error description.
   * @param {Object|Error|null} [meta=null] - Optional Error instance or metadata object.
   * @returns {void}
   */
  error(message, meta = null) {
    const normalizedMeta = meta instanceof Error ? { error: meta.message, stack: meta.stack } : meta
    const entry = formatLogEntry('ERROR', message, normalizedMeta)
    console.error(entry)
    writeToFile('error', entry)
  },

  /**
   * Logs verbose debug details to stdout when DEBUG_SOAP is enabled.
   *
   * @param {string} message - Debug message.
   * @param {Object|null} [meta=null] - Optional context metadata.
   * @returns {void}
   */
  debug(message, meta = null) {
    if (!IS_DEBUG_ENABLED) return
    console.log(formatLogEntry('DEBUG', message, meta))
  },

  /**
   * Records a user action or CUCM configuration change to stdout and the daily audit log file.
   *
   * @param {string} action - Action identifier (e.g., 'SEARCH_LINE', 'EXPORT_XLSX', 'UPDATE_PHONE_BLF').
   * @param {Object} details - Structured audit payload (clientIp, host, deviceName, count, etc.).
   * @returns {void}
   */
  audit(action, details) {
    const entry = formatLogEntry('AUDIT', action, details)
    console.log(entry)
    writeToFile('audit', entry)
  },
}
