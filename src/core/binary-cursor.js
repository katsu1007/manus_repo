/** A bounds-checked little-endian cursor for binary CAD readers. */
export class BinaryReadError extends Error {
  constructor(code, offset, requested, available) {
    super(`Binary input ended at byte ${offset}; requested ${requested} byte(s), ${available} available.`);
    this.name = 'BinaryReadError';
    this.code = code;
    this.offset = offset;
    this.requested = requested;
    this.available = available;
  }
}

function toBytes(input) {
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new TypeError('Binary input must be an ArrayBuffer or an ArrayBuffer view');
}

function checkedLength(length, label = 'Byte count') {
  if (!Number.isSafeInteger(length) || length < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer`);
  }
  return length;
}

/**
 * Reads little-endian fields without allocating based on untrusted lengths.
 * `readBytes` returns a view over the original input; callers must copy if needed.
 */
export class BinaryCursor {
  #bytes;
  #view;
  #offset = 0;

  constructor(input) {
    this.#bytes = toBytes(input);
    this.#view = new DataView(this.#bytes.buffer, this.#bytes.byteOffset, this.#bytes.byteLength);
  }

  get offset() { return this.#offset; }
  get byteLength() { return this.#bytes.byteLength; }
  get remaining() { return this.#bytes.byteLength - this.#offset; }

  #require(length) {
    const requested = checkedLength(length);
    if (requested > this.remaining) {
      throw new BinaryReadError('CAD_BINARY_TRUNCATED', this.#offset, requested, this.remaining);
    }
    return requested;
  }

  readUint8() {
    this.#require(1);
    const value = this.#view.getUint8(this.#offset);
    this.#offset += 1;
    return value;
  }

  readInt16LE() {
    this.#require(2);
    const value = this.#view.getInt16(this.#offset, true);
    this.#offset += 2;
    return value;
  }

  readUint16LE() {
    this.#require(2);
    const value = this.#view.getUint16(this.#offset, true);
    this.#offset += 2;
    return value;
  }

  readInt32LE() {
    this.#require(4);
    const value = this.#view.getInt32(this.#offset, true);
    this.#offset += 4;
    return value;
  }

  readUint32LE() {
    this.#require(4);
    const value = this.#view.getUint32(this.#offset, true);
    this.#offset += 4;
    return value;
  }

  readBigInt64LE() {
    this.#require(8);
    const value = this.#view.getBigInt64(this.#offset, true);
    this.#offset += 8;
    return value;
  }

  readFloat64LE() {
    this.#require(8);
    const value = this.#view.getFloat64(this.#offset, true);
    this.#offset += 8;
    return value;
  }

  readBytes(length) {
    const count = this.#require(length);
    const start = this.#offset;
    this.#offset += count;
    return this.#bytes.subarray(start, this.#offset);
  }

  /**
   * Reads an MFC CArchive CString payload but does not decode its bytes.
   * maxCharacters prevents untrusted length prefixes from requesting large buffers.
   */
  readMfcStringBytes({ maxCharacters = 1_000_000 } = {}) {
    checkedLength(maxCharacters, 'Maximum character count');
    let characterWidth = 1;
    let characterCount = this.readUint8();

    if (characterCount === 0xff) {
      let extended = this.readUint16LE();
      if (extended === 0xfffe) {
        characterWidth = 2;
        characterCount = this.readUint8();
        if (characterCount === 0xff) extended = this.readUint16LE();
        else extended = null;
      }
      if (extended !== null) {
        if (extended < 0xffff) characterCount = extended;
        else {
          const longLength = this.readUint32LE();
          if (longLength < 0xffffffff) characterCount = longLength;
          else {
            this.#require(8);
            const wideLength = this.#view.getBigUint64(this.#offset, true);
            this.#offset += 8;
            if (wideLength > BigInt(Number.MAX_SAFE_INTEGER)) {
              throw new RangeError('MFC CString length exceeds JavaScript safe integer range');
            }
            characterCount = Number(wideLength);
          }
        }
      }
    }

    if (characterCount > maxCharacters) {
      throw new RangeError(`MFC CString exceeds configured character limit (${maxCharacters})`);
    }
    const byteCount = characterCount * characterWidth;
    if (!Number.isSafeInteger(byteCount)) throw new RangeError('MFC CString byte length exceeds JavaScript safe integer range');
    return {
      characterCount,
      characterWidth,
      bytes: this.readBytes(byteCount)
    };
  }

  skip(length) {
    const count = this.#require(length);
    this.#offset += count;
    return this.#offset;
  }
}
