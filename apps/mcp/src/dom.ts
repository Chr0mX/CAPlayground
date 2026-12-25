/**
 * The web app reads and writes .caml with the browser's DOM (DOMParser, XMLSerializer, document), and JSZip reads a
 * Blob through FileReader. This process is separate from the web server, so putting stand-ins on globalThis affects
 * nothing else. Import this module before anything from apps/web.
 */
import { JSDOM } from "jsdom"

const { window } = new JSDOM("")
const g = globalThis as Record<string, unknown>
g.document = window.document
g.DOMParser = window.DOMParser
g.XMLSerializer = window.XMLSerializer
g.Node = window.Node
g.Element = window.Element

/** Just what JSZip uses, reading Node's own Blob (jsdom's FileReader accepts only jsdom Blobs). */
class BlobReader {
  result: ArrayBuffer | null = null
  onload: ((e: { target: BlobReader }) => void) | null = null
  onerror: ((e: { target: BlobReader }) => void) | null = null
  error: unknown = null
  readAsArrayBuffer(blob: Blob) {
    blob.arrayBuffer().then(
      (buffer) => {
        this.result = buffer
        this.onload?.({ target: this })
      },
      (error) => {
        this.error = error
        this.onerror?.({ target: this })
      },
    )
  }
}
g.FileReader ??= BlobReader
