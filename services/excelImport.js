// services/excelImport.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import fs from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'
import { XMLParser } from 'fast-xml-parser'
import { translit } from './translit.js'
import { logger } from './logger.js'

const UPLOAD_ROOT_DIR = path.resolve('uploads')

const HEADER_ALIASES = {
  button: ['button #', '№ кнопки'],
  number: ['number', 'номер'],
  label: ['label', 'описание'],
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false,
  attributeNamePrefix: '@_',
  trimValues: false,
  isArray: (tagName) => tagName === 'si' || tagName === 'r' || tagName === 'row' || tagName === 'c',
})

/**
 * Extracts raw XML entry buffers from a ZIP (.xlsx) archive using End-of-Central-Directory records.
 *
 * @param {Buffer} zipBuffer - Complete .xlsx file binary buffer.
 * @returns {Map<string, Buffer>} Map of internal archive paths to uncompressed file buffers.
 */
function unzipEntries(zipBuffer) {
  const entries = new Map()
  let eocdOffset = -1

  for (let i = zipBuffer.length - 22; i >= Math.max(0, zipBuffer.length - 65557); i--) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset === -1) return entries

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10)
  let cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16)

  for (let idx = 0; idx < totalEntries && cdOffset + 46 <= zipBuffer.length; idx++) {
    if (zipBuffer.readUInt32LE(cdOffset) !== 0x02014b50) break

    const method = zipBuffer.readUInt16LE(cdOffset + 10)
    const compressedSize = zipBuffer.readUInt32LE(cdOffset + 20)
    const nameLen = zipBuffer.readUInt16LE(cdOffset + 28)
    const extraLen = zipBuffer.readUInt16LE(cdOffset + 30)
    const commentLen = zipBuffer.readUInt16LE(cdOffset + 32)
    const localHeaderOffset = zipBuffer.readUInt32LE(cdOffset + 42)
    const entryName = zipBuffer.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8')

    cdOffset += 46 + nameLen + extraLen + commentLen

    if (localHeaderOffset + 30 > zipBuffer.length) continue
    const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26)
    const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const compressedData = zipBuffer.subarray(dataStart, dataStart + compressedSize)

    if (method === 0) {
      entries.set(entryName, compressedData)
    } else if (method === 8) {
      entries.set(entryName, zlib.inflateRawSync(compressedData))
    }
  }

  return entries
}

/**
 * Converts an Excel column letters reference (e.g. "A", "C", "AA") into a 0-based column index.
 *
 * @param {string} cellRef - Cell coordinate string (e.g. "C12").
 * @returns {number} Zero-based column index.
 */
function columnLettersToIndex(cellRef) {
  const letters = String(cellRef || '').replace(/[^A-Za-z]/g, '').toUpperCase()
  let index = 0
  for (let i = 0; i < letters.length; i++) {
    index = index * 26 + (letters.charCodeAt(i) - 64)
  }
  return Math.max(0, index - 1)
}

/**
 * Extracts plain text from an XML text node (supports primitive strings and #text objects).
 *
 * @param {unknown} node - Parsed XML text element.
 * @returns {string} Extracted string.
 */
function readXmlText(node) {
  if (node === null || node === undefined) return ''
  if (typeof node === 'object') {
    return String(Reflect.get(node, '#text') ?? '')
  }
  return String(node)
}

/**
 * Parses xl/sharedStrings.xml into an indexed array of strings.
 *
 * @param {Buffer|undefined} xmlBuffer - Shared strings XML buffer.
 * @returns {string[]} Shared strings lookup array.
 */
function parseSharedStrings(xmlBuffer) {
  if (!xmlBuffer) return []
  const parsed = xmlParser.parse(xmlBuffer.toString('utf8'))
  const items = parsed?.sst?.si || []

  return items.map((si) => {
    if (Array.isArray(si?.r)) {
      return si.r.map((run) => readXmlText(run?.t)).join('')
    }
    return readXmlText(si?.t)
  })
}
/**
 * Reads all rows from the first worksheet of an uploaded .xlsx file inside the uploads directory.
 *
 * @param {string} filePath - Filesystem path to the uploaded temporary .xlsx file.
 * @returns {Promise<string[][]>} 2D array of worksheet cell values.
 */
