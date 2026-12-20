// controllers/searchController.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import { CALL_MANAGERS, DEFAULT_CUCM_HOST } from '../config/cucm.js'
import { getLineWithDevices, searchLineSuggestions } from '../services/axlService.js'
import { getDeviceButtons } from '../services/phoneService.js'
import { logger } from '../services/logger.js'
import { isValidDeviceName, resolveSelectedHost } from '../utils/validators.js'

/**
 * Renders the unified home page with shared state for both Line Search and Excel Import flows.
 *
 * @param {import('express').Response} res - Express HTTP response object.
 * @param {Object} [viewState={}] - Partial template state overrides.
 * @returns {void}
 */
export function renderWorkspace(res, viewState = {}) {
  res.render('pages/index', {
    managers: CALL_MANAGERS,
    selectedHost: DEFAULT_CUCM_HOST,
    pattern: '',
    partition: '',
    lineData: null,
    importPreview: null,
    error: null,
    success: null,
    ...viewState,
  })
}

/**
 * Handles GET / - displays the initial unified workspace.
 *
 * @param {import('express').Request} req - Express HTTP request object.
 * @param {import('express').Response} res - Express HTTP response object.
 * @returns {void}
 */
export function renderIndex(req, res) {
  const selectedHost = resolveSelectedHost(req)
  renderWorkspace(res, { selectedHost })
}

/**
 * Handles GET /api/suggest - returns predictive DN / EAN line candidates as JSON.
 *
 * @param {import('express').Request} req - Express HTTP request object.
 * @param {import('express').Response} res - Express HTTP response object.
 * @returns {Promise<void>}
 */
export async function handleLineSuggest(req, res) {
  const selectedHost = resolveSelectedHost(req)
  const query = String(req.query?.q || '').trim()

  if (query.length < 2) {
    return res.json({ suggestions: [] })
  }

  try {
    const suggestions = await searchLineSuggestions(selectedHost, query)
    res.json({ suggestions })
  } catch (err) {
    logger.error(`Line suggest failed for query "${query}" on ${selectedHost}`, err)
    res.status(500).json({ suggestions: [], error: err.message })
  }
}

/**
 * Handles POST /search - searches a directory number (DN or EAN) on the selected CUCM cluster.
 *
 * @param {import('express').Request} req - Express HTTP request object.
 * @param {import('express').Response} res - Express HTTP response object.
 * @returns {Promise<void>}
 */
export async function handleLineSearch(req, res) {
  const selectedHost = resolveSelectedHost(req)
  const pattern = String(req.body?.pattern || '').trim()
  const partition = String(req.body?.partition || '').trim()

  if (!pattern) {
    return renderWorkspace(res, {
      selectedHost,
      error: 'Enter a directory number (DN or EAN) to search.',
    })
  }

  try {
    logger.audit('SEARCH_LINE', {
      clientIp: req.ip,
      host: selectedHost,
      pattern,
      partition: partition || undefined,
    })

    const result = await getLineWithDevices(selectedHost, pattern, partition)
    renderWorkspace(res, {
      selectedHost,
      pattern,
      partition,
      lineData: result,
      error: result ? null : `Line ${pattern} was not found on ${selectedHost}.`,
    })
  } catch (err) {
    logger.error(`Line search failed for pattern "${pattern}" on ${selectedHost}`, err)
    renderWorkspace(res, {
      selectedHost,
      pattern,
      partition,
      error: `Line search failed: ${err.message}`,
    })
  }
}

/**
 * Handles GET /device-details/:name - returns the HTML partial with physical button layout for a device.
 *
 * @param {import('express').Request} req - Express HTTP request object.
 * @param {import('express').Response} res - Express HTTP response object.
 * @returns {Promise<void>}
 */
export async function handleDeviceDetails(req, res) {
  const selectedHost = resolveSelectedHost(req)
  const deviceName = String(req.params.name || '').trim()

  if (!isValidDeviceName(deviceName)) {
    return res.status(400).type('text/plain').send('Invalid device name')
  }

  try {
    const details = await getDeviceButtons(selectedHost, deviceName)
    if (!details) {
      return res.status(404).type('text/plain').send('Device details not found in CUCM')
    }

    res.render('partials/device-details', {
      details,
      selectedHost,
    })
  } catch (err) {
    logger.error(`Device details lookup failed for ${deviceName} on ${selectedHost}`, err)
    res.status(500).type('text/plain').send('Failed to load device details from CUCM. Check server logs for details.')
  }
}
