// services/excelImport.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import xlsx from 'xlsx'
import { translit } from './translit.js'
import { logger } from './logger.js'

/**
 * Parses an uploaded Excel (.xlsx) workbook and extracts BLF button rows
 * by dynamically locating the 'Button #', 'Number', and 'Label' columns.
 *
 * @param {string} filePath - Filesystem path to the uploaded temporary .xlsx file.
 * @returns {Array<{fileIndex: string, blfDest: string, label: string, asciiLabel: string}>} Normalized BLF button entries.
 */
export function parseXlsx(filePath) {
  const workbook = xlsx.readFile(filePath)
  const firstSheetName = workbook.SheetNames.at(0)

  if (!firstSheetName) {
    logger.warn('Uploaded Excel workbook contains no sheets', { filePath })
    return []
  }

  const sheet = Reflect.get(workbook.Sheets, firstSheetName)
  const rows = xlsx.utils.sheet_to_json(sheet, { header: 1 })

  if (rows.length < 1) {
    return []
  }

  // Dynamically locate required column indices from the header row
  const headerRow = rows.at(0) || []
  const colIndex = {
    button: headerRow.findIndex((header) => String(header ?? '').includes('Button #')),
    number: headerRow.findIndex((header) => String(header ?? '').includes('Number')),
    label: headerRow.findIndex((header) => String(header ?? '').includes('Label')),
  }

  if (colIndex.button === -1 || colIndex.number === -1 || colIndex.label === -1) {
    logger.warn('Required header columns not found in uploaded Excel file', {
      filePath,
      detectedHeaders: headerRow,
    })
    return []
  }

  return rows
    .slice(1)
    .map((row) => {
      const safeRow = Array.isArray(row) ? row : []
      const rawLabel = safeRow.at(colIndex.label)
      const rawNumber = safeRow.at(colIndex.number)
      const rawButton = safeRow.at(colIndex.button)

      const label = String(rawLabel ?? '')
        .trim()
        .substring(0, 29)

      let destination = String(rawNumber ?? '').trim()
      if (destination && !destination.includes('@')) {
        destination = destination.replace(/[^\d#+,]/g, '')
      }

      return {
        fileIndex: String(rawButton ?? '').trim(),
        blfDest: destination,
        label,
        asciiLabel: translit(label).substring(0, 29),
      }
    })
    .filter((item) => item.fileIndex || item.blfDest || item.label)
}

/**
 * Maps parsed Excel rows sequentially onto a device's physical BLF and Speed Dial buttons,
 * preparing both the full preview table rows and the filtered BLF payload for CUCM updatePhone.
 *
 * @param {Object} device - Device button layout object returned by getDeviceButtons().
 * @param {Array<Object>} device.buttons - Ordered list of physical button descriptors.
 * @param {Array<{fileIndex: string, blfDest: string, label: string, asciiLabel: string}>} excelRows - Parsed rows from parseXlsx().
 * @returns {{mappedRows: Array<Object>, blfEntriesToApply: Array<{blfDest: string, label: string, asciiLabel: string, index: number}>}} Mapped preview rows and AXL BLF entries.
 */
export function mapExcelToDeviceButtons(device, excelRows) {
  let excelIdx = 0
  const blfEntriesToApply = []

  const mappedRows = device.buttons.map((btn) => {
    const featureLower = String(btn.feature || '').toLowerCase()
    const isBlf = featureLower.includes('busy lamp field') || featureLower.includes('blf')
    const isSpeedDial = !isBlf && featureLower.includes('speed dial')

    let matchedExcel = null

    if (isBlf || isSpeedDial) {
      matchedExcel = excelRows.at(excelIdx) || null
      excelIdx++

      if (isBlf && matchedExcel && matchedExcel.blfDest && btn.featureIndex !== null) {
        blfEntriesToApply.push({
          blfDest: matchedExcel.blfDest,
          label: matchedExcel.label,
          asciiLabel: matchedExcel.asciiLabel,
          index: btn.featureIndex,
        })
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
      excel: matchedExcel,
    }
  })

  return {
    mappedRows,
    blfEntriesToApply,
  }
}
