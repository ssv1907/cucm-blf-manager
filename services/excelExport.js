// services/excelExport.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import xl from 'excel4node'

/**
 * Generates an Excel (.xlsx) workbook buffer containing a phone's Busy Lamp Field (BLF)
 * and Speed Dial button layout with merged vertical headers for Phone and KEM screens.
 *
 * @param {Object} phoneInfo - Device button configuration returned by getDeviceButtons().
 * @param {Array<Object>} phoneInfo.buttons - Ordered list of physical button descriptors.
 * @returns {Promise<Buffer>} Generated Excel file binary buffer.
 */
export async function createExcelBuffer(phoneInfo) {
  const wb = new xl.Workbook()
  const ws = wb.addWorksheet('BLF Buttons')

  // Configure column widths
  ws.column(1).setWidth(10) // Device (Phone / Module)
  ws.column(2).setWidth(10) // Screen
  ws.column(3).setWidth(12) // Button number
  ws.column(4).setWidth(18) // Destination number
  ws.column(5).setWidth(30) // Label / description

  const exportData = phoneInfo.buttons.filter((btn) => {
    const featureLower = String(btn.feature || '').toLowerCase()
    return featureLower.includes('busy lamp field') || featureLower.includes('speed dial')
  })

  // Header row styling
  const headerStyle = wb.createStyle({
    font: { bold: true },
    fill: { type: 'pattern', patternType: 'solid', fgColor: '#DEEAF6' },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: {
      top: { style: 'medium', color: '#000000' },
      bottom: { style: 'medium', color: '#000000' },
      left: { style: 'thin', color: '#000000' },
      right: { style: 'thin', color: '#000000' },
    },
  })

  // Populate header row (row 1)
  ws.cell(1, 1, 1, 2, true).string('Device').style(headerStyle)
  ws.cell(1, 3).string('Button #').style(headerStyle)
  ws.cell(1, 4).string('Number').style(headerStyle)
  ws.cell(1, 5).string('Label').style(headerStyle)

  const totalRows = exportData.length
  if (totalRows === 0) {
    return await wb.writeToBuffer()
  }

  // Write button rows and apply row border rules
  exportData.forEach((item, idx) => {
    const rowNum = idx + 2
    const isLastRow = idx === totalRows - 1
    const prevItem = idx > 0 ? exportData.at(idx - 1) : null

    const isSecondScreen = item.screenNumber === 2 || item.screen === 'Экран 2'
    const wasSecondScreen = Boolean(prevItem && (prevItem.screenNumber === 2 || prevItem.screen === 'Экран 2'))

    const isNewDevice = !prevItem || prevItem.location !== item.location
    const isNewScreen = !isNewDevice && isSecondScreen && !wasSecondScreen

    const topBorder = isNewDevice ? 'medium' : isNewScreen ? 'dashed' : 'thin'
    const bottomBorder = isLastRow ? 'medium' : 'thin'

    const baseDataBorder = {
      top: { style: topBorder, color: '#000000' },
      bottom: { style: bottomBorder, color: '#000000' },
      left: { style: 'thin', color: '#000000' },
      right: { style: 'thin', color: '#000000' },
    }

    const centerStyle = wb.createStyle({
      alignment: { horizontal: 'center', vertical: 'center' },
      border: baseDataBorder,
    })

    const textNumberStyle = wb.createStyle({
      numberFormat: '@',
      alignment: { horizontal: 'center', vertical: 'center' },
      border: baseDataBorder,
    })

    const leftStyle = wb.createStyle({
      alignment: { horizontal: 'left', vertical: 'center' },
      border: baseDataBorder,
    })

    ws.cell(rowNum, 3).string(String(item.localIndex)).style(centerStyle)
    ws.cell(rowNum, 4)
      .string(String(item.details?.destination || ''))
      .style(textNumberStyle)
    ws.cell(rowNum, 5)
      .string(String(item.details?.label || ''))
      .style(leftStyle)
  })
  // Merge columns 1 and 2 (Device and Screen) with vertical rotated labels
  let startIdx = 0
  while (startIdx < totalRows) {
    const firstItem = exportData.at(startIdx)
    const currentLoc = firstItem.location
    const isPhoneBlock = firstItem.locationKind ? firstItem.locationKind === 'phone' : currentLoc.toLowerCase() === 'телефон' || currentLoc.toLowerCase() === 'phone'

    let endIdx = startIdx

    while (endIdx + 1 < totalRows && exportData.at(endIdx + 1).location === currentLoc) {
      endIdx++
    }

    const startRow = startIdx + 2
    const endRow = endIdx + 2
    const isLastBlock = endIdx === totalRows - 1

    const mergedVerticalStyle = wb.createStyle({
      alignment: { horizontal: 'center', vertical: 'center', textRotation: 90 },
      border: {
        top: { style: 'medium', color: '#000000' },
        bottom: { style: isLastBlock ? 'medium' : 'thin', color: '#000000' },
        left: { style: 'thin', color: '#000000' },
        right: { style: 'thin', color: '#000000' },
      },
    })

    if (isPhoneBlock) {
      // Merge columns 1 and 2 across the entire base phone section
      ws.cell(startRow, 1, endRow, 2, true).string('PHONE').style(mergedVerticalStyle)
    } else {
      // For KEM panels: column 1 holds module name, column 2 holds Screen 1 / Screen 2
      ws.cell(startRow, 1, endRow, 1, true).string(currentLoc).style(mergedVerticalStyle)

      let screenStart = startIdx
      while (screenStart <= endIdx) {
        const firstScreenItem = exportData.at(screenStart)
        const currentScreen = firstScreenItem.screen
        const isSecondScreen = firstScreenItem.screenNumber === 2 || currentScreen === 'Экран 2'
        let screenEnd = screenStart

        while (screenEnd + 1 <= endIdx && exportData.at(screenEnd + 1).screen === currentScreen) {
          screenEnd++
        }

        const sStartRow = screenStart + 2
        const sEndRow = screenEnd + 2
        const isLastScreenInBlock = screenEnd === endIdx

        const screenStyle = wb.createStyle({
          alignment: { horizontal: 'center', vertical: 'center', textRotation: 90 },
          border: {
            top: { style: isSecondScreen ? 'dashed' : 'medium', color: '#000000' },
            bottom: { style: isLastBlock && isLastScreenInBlock ? 'medium' : 'thin', color: '#000000' },
            left: { style: 'thin', color: '#000000' },
            right: { style: 'thin', color: '#000000' },
          },
        })

        ws.cell(sStartRow, 2, sEndRow, 2, true).string(currentScreen).style(screenStyle)
        screenStart = screenEnd + 1
      }
    }

    startIdx = endIdx + 1
  }

  return await wb.writeToBuffer()
}
