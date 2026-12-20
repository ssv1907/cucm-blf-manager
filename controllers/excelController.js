// controllers/excelController.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import { translit } from '../services/translit.js'
import { getDeviceButtons, invalidatePhoneCache } from '../services/phoneService.js'
import { createExcelBuffer } from '../services/excelExport.js'
import { parseXlsx, mapExcelToDeviceButtons } from '../services/excelImport.js'
import { updatePhoneBlf } from '../services/cucmClient.js'
import { logger } from '../services/logger.js'
import { removeTempFile } from '../utils/fileHelper.js'
import { isValidDeviceName, resolveSelectedHost } from '../utils/validators.js'
import { renderWorkspace } from './searchController.js'

/**
 * Handles GET /download-excel/:name - generates and streams an .xlsx file with device BLF/Speed Dial buttons.
 *
 * @param {import('express').Request} req - Express HTTP request object.
 * @param {import('express').Response} res - Express HTTP response object.
 * @returns {Promise<void>}
 */
export async function handleExcelExport(req, res) {
  const selectedHost = resolveSelectedHost(req)
  const deviceName = String(req.params.name || '').trim()

  if (!isValidDeviceName(deviceName)) {
    return res.status(400).send('Invalid device name')
  }

  try {
    const phoneInfo = await getDeviceButtons(selectedHost, deviceName)
    if (!phoneInfo) {
      return res.status(404).send('Device not found in CUCM')
    }

    logger.audit('EXPORT_XLSX', {
      clientIp: req.ip,
      host: selectedHost,
      deviceName,
    })

    const buffer = await createExcelBuffer(phoneInfo)
    const dateStamp = new Date().toISOString().split('T').at(0)

    const fileName = `${deviceName}-${dateStamp}.xlsx`
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(fileName)}"; filename*=UTF-8''${encodeURIComponent(fileName)}`)

    res.send(buffer)
  } catch (err) {
    logger.error(`Excel export failed for ${deviceName} on ${selectedHost}`, err)
    res.status(500).send('Failed to generate Excel file')
  }
}

/**
 * Handles POST /upload - parses an uploaded .xlsx file, maps BLF entries onto the target phone's
 * physical button layout, stores the pending payload in session, and renders the preview table.
 *
 * @param {import('express').Request} req - Express HTTP request object.
 * @param {import('express').Response} res - Express HTTP response object.
 * @returns {Promise<void>}
 */
export async function handleExcelUpload(req, res) {
  const selectedHost = resolveSelectedHost(req)
  const filePath = req.file?.path
  const rawPhoneName = String(req.body?.phoneName || '')
    .trim()
    .toUpperCase()

  try {
    if (!filePath) {
      return renderWorkspace(res, {
        selectedHost,
        error: 'No template file (.xlsx) was uploaded.',
      })
    }

    if (!isValidDeviceName(rawPhoneName)) {
      removeTempFile(filePath)
      return renderWorkspace(res, {
        selectedHost,
        error: 'Enter a valid device name (for example, SEP001122334455).',
      })
    }

    const excelRows = await parseXlsx(filePath)
    removeTempFile(filePath)

    if (excelRows.length === 0) {
      return renderWorkspace(res, {
        selectedHost,
        error: 'The file is empty or missing required columns ("Button #", "Number", "Label").',
      })
    }

    const device = await getDeviceButtons(selectedHost, rawPhoneName, true)
    if (!device) {
      return renderWorkspace(res, {
        selectedHost,
        error: `Device ${rawPhoneName} was not found on ${selectedHost}.`,
      })
    }

    const { mappedRows, blfEntriesToApply } = mapExcelToDeviceButtons(device, excelRows)

    req.session.pendingBlfUpdate = {
      host: selectedHost,
      phoneName: device.deviceName,
      blfEntries: blfEntriesToApply,
    }

    logger.audit('PREVIEW_XLSX_IMPORT', {
      clientIp: req.ip,
      host: selectedHost,
      deviceName: device.deviceName,
      parsedRows: excelRows.length,
      preparedBlfCount: blfEntriesToApply.length,
    })

    renderWorkspace(res, {
      selectedHost,
      importPreview: {
        device,
        mappedRows,
        preparedBlfCount: blfEntriesToApply.length,
      },
    })
  } catch (err) {
    removeTempFile(filePath)
    logger.error(`Excel upload preview failed for ${rawPhoneName} on ${selectedHost}`, err)
    renderWorkspace(res, {
      selectedHost,
      error: `Failed to process file: ${err.message}`,
    })
  }
}

/**
 * Handles POST /apply - writes the confirmed BLF button configuration from session into CUCM.
 *
 * @param {import('express').Request} req - Express HTTP request object.
 * @param {import('express').Response} res - Express HTTP response object.
 * @returns {Promise<void>}
 */
