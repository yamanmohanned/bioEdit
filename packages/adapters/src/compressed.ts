import { gunzipSync, gzipSync } from 'node:zlib';

/**
 * Compressed FASTQ: the gzip container, with Node's own zlib (no extra dependency). A compressed file is read whole, expanded with a
 * hard limit on the size of the result (a small file must not be able to fill the memory), and every integrity check of the format
 * is kept: the checksum and the length stored at the end of each member, and a file that ends too early is refused, never read as
 * far as it goes. A file made of several members (several gzip files joined, which `gzip -d` reads as one) is read as one text.
 * Zero bytes after the last member are padding that gzip allows and are ignored; any other bytes after it are refused.
 */
export class GzipError extends Error {
  constructor(message: string, readonly tooLarge: boolean = false) { super(message); this.name = 'GzipError'; }
}

/** The three bytes every gzip member starts with: the identification bytes and the "deflate" method. */
export function isGzip(bytes: Buffer): boolean {
  return bytes.length >= 3 && bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 0x08;
}

/** True when the name says the content is gzip-compressed (`reads.fastq.gz`). */
export function hasGzipName(path: string): boolean {
  return /\.gz$/i.test(path);
}

/** The text a gzip file holds. Fails closed on a damaged, truncated or oversized file. */
export function gunzipChecked(bytes: Buffer, maxBytes: number): Buffer {
  if (!isGzip(bytes)) throw new GzipError('The file does not start like a gzip file.');
  try {
    return gunzipSync(bytes, { maxOutputLength: maxBytes });
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === 'ERR_BUFFER_TOO_LARGE') {
      throw new GzipError(`The compressed file expands to more than ${Math.round(maxBytes / (1024 * 1024))} MB. It was not read.`, true);
    }
    if (code === 'Z_BUF_ERROR') throw new GzipError('The compressed file ends too early. It is incomplete or damaged.');
    if (code === 'Z_DATA_ERROR') {
      const m = e instanceof Error ? e.message : '';
      throw new GzipError(/check/.test(m) && /data|length/.test(m) ? 'The compressed data do not match their checksum. The file is damaged.' : 'The compressed file is damaged or has data after its end that is not part of it.');
    }
    throw new GzipError('The compressed file cannot be read.');
  }
}

/** Compress text into one gzip member. */
export function gzipBytes(data: Buffer): Buffer {
  return gzipSync(data, { level: 6 });
}

/** The bytes to write to a file of this name: gzip when it ends in `.gz`, the text as it is otherwise. */
export function encodeForName(text: Buffer, path: string): Buffer {
  return hasGzipName(path) ? gzipBytes(text) : text;
}

/** The text a file of this name holds, given the bytes read from it (expanded when it ends in `.gz`). */
export function decodeForName(file: Buffer, path: string, maxBytes: number): Buffer {
  return hasGzipName(path) ? gunzipChecked(file, maxBytes) : file;
}
