'use strict';

const zlib = require('node:zlib');

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const UTF8_FLAG = 0x0800;

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < CRC_TABLE.length; i++) {
  let value = i;
  for (let bit = 0; bit < 8; bit++) {
    value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
  }
  CRC_TABLE[i] = value >>> 0;
}

function crc32(input) {
  const data = Buffer.isBuffer(input) ? input : Buffer.from(input);
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function asBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value === undefined || value === null) return Buffer.alloc(0);
  return Buffer.from(String(value));
}

function writeHeader(buffer, offset, signature, values) {
  buffer.writeUInt32LE(signature, offset);
  let cursor = offset + 4;
  for (const [size, value] of values) {
    if (size === 2) buffer.writeUInt16LE(value, cursor);
    else buffer.writeUInt32LE(value, cursor);
    cursor += size;
  }
}

/**
 * Build a small, standards-shaped ZIP without external dependencies.
 *
 * Size, offset, signature and name-length overrides intentionally make it
 * possible to forge hostile central/local headers for the security tests.
 */
function createZip(entries, options = {}) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const name = asBuffer(entry.name);
    const data = asBuffer(entry.data);
    const method = entry.method === undefined ? 0 : entry.method;
    const compressedData = entry.compressedData === undefined
      ? (method === 8 ? zlib.deflateRawSync(data, { level: entry.level === undefined ? 6 : entry.level }) : data)
      : asBuffer(entry.compressedData);
    const compressedSize = entry.compressedSize === undefined ? compressedData.length : entry.compressedSize;
    const uncompressedSize = entry.uncompressedSize === undefined ? data.length : entry.uncompressedSize;
    const checksum = entry.crc32 === undefined ? crc32(data) : entry.crc32;
    const flags = entry.flags === undefined ? UTF8_FLAG : entry.flags;
    const localName = entry.localName === undefined ? name : asBuffer(entry.localName);
    const localExtra = entry.localExtra === undefined ? Buffer.alloc(0) : asBuffer(entry.localExtra);
    const centralName = entry.centralName === undefined ? name : asBuffer(entry.centralName);
    const centralExtra = entry.centralExtra === undefined ? Buffer.alloc(0) : asBuffer(entry.centralExtra);
    const centralComment = entry.comment === undefined ? Buffer.alloc(0) : asBuffer(entry.comment);
    const localOffset = offset;

    const local = Buffer.alloc(30);
    writeHeader(local, 0, entry.localSignature === undefined ? SIG_LOCAL : entry.localSignature, [
      [2, 20],
      [2, flags],
      [2, method],
      [2, 0],
      [2, 0],
      [4, checksum],
      [4, entry.localCompressedSize === undefined ? compressedSize : entry.localCompressedSize],
      [4, entry.localUncompressedSize === undefined ? uncompressedSize : entry.localUncompressedSize],
      [2, entry.localNameLength === undefined ? localName.length : entry.localNameLength],
      [2, entry.localExtraLength === undefined ? localExtra.length : entry.localExtraLength],
    ]);
    localParts.push(local, localName, localExtra, compressedData);

    const mode = entry.mode === undefined ? 0o100644 : entry.mode;
    const externalAttrs = entry.externalAttrs === undefined ? ((mode << 16) >>> 0) : entry.externalAttrs;
    const central = Buffer.alloc(46);
    writeHeader(central, 0, entry.centralSignature === undefined ? SIG_CENTRAL : entry.centralSignature, [
      [2, (3 << 8) | 20],
      [2, 20],
      [2, flags],
      [2, method],
      [2, 0],
      [2, 0],
      [4, checksum],
      [4, compressedSize],
      [4, uncompressedSize],
      [2, centralName.length],
      [2, centralExtra.length],
      [2, centralComment.length],
      [2, 0],
      [2, 0],
      [4, externalAttrs],
      [4, entry.localOffset === undefined ? localOffset : entry.localOffset],
    ]);
    centralParts.push(central, centralName, centralExtra, centralComment);

    offset += local.length + localName.length + localExtra.length + compressedData.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const centralOffset = offset;
  const centralSize = centralDirectory.length;
  const comment = asBuffer(options.comment);
  const eocd = Buffer.alloc(22);
  writeHeader(eocd, 0, options.eocdSignature === undefined ? SIG_EOCD : options.eocdSignature, [
    [2, 0],
    [2, 0],
    [2, options.entryCount === undefined ? entries.length : options.entryCount],
    [2, options.entryCount === undefined ? entries.length : options.entryCount],
    [4, options.centralSize === undefined ? centralSize : options.centralSize],
    [4, options.centralOffset === undefined ? centralOffset : options.centralOffset],
    [2, comment.length],
  ]);

  return Buffer.concat([...localParts, centralDirectory, eocd, comment]);
}

function createCrx(zip, options = {}) {
  const payload = Buffer.isBuffer(zip) ? zip : Buffer.from(zip);
  const version = options.version === undefined ? 3 : options.version;
  const header = Buffer.alloc(version === 2 ? 16 : 12);
  header.write('Cr24', 0, 'latin1');
  header.writeUInt32LE(version, 4);

  if (version === 3) {
    const crxHeader = asBuffer(options.header);
    header.writeUInt32LE(crxHeader.length, 8);
    return Buffer.concat([header, crxHeader, payload]);
  }

  if (version === 2) {
    const publicKey = asBuffer(options.publicKey);
    const signature = asBuffer(options.signature);
    header.writeUInt32LE(publicKey.length, 8);
    header.writeUInt32LE(signature.length, 12);
    return Buffer.concat([header, publicKey, signature, payload]);
  }

  return Buffer.concat([header, payload]);
}

module.exports = {
  SIG_LOCAL,
  SIG_CENTRAL,
  SIG_EOCD,
  crc32,
  createZip,
  createCrx,
};
