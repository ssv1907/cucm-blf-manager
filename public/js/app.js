// public/js/app.js
// Copyright 2026 Sergey Sergeev
// SPDX-License-Identifier: Apache-2.0

import { initOmnibox } from './omnibox.js'
import { initBlfEditor } from './blfEditor.js'

/**
 * Smoothly fades out and removes an alert banner from the DOM.
 *
 * @param {HTMLElement} banner - Alert container with [data-alert-banner].
 * @returns {void}
 */
function dismissAlertBanner(banner) {
  if (!banner || banner.dataset.dismissing === 'true') return
  banner.dataset.dismissing = 'true'
  banner.classList.add('opacity-0')
  setTimeout(() => banner.remove(), 500)
}

document.addEventListener('DOMContentLoaded', () => {
  const themeToggle = document.getElementById('themeToggle')
  if (themeToggle) {
    themeToggle.addEventListener('click', () => {
      const isDark = document.documentElement.classList.toggle('dark')
      localStorage.setItem('theme', isDark ? 'dark' : 'light')
    })
  }

  // Auto-dismiss success banners and support manual close button
  document.querySelectorAll('[data-alert-banner]').forEach((banner) => {
    const delay = Number(banner.getAttribute('data-auto-dismiss') || 0)
    if (delay > 0) {
      setTimeout(() => dismissAlertBanner(banner), delay)
    }

    const closeBtn = banner.querySelector('[data-dismiss-alert]')
    if (closeBtn) {
      closeBtn.addEventListener('click', () => dismissAlertBanner(banner))
    }
  })

  const omniboxApi = initOmnibox()
  initBlfEditor(omniboxApi)
})
