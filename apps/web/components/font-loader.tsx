"use client"

import { useEffect } from "react"

const HREF = "https://api.fontshare.com/v2/css?f[]=satoshi@400,500,700&display=swap"

/**
 * Loads the optional heading font after the page is interactive. On a network with no internet the request simply
 * fails and the system font stack from globals.css is used, with no render-blocking @import in front of the page.
 */
export function FontLoader() {
  useEffect(() => {
    if (document.querySelector(`link[data-cap-font]`)) return
    const link = document.createElement("link")
    link.rel = "stylesheet"
    link.href = HREF
    link.setAttribute("data-cap-font", "satoshi")
    link.onerror = () => link.remove()
    document.head.appendChild(link)
  }, [])
  return null
}
