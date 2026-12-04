export class BinaryReadError extends Error {
  readonly code: "CAD_BINARY_TRUNCATED";
  readonly offset: number;
  readonly requested: number;
  readonly available: number;
}
export class BinaryCursor {
  constructor(input: ArrayBuffer | ArrayBufferView);
  readonly offset: number;
  readonly byteLength: number;
  readonly remaining: number;
  readUint8(): number;
  readInt16LE(): number;
  readUint16LE(): number;
  readInt32LE(): number;
  readUint32LE(): number;
  readBigInt64LE(): bigint;
  readFloat64LE(): number;
  /** Returns a view over the input buffer; copy it if it must outlive the source. */
  readBytes(length: number): Uint8Array;
  /** Returns raw payload bytes; the 1-byte encoding is intentionally not guessed. */
  readMfcStringBytes(options?: { maxCharacters?: number }): {
    characterCount: number;
    characterWidth: 1 | 2;
    bytes: Uint8Array;
  };
  skip(length: number): number;
}
