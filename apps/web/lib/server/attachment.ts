/**
 * Content-Disposition for a download. encodeURIComponent leaves ' ( ) and * as they are, which this header form does
 * not allow: a browser then ignores the name and saves "file", with no ending.
 */
export function attachment(fileName: string): string {
  const encoded = encodeURIComponent(fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `attachment; filename*=UTF-8''${encoded}`
}
