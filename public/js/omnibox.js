// public/js/omnibox.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import { initSuggest } from './suggest.js'

/**
 * Extracts a valid Cisco SEP device name from an uploaded .xlsx filename if present.
 *
 * @param {string} fileName - Original name of the selected Excel file.
 * @returns {string} Uppercase SEP device name or empty string if not detected.
 */
function extractSepFromFileName(fileName) {
  const match = String(fileName || '').match(/\b(SEP[0-9A-Fa-f]{12})\b/i)
  return match ? match.at(1).toUpperCase() : ''
}

/**
 * Initializes the unified command bar (search mode <-> Excel import mode with Drag & Drop).
 *
 * @returns {{ openImportForDevice: (deviceName: string) => void }} Public API for external triggers.
 */
export function initOmnibox() {
  const omniboxZone = document.getElementById('omniboxZone')
  const omniboxHost = document.getElementById('omniboxHost')
  const searchForm = document.getElementById('searchForm')
  const uploadForm = document.getElementById('uploadForm')
  const uploadHostHidden = document.getElementById('uploadHostHidden')
  const cancelUploadBtn = document.getElementById('cancelUploadBtn')
  const xlsxInput = document.getElementById('xlsxFile')
  const selectedFileName = document.getElementById('selectedFileName')
  const detectedDeviceBadge = document.getElementById('detectedDeviceBadge')
  const manualPhoneWrapper = document.getElementById('manualPhoneWrapper')
  const phoneNameInput = document.getElementById('phoneName')

  let presetPhoneName = ''

  const suggestApi = initSuggest({
    container: omniboxZone,
    hostSelect: omniboxHost,
    searchForm,
    patternInput: document.getElementById('pattern'),
    partitionInput: document.getElementById('partitionInput'),
    dropdown: document.getElementById('suggestDropdown'),
  })

  /**
   * Switches the omnibox into Excel Import mode for the selected File object.
   *
   * @param {File} file - Selected .xlsx File object.
   * @returns {void}
   */
  function activateUploadMode(file) {
    if (!file || !uploadForm || !searchForm) return
    suggestApi.hide()

    if (uploadHostHidden && omniboxHost) {
      uploadHostHidden.value = omniboxHost.value
    }

    if (selectedFileName) {
      selectedFileName.textContent = file.name
    }

    const detectedSep = presetPhoneName || extractSepFromFileName(file.name)
    if (detectedSep) {
      if (phoneNameInput) phoneNameInput.value = detectedSep
      if (detectedDeviceBadge) {
        detectedDeviceBadge.textContent = detectedSep
        detectedDeviceBadge.classList.remove('hidden')
      }
      if (manualPhoneWrapper) manualPhoneWrapper.classList.add('hidden')
    } else {
      if (phoneNameInput) phoneNameInput.value = ''
      if (detectedDeviceBadge) detectedDeviceBadge.classList.add('hidden')
      if (manualPhoneWrapper) manualPhoneWrapper.classList.remove('hidden')
    }

    searchForm.classList.add('hidden')
    uploadForm.classList.remove('hidden')
    uploadForm.classList.add('flex')

    if (!detectedSep && phoneNameInput) {
      phoneNameInput.focus()
    }
  }

  /**
   * Resets the omnibox back to Line Search mode.
   *
   * @returns {void}
   */
  function resetToSearchMode() {
    presetPhoneName = ''
    if (xlsxInput) xlsxInput.value = ''
    if (phoneNameInput) phoneNameInput.value = ''
    if (uploadForm) {
      uploadForm.classList.add('hidden')
      uploadForm.classList.remove('flex')
    }
    if (searchForm) {
      searchForm.classList.remove('hidden')
    }
  }

  if (xlsxInput) {
    xlsxInput.addEventListener('change', () => {
      const file = xlsxInput.files?.item(0)
      if (file) activateUploadMode(file)
    })
  }

  if (cancelUploadBtn) {
    cancelUploadBtn.addEventListener('click', resetToSearchMode)
  }

  if (omniboxZone && xlsxInput) {
    omniboxZone.addEventListener('dragover', (event) => {
      event.preventDefault()
      omniboxZone.classList.add('ring-2', 'ring-emerald-500/50')
    })

    omniboxZone.addEventListener('dragleave', () => {
      omniboxZone.classList.remove('ring-2', 'ring-emerald-500/50')
    })

    omniboxZone.addEventListener('drop', (event) => {
      event.preventDefault()
      omniboxZone.classList.remove('ring-2', 'ring-emerald-500/50')
      const file = event.dataTransfer?.files?.item(0)
      if (file && file.name.toLowerCase().endsWith('.xlsx')) {
        const dt = new DataTransfer()
        dt.items.add(file)
        xlsxInput.files = dt.files
        activateUploadMode(file)
      }
    })
  }

  return {
    openImportForDevice(deviceName) {
      if (!xlsxInput) return
      presetPhoneName = String(deviceName || '')
        .trim()
        .toUpperCase()
      xlsxInput.click()
    },
  }
}
