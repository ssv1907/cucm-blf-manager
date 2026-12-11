// public/js/blfDragDrop.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import { markEditorDirty, swapBlfRows } from './blfSort.js'

const ACTIVE_EDIT_CLASSES = ['bg-amber-50', 'dark:bg-amber-500/15', 'border-amber-400', 'dark:border-amber-500', 'ring-2', 'ring-amber-400/30', 'cursor-text']

/**
 * Enables editing on a BLF input field on double-click and highlights it visually.
 *
 * @param {HTMLInputElement} input - Target BLF input element.
 * @returns {void}
 */
function enableCellEdit(input) {
  if (!input || !input.hasAttribute('readonly')) return
  input.dataset.prevValue = input.value
  input.removeAttribute('readonly')
  input.classList.remove('bg-transparent', 'border-transparent', 'cursor-pointer')
  input.classList.add(...ACTIVE_EDIT_CLASSES)
  input.focus()
  input.select()
}

/**
 * Locks a BLF input back to readonly mode and restores default appearance.
 *
 * @param {HTMLInputElement} input - Target BLF input element.
 * @returns {void}
 */
function disableCellEdit(input) {
  if (!input || input.hasAttribute('readonly')) return
  input.setAttribute('readonly', 'true')
  input.classList.remove(...ACTIVE_EDIT_CLASSES)
  input.classList.add('bg-transparent', 'border-transparent', 'cursor-pointer')

  if (input.dataset.prevValue !== undefined && input.value !== input.dataset.prevValue) {
    const editorRoot = input.closest('[data-blf-editor]')
    if (editorRoot) markEditorDirty(editorRoot)
  }
}

/**
 * Initializes double-click cell editing and row drag-and-drop swapping strictly for BLF rows.
 *
 * @returns {void}
 */
export function initBlfCellInteractions() {
  let draggedRow = null

  document.addEventListener('dblclick', (event) => {
    const input = event.target.closest('[data-blf-input]')
    if (input) enableCellEdit(input)
  })

  document.addEventListener('focusout', (event) => {
    const input = event.target.closest('[data-blf-input]')
    if (input) disableCellEdit(input)
  })

  document.addEventListener('keydown', (event) => {
    const input = event.target.closest('[data-blf-input]')
    if (!input || input.hasAttribute('readonly')) return

    if (event.key === 'Enter') {
      event.preventDefault()
      disableCellEdit(input)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      if (input.dataset.prevValue !== undefined) {
        input.value = input.dataset.prevValue
      }
      disableCellEdit(input)
    }
  })

  document.addEventListener('input', (event) => {
    const input = event.target.closest('[data-blf-input]')
    if (!input || input.hasAttribute('readonly')) return
    const editorRoot = input.closest('[data-blf-editor]')
    if (editorRoot) markEditorDirty(editorRoot)
  })

  document.addEventListener('dragstart', (event) => {
    const row = event.target.closest('[data-blf-row]')
    if (!row) return
    draggedRow = row
    row.classList.add('opacity-50')
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move'
    }
  })

  document.addEventListener('dragover', (event) => {
    const targetRow = event.target.closest('[data-blf-row]')
    if (!targetRow || !draggedRow || targetRow === draggedRow) return
    event.preventDefault()
    targetRow.classList.add('bg-indigo-100/70', 'dark:bg-indigo-500/20')
  })

  document.addEventListener('dragleave', (event) => {
    const targetRow = event.target.closest('[data-blf-row]')
    if (!targetRow) return
    targetRow.classList.remove('bg-indigo-100/70', 'dark:bg-indigo-500/20')
  })

  document.addEventListener('drop', (event) => {
    const targetRow = event.target.closest('[data-blf-row]')
    if (!targetRow || !draggedRow || targetRow === draggedRow) return
    event.preventDefault()
    targetRow.classList.remove('bg-indigo-100/70', 'dark:bg-indigo-500/20')

    const editorA = draggedRow.closest('[data-blf-editor]')
    const editorB = targetRow.closest('[data-blf-editor]')
    if (editorA && editorA === editorB) {
      swapBlfRows(draggedRow, targetRow)
      markEditorDirty(editorA)
    }
  })

  document.addEventListener('dragend', () => {
    if (draggedRow) {
      draggedRow.classList.remove('opacity-50')
      draggedRow = null
    }
    document.querySelectorAll('[data-blf-row]').forEach((row) => {
      row.classList.remove('bg-indigo-100/70', 'dark:bg-indigo-500/20')
    })
  })
}