async function readWorkbookRows(filePath) {
  if (!filePath || typeof filePath !== 'string') {
    throw new Error('Invalid upload file path')
  }

  const resolvedPath = path.resolve(filePath)
  if (!resolvedPath.startsWith(`${UPLOAD_ROOT_DIR}${path.sep}`)) {
    throw new Error('Access denied: uploaded file path escapes upload directory')
  }

  const fileBuffer = await fs.readFile(resolvedPath)
  const zipEntries = unzipEntries(fileBuffer)
  const sharedStrings = parseSharedStrings(zipEntries.get('xl/sharedStrings.xml'))

  const sheetEntryName = [...zipEntries.keys()]
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .at(0)

  if (!sheetEntryName) return []

  const sheetXml = zipEntries.get(sheetEntryName).toString('utf8')
  const parsed = xmlParser.parse(sheetXml)
  const xmlRows = parsed?.worksheet?.sheetData?.row || []

  return xmlRows.map((xmlRow) => {
    const rowCells = []
    const cells = xmlRow?.c || []

    for (const cell of cells) {
      const colIdx = columnLettersToIndex(cell['@_r'])
      const cellType = cell['@_t']
      let value = ''

      if (cellType === 's') {
        const strIdx = Number(readXmlText(cell.v))
        value = sharedStrings.at(strIdx) ?? ''
      } else if (cellType === 'inlineStr') {
        if (Array.isArray(cell.is?.r)) {
          value = cell.is.r.map((run) => readXmlText(run?.t)).join('')
        } else {
          value = readXmlText(cell.is?.t)
        }
      } else {
        value = readXmlText(cell.v)
      }

      rowCells[colIdx] = value
    }

    return rowCells
  })
}

/**
 * Finds the header row and column indices for Button #, Number, and Label (supports EN and legacy RU headers).
 *
 * @param {string[][]} rows - 2D array of worksheet cell values.
 * @returns {{ headerRowIndex: number, button: number, number: number, label: number } | null} Detected column map or null.
 */
function detectColumns(rows) {
  const maxScanRows = Math.min(rows.length, 5)

  for (let rowIdx = 0; rowIdx < maxScanRows; rowIdx++) {
    const candidateRow = Array.isArray(rows.at(rowIdx)) ? rows.at(rowIdx) : []
    const normalized = candidateRow.map((cell) => String(cell ?? '').trim().toLowerCase())

    const button = normalized.findIndex((text) => HEADER_ALIASES.button.some((alias) => text.includes(alias)))
    const number = normalized.findIndex((text) => HEADER_ALIASES.number.some((alias) => text.includes(alias)))
    const label = normalized.findIndex((text) => HEADER_ALIASES.label.some((alias) => text.includes(alias)))

    if (button !== -1 && number !== -1 && label !== -1) {
      return { headerRowIndex: rowIdx, button, number, label }
    }
  }

  return null
}

/**
 * Parses an uploaded Excel (.xlsx) workbook and extracts BLF button rows
 * by locating the 'Button #', 'Number', and 'Label' columns.
 *
 * @param {string} filePath - Filesystem path to the uploaded temporary .xlsx file.
 * @returns {Promise<Array<{fileIndex: string, blfDest: string, label: string, asciiLabel: string}>>} Normalized BLF button entries.
 */
export async function parseXlsx(filePath) {
  const rows = await readWorkbookRows(filePath)

  if (!Array.isArray(rows) || rows.length < 1) {
    logger.warn('Uploaded Excel workbook contains no rows', { filePath })
    return []
  }

  const colIndex = detectColumns(rows)
  if (!colIndex) {
    logger.warn('Required header columns not found in uploaded Excel file', {
      filePath,
      detectedFirstRow: rows.at(0),
    })
    return []
  }

  return rows
    .slice(colIndex.headerRowIndex + 1)
    .map((row) => {
      const safeRow = Array.isArray(row) ? row : []
      const fileIndex = String(safeRow.at(colIndex.button) ?? '').trim()
      const rawNumber = String(safeRow.at(colIndex.number) ?? '').trim()
      const label = String(safeRow.at(colIndex.label) ?? '')
        .trim()
        .substring(0, 29)

      let destination = rawNumber
      if (destination && !destination.includes('@')) {
        destination = destination.replace(/[^\d#+,]/g, '')
      }

      return {
        fileIndex,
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
