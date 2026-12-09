/** UTF-8 byte length, identical to TextEncoder including unpaired surrogates.
 * Pure ECMAScript; works in native App service engines without browser globals.
 */
export function utf8ByteLength(value: string): number {
  let bytes = 0
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i)
    if (c <= 0x7f) bytes += 1
    else if (c <= 0x7ff) bytes += 2
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < value.length
      && value.charCodeAt(i + 1) >= 0xdc00 && value.charCodeAt(i + 1) <= 0xdfff) {
      bytes += 4
      i++
    } else bytes += 3
  }
  return bytes
}