export async function handleApplyBlf(req, res) {
  const selectedHost = resolveSelectedHost(req)
  const pending = req.session?.pendingBlfUpdate

  if (!pending || !pending.phoneName || !Array.isArray(pending.blfEntries)) {
    return renderWorkspace(res, {
      selectedHost,
      error: 'Session expired or pending BLF changes were not found. Upload or preview again.',
    })
  }

  try {
    await updatePhoneBlf({
      host: pending.host,
      phoneName: pending.phoneName,
      blfEntries: pending.blfEntries,
    })

    invalidatePhoneCache(pending.host, pending.phoneName)
    delete req.session.pendingBlfUpdate

    logger.audit('UPDATE_PHONE_BLF', {
      clientIp: req.ip,
      host: pending.host,
      deviceName: pending.phoneName,
      appliedCount: pending.blfEntries.length,
    })

    renderWorkspace(res, {
      selectedHost: pending.host,
      success: `BLF configuration (${pending.blfEntries.length} buttons) applied to ${pending.phoneName}.`,
    })
  } catch (err) {
    logger.error(`Failed to apply BLF update to ${pending.phoneName} on ${pending.host}`, err)
    renderWorkspace(res, {
      selectedHost: pending.host,
      error: `Failed to write to CUCM: ${err.message}`,
    })
  }
}
/**
 * Handles POST /preview-inline - validates inline BLF edits from the interactive button editor,
 * builds the verification preview table, and stores the pending payload in session.
 *
 * @param {import('express').Request} req - Express HTTP request object.
 * @param {import('express').Response} res - Express HTTP response object.
 * @returns {Promise<void>}
 */
export async function handleInlinePreview(req, res) {
  const selectedHost = resolveSelectedHost(req)
  const rawPhoneName = String(req.body?.phoneName || '')
    .trim()
    .toUpperCase()
  const rawPayload = String(req.body?.blfPayload || '').trim()

  try {
    if (!isValidDeviceName(rawPhoneName)) {
      return renderWorkspace(res, {
        selectedHost,
        error: 'Invalid device name.',
      })
    }

    let parsedItems = []
    try {
      parsedItems = JSON.parse(rawPayload)
    } catch {
      return renderWorkspace(res, {
        selectedHost,
        error: 'Invalid button layout payload format.',
      })
    }

    if (!Array.isArray(parsedItems)) {
      return renderWorkspace(res, {
        selectedHost,
        error: 'Expected an array of BLF buttons.',
      })
    }

    const device = await getDeviceButtons(selectedHost, rawPhoneName, true)
    if (!device) {
      return renderWorkspace(res, {
        selectedHost,
        error: `Device ${rawPhoneName} was not found on ${selectedHost}.`,
      })
    }

    const slotMap = new Map()
    for (const item of parsedItems) {
      const idx = Number(item?.index)
      if (!Number.isInteger(idx) || idx < 1) continue

      let blfDest = String(item?.blfDest ?? '').trim()
      if (blfDest && !blfDest.includes('@')) {
        blfDest = blfDest.replace(/[^\d#+,]/g, '')
      }

      const label = String(item?.label ?? '')
        .trim()
        .substring(0, 29)

      slotMap.set(idx, {
        blfDest,
        label,
        asciiLabel: translit(label).substring(0, 29),
      })
    }

    const blfEntriesToApply = []
    const mappedRows = device.buttons.map((btn) => {
      const featureLower = String(btn.feature || '').toLowerCase()
      const isBlf = featureLower.includes('busy lamp field') || featureLower.includes('blf')
      let matchedEntry = null

      if (isBlf && btn.featureIndex !== null) {
        const entry = slotMap.get(Number(btn.featureIndex))
        if (entry && (entry.blfDest || entry.label)) {
          matchedEntry = {
            fileIndex: String(btn.number),
            blfDest: entry.blfDest,
            label: entry.label,
            asciiLabel: entry.asciiLabel,
          }

          if (entry.blfDest) {
            blfEntriesToApply.push({
              blfDest: entry.blfDest,
              label: entry.label,
              asciiLabel: entry.asciiLabel,
              index: btn.featureIndex,
            })
          }
        }
      }

      return {
        number: btn.number,
        localIndex: btn.localIndex,
        featureIndex: btn.featureIndex,
        location: btn.location,
        locationKind: btn.locationKind,
        screen: btn.screen,
        screenNumber: btn.screenNumber,
        feature: btn.feature,
        excel: matchedEntry,
      }
    })

    req.session.pendingBlfUpdate = {
      host: selectedHost,
      phoneName: device.deviceName,
      blfEntries: blfEntriesToApply,
    }

    logger.audit('PREVIEW_INLINE_BLF', {
      clientIp: req.ip,
      host: selectedHost,
      deviceName: device.deviceName,
      preparedBlfCount: blfEntriesToApply.length,
    })

    renderWorkspace(res, {
      selectedHost,
      importPreview: {
        device,
        mappedRows,
        preparedBlfCount: blfEntriesToApply.length,
      },
    })
  } catch (err) {
    logger.error(`Inline BLF preview failed for ${rawPhoneName} on ${selectedHost}`, err)
    renderWorkspace(res, {
      selectedHost,
      error: `Failed to prepare BLF verification: ${err.message}`,
    })
  }
}
