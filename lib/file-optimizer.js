'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');

let _sharp = null;
function getSharp() {
  if (!_sharp) {
    _sharp = require('sharp');
    try {
      _sharp.concurrency(2);
      _sharp.cache({ memory: 50, files: 10, items: 50 });
    } catch (_) {}
  }
  return _sharp;
}

let _JSZip = null;
function getJSZip() {
  if (!_JSZip) _JSZip = require('jszip');
  return _JSZip;
}

let _PDFDocument = null;
function getPDFDocument() {
  if (!_PDFDocument) _PDFDocument = require('pdf-lib').PDFDocument;
  return _PDFDocument;
}

const gzipAsync = promisify(zlib.gzip);
const gunzipAsync = promisify(zlib.gunzip);

const DEFAULT_MAX_BYTES = 250 * 1024 * 1024;
const MIN_OPTIMIZE_IN_MEMORY_BYTES = 30 * 1024 * 1024;
const MAX_OPTIMIZE_IN_MEMORY_BYTES = 50 * 1024 * 1024;
const DEFAULT_OPTIMIZE_IN_MEMORY_BYTES = 40 * 1024 * 1024;

function getOptimizeMaxInMemoryBytes(overrideBytes = null) {
  if (Number.isFinite(overrideBytes) && overrideBytes > 0) {
    return Math.floor(overrideBytes);
  }
  const raw = Number(process.env.OPTIMIZE_MAX_IN_MEMORY_BYTES);
  if (Number.isFinite(raw) && raw > 0) {
    return Math.max(MIN_OPTIMIZE_IN_MEMORY_BYTES, Math.min(MAX_OPTIMIZE_IN_MEMORY_BYTES, Math.floor(raw)));
  }
  return DEFAULT_OPTIMIZE_IN_MEMORY_BYTES;
}

const OPTIMIZE_MAX_IN_MEMORY_BYTES = getOptimizeMaxInMemoryBytes();
const MIN_EMBEDDED_IMAGE_BYTES = 4096;
const MAX_CONCURRENT_OPTIMIZATIONS = 4;

// Simple async semaphore to prevent memory exhaustion under concurrent uploads
let activeOptimizations = 0;
const waitQueue = [];

function acquireSlot() {
  if (activeOptimizations < MAX_CONCURRENT_OPTIMIZATIONS) {
    activeOptimizations += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waitQueue.push(resolve);
  });
}

function releaseSlot() {
  activeOptimizations = Math.max(0, activeOptimizations - 1);
  if (waitQueue.length > 0 && activeOptimizations < MAX_CONCURRENT_OPTIMIZATIONS) {
    const next = waitQueue.shift();
    activeOptimizations += 1;
    next();
  }
}

async function withConcurrencyLimit(fn) {
  await acquireSlot();
  try {
    return await fn();
  } finally {
    releaseSlot();
  }
}

/**
 * Detect actual file format using magic bytes, falling back to extension/MIME for text/OOXML.
 */
function detectFileFormat(buffer, originalName = '', declaredMimeType = '') {
  const ext = path.extname(String(originalName || '')).toLowerCase();
  const mime = String(declaredMimeType || '').toLowerCase().split(';')[0].trim();

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { format: 'unknown', mimeType: mime || 'application/octet-stream', ext };
  }

  // PDF: %PDF-
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return { format: 'pdf', mimeType: 'application/pdf', ext: '.pdf' };
  }

  // JPEG: FF D8 FF
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { format: 'jpeg', mimeType: 'image/jpeg', ext: ext === '.jpeg' ? '.jpeg' : '.jpg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) {
    return { format: 'png', mimeType: 'image/png', ext: '.png' };
  }

  // GIF: GIF87a / GIF89a
  if (buffer.length >= 6 && (buffer.subarray(0, 6).toString('ascii') === 'GIF87a' || buffer.subarray(0, 6).toString('ascii') === 'GIF89a')) {
    return { format: 'gif', mimeType: 'image/gif', ext: '.gif' };
  }

  // WebP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { format: 'webp', mimeType: 'image/webp', ext: '.webp' };
  }

  // RAR: Rar!\x1A\x07
  if (
    buffer.length >= 6 &&
    buffer[0] === 0x52 && buffer[1] === 0x61 && buffer[2] === 0x72 && buffer[3] === 0x21 &&
    buffer[4] === 0x1a && buffer[5] === 0x07
  ) {
    return { format: 'rar', mimeType: 'application/vnd.rar', ext: '.rar' };
  }

  // GZIP: 1F 8B
  if (buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) {
    return { format: 'gzip', mimeType: 'application/gzip', ext: ext || '.gz' };
  }

  // ZIP / OOXML (DOCX, PPTX, XLSX): PK\x03\x04 or PK\x05\x06 or PK\x07\x08
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 && buffer[1] === 0x4b &&
    ((buffer[2] === 0x03 && buffer[3] === 0x04) || (buffer[2] === 0x05 && buffer[3] === 0x06) || (buffer[2] === 0x07 && buffer[3] === 0x08))
  ) {
    if (ext === '.docx' || mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      return { format: 'docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: '.docx' };
    }
    if (ext === '.pptx' || mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation') {
      return { format: 'pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ext: '.pptx' };
    }
    if (ext === '.xlsx' || mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
      return { format: 'xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: '.xlsx' };
    }
    // Check internal OOXML markers if extension was missing
    const headAscii = buffer.subarray(0, Math.min(buffer.length, 4096)).toString('latin1');
    if (headAscii.includes('word/')) {
      return { format: 'docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: '.docx' };
    }
    if (headAscii.includes('ppt/')) {
      return { format: 'pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ext: '.pptx' };
    }
    if (headAscii.includes('xl/')) {
      return { format: 'xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: '.xlsx' };
    }
    return { format: 'zip', mimeType: 'application/zip', ext: '.zip' };
  }

  // Executable magic bytes (ELF, PE/MZ, Mach-O)
  if (buffer.length >= 4) {
    if (buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) {
      return { format: 'executable', mimeType: 'application/x-elf', ext };
    }
    if (buffer[0] === 0x4d && buffer[1] === 0x5a) {
      return { format: 'executable', mimeType: 'application/x-msdownload', ext };
    }
    if (
      (buffer[0] === 0xfe && buffer[1] === 0xed && buffer[2] === 0xfa && (buffer[3] === 0xce || buffer[3] === 0xcf)) ||
      (buffer[0] === 0xcf && buffer[1] === 0xfa && buffer[2] === 0xed && buffer[3] === 0xfe)
    ) {
      return { format: 'executable', mimeType: 'application/x-mach-binary', ext };
    }
  }

  // Video containers (MP4 / MOV / WebM)
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii');
    if (brand === 'qt  ') {
      return { format: 'video', mimeType: 'video/quicktime', ext: '.mov' };
    }
    return { format: 'video', mimeType: 'video/mp4', ext: '.mp4' };
  }
  if (buffer.length >= 4 && buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return { format: 'video', mimeType: 'video/webm', ext: '.webm' };
  }

  // Plain text / CSV detection (no NUL bytes in sample)
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  const hasNullByte = sample.includes(0x00);
  if (!hasNullByte) {
    const headTrimmed = sample.toString('utf8').trimStart().toLowerCase();
    if (headTrimmed.startsWith('<!doctype html') || headTrimmed.startsWith('<html') || headTrimmed.startsWith('<script')) {
      return { format: 'html', mimeType: 'text/html', ext: ext || '.html' };
    }
    if (headTrimmed.startsWith('<svg') || (headTrimmed.startsWith('<?xml') && headTrimmed.includes('<svg'))) {
      return { format: 'svg', mimeType: 'image/svg+xml', ext: ext || '.svg' };
    }
    if (ext === '.csv' || mime === 'text/csv') {
      return { format: 'csv', mimeType: 'text/csv', ext: '.csv' };
    }
    if (ext === '.txt' || mime === 'text/plain' || ['.md', '.json', '.c', '.cpp', '.py', '.java', '.js', '.css'].includes(ext)) {
      return { format: ext === '.txt' || mime === 'text/plain' ? 'txt' : 'text', mimeType: mime || 'text/plain', ext };
    }
  }

  return {
    format: 'unsupported',
    mimeType: mime || 'application/octet-stream',
    ext
  };
}

/**
 * Validate uploaded buffer against size bounds and dangerous/spoofed content.
 */
function validateUploadBuffer(buffer, { originalName = '', declaredMimeType = '', maxBytes = DEFAULT_MAX_BYTES } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { valid: false, reason: 'Uploaded file is empty.' };
  }
  if (buffer.length > maxBytes) {
    return { valid: false, reason: `File exceeds maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))}MB.` };
  }

  const detected = detectFileFormat(buffer, originalName, declaredMimeType);
  if (detected.format === 'executable') {
    return { valid: false, reason: 'Executable files are not permitted.', detected };
  }

  const ext = path.extname(String(originalName || '')).toLowerCase();
  if (['.jpg', '.jpeg', '.png', '.gif', '.webp', '.pdf'].includes(ext) && (detected.format === 'html' || detected.format === 'svg')) {
    return { valid: false, reason: 'File signature does not match declared file type.', detected };
  }

  return { valid: true, detected };
}

/**
 * Safe PDF optimization using pdf-lib object streams while preserving text, diagrams, math, and readability.
 */
async function optimizePdf(buffer) {
  const PDFDocument = getPDFDocument();
  const doc = await PDFDocument.load(buffer, {
    ignoreEncryption: false,
    updateMetadata: false
  });
  const savedBytes = await doc.save({
    useObjectStreams: true,
    addDefaultPage: false,
    objectsPerTick: 50
  });
  const outBuf = Buffer.from(savedBytes);
  // Verify the saved PDF can be parsed back cleanly
  if (outBuf.length < 5 || outBuf.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('Optimized PDF failed header verification');
  }
  return outBuf;
}

/**
 * JPEG optimization: auto-orient based on EXIF, strip unnecessary metadata, mozjpeg progressive.
 */
async function optimizeJpeg(buffer) {
  const sharp = getSharp();
  return sharp(buffer, { failOn: 'none', limitInputPixels: 100000000 })
    .rotate()
    .jpeg({
      quality: 82,
      mozjpeg: true,
      progressive: true
    })
    .toBuffer();
}

/**
 * PNG optimization: lossless compressionLevel 9 by default.
 */
async function optimizePng(buffer) {
  const sharp = getSharp();
  return sharp(buffer, { failOn: 'none', limitInputPixels: 100000000 })
    .png({
      compressionLevel: 9,
      palette: false,
      adaptiveFiltering: true
    })
    .toBuffer();
}

/**
 * OOXML (DOCX / PPTX) optimization:
 * Safely optimizes embedded JPEG/PNG images in word/media/* or ppt/media/* without altering XML structure,
 * then re-packs the ZIP with DEFLATE level 9 and validates the output archive.
 */
async function optimizeOoxml(buffer, format) {
  const JSZip = getJSZip();
  const zip = await JSZip.loadAsync(buffer);
  const mediaPrefix = format === 'pptx' ? 'ppt/media/' : 'word/media/';
  const mediaEntries = [];

  zip.forEach((relativePath, zipEntry) => {
    if (!zipEntry.dir && relativePath.startsWith(mediaPrefix)) {
      const lower = relativePath.toLowerCase();
      if (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.png')) {
        mediaEntries.push({ relativePath, zipEntry, isPng: lower.endsWith('.png') });
      }
    }
  });

  // Optimize embedded images in small batches
  const batchSize = 3;
  for (let i = 0; i < mediaEntries.length; i += batchSize) {
    const batch = mediaEntries.slice(i, i + batchSize);
    await Promise.all(batch.map(async ({ relativePath, zipEntry, isPng }) => {
      try {
        const imgBuf = await zipEntry.async('nodebuffer');
        if (!imgBuf || imgBuf.length < MIN_EMBEDDED_IMAGE_BYTES) return;
        const optImg = isPng ? await optimizePng(imgBuf) : await optimizeJpeg(imgBuf);
        if (optImg && optImg.length > 0 && optImg.length < imgBuf.length) {
          zip.file(relativePath, optImg);
        }
      } catch (_) {
        // Skip individual corrupt/unsupported embedded image without failing the document
      }
    }));
  }

  const outBuf = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 }
  });

  // Verify the repacked OOXML archive is valid
  await JSZip.loadAsync(outBuf);
  return outBuf;
}

/**
 * Optimize an uploaded buffer according to its detected type.
 * Always falls back safely to the original buffer if optimization fails or is not beneficial.
 */
async function optimizeBuffer(buffer, { originalName = '', declaredMimeType = '', maxBytes = DEFAULT_MAX_BYTES, maxOptimizeBytes = null } = {}) {
  const originalSize = Buffer.isBuffer(buffer) ? buffer.length : 0;
  const validation = validateUploadBuffer(buffer, { originalName, declaredMimeType, maxBytes });
  if (!validation.valid) {
    const err = new Error(validation.reason || 'Invalid uploaded file');
    err.status = 400;
    err.code = 'INVALID_UPLOAD_FILE';
    throw err;
  }

  const detected = validation.detected;
  const baseResult = {
    buffer,
    originalSize,
    storedSize: originalSize,
    compressionMethod: 'none',
    mimeType: detected.mimeType,
    format: detected.format,
    optimized: false,
    isCompressedStream: false
  };

  // Skip already compressed archives
  if (detected.format === 'zip' || detected.format === 'rar' || detected.format === 'gzip') {
    return {
      ...baseResult,
      compressionMethod: 'skipped'
    };
  }

  // Bypass in-memory optimization for oversized files to prevent memory exhaustion
  const maxInMemory = getOptimizeMaxInMemoryBytes(maxOptimizeBytes);
  if (originalSize > maxInMemory) {
    return {
      ...baseResult,
      compressionMethod: 'bypassed_large_file',
      bypassedLargeFile: true
    };
  }

  // Unsupported or pass-through formats (e.g. video, gif, webp, generic binary)
  if (!['pdf', 'jpeg', 'png', 'docx', 'pptx', 'txt', 'csv'].includes(detected.format)) {
    return baseResult;
  }

  return withConcurrencyLimit(async () => {
    try {
      let candidate = null;
      let method = 'none';
      let isCompressedStream = false;

      if (detected.format === 'pdf') {
        candidate = await optimizePdf(buffer);
        method = 'pdf-lib-object-streams';
      } else if (detected.format === 'jpeg') {
        candidate = await optimizeJpeg(buffer);
        method = 'sharp-mozjpeg';
      } else if (detected.format === 'png') {
        candidate = await optimizePng(buffer);
        method = 'sharp-png-lossless';
      } else if (detected.format === 'docx' || detected.format === 'pptx') {
        candidate = await optimizeOoxml(buffer, detected.format);
        method = 'ooxml-media-deflate';
      } else if (detected.format === 'txt' || detected.format === 'csv') {
        candidate = await gzipAsync(buffer, { level: 9 });
        method = 'gzip';
        isCompressedStream = true;
      }

      if (Buffer.isBuffer(candidate) && candidate.length > 0 && candidate.length < originalSize) {
        return {
          buffer: candidate,
          originalSize,
          storedSize: candidate.length,
          compressionMethod: method,
          mimeType: detected.mimeType,
          format: detected.format,
          optimized: true,
          isCompressedStream
        };
      }

      return baseResult;
    } catch (err) {
      // Safe fallback to original file on any compression error
      return {
        ...baseResult,
        fallbackReason: err.message
      };
    }
  });
}

/**
 * Reads only the leading header bytes of a file on disk for safe format/security validation
 * without loading oversized files into Node.js memory.
 */
async function readFileHeader(filePath, byteCount = 4096) {
  const fh = await fs.promises.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(byteCount);
    const { bytesRead } = await fh.read(buf, 0, byteCount, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/**
 * Optimize a file staged on disk (e.g. from multer.diskStorage).
 * For oversized files (> OPTIMIZE_MAX_IN_MEMORY_BYTES), validates header bytes and bypasses
 * in-memory optimization safely. Always cleans up temporary .opt.* files.
 */
async function optimizeFile(filePath, {
  originalName = '',
  declaredMimeType = '',
  maxBytes = DEFAULT_MAX_BYTES,
  maxOptimizeBytes = null,
  writeBackToDisk = true
} = {}) {
  const stat = await fs.promises.stat(filePath);
  const fileSize = stat.size;
  if (fileSize === 0) {
    const err = new Error('Uploaded file is empty.');
    err.status = 400;
    err.code = 'INVALID_UPLOAD_FILE';
    throw err;
  }
  if (fileSize > maxBytes) {
    const err = new Error(`File exceeds maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))}MB.`);
    err.status = 400;
    err.code = 'INVALID_UPLOAD_FILE';
    throw err;
  }

  const maxInMemory = getOptimizeMaxInMemoryBytes(maxOptimizeBytes);
  if (fileSize > maxInMemory) {
    const header = await readFileHeader(filePath, 4096);
    const validation = validateUploadBuffer(header, { originalName, declaredMimeType, maxBytes });
    if (!validation.valid) {
      const err = new Error(validation.reason || 'Invalid uploaded file');
      err.status = 400;
      err.code = 'INVALID_UPLOAD_FILE';
      throw err;
    }
    const rawBuffer = await fs.promises.readFile(filePath);
    return {
      buffer: rawBuffer,
      originalBuffer: rawBuffer,
      originalSize: fileSize,
      storedSize: fileSize,
      compressionMethod: 'bypassed_large_file',
      mimeType: validation.detected.mimeType,
      format: validation.detected.format,
      optimized: false,
      isCompressedStream: false,
      bypassedLargeFile: true
    };
  }

  const originalBuffer = await fs.promises.readFile(filePath);
  const result = await optimizeBuffer(originalBuffer, { originalName, declaredMimeType, maxBytes, maxOptimizeBytes });

  if (result.optimized && writeBackToDisk && !result.isCompressedStream) {
    const tempOut = `${filePath}.opt.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}`;
    let renamed = false;
    try {
      await fs.promises.writeFile(tempOut, result.buffer);
      await fs.promises.rename(tempOut, filePath);
      renamed = true;
    } catch (_) {
      // If write-back fails, still return the optimized buffer safely
    } finally {
      if (!renamed) {
        try { await fs.promises.unlink(tempOut); } catch (_) {}
      }
    }
  }

  return {
    ...result,
    originalBuffer
  };
}

/**
 * Transparently decompress a stored blob if it was compressed with gzip/deflate stream.
 */
function decompressStoredBlobSync(buffer, compressionMethod) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return buffer;
  if (compressionMethod === 'gzip' && buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) {
    return zlib.gunzipSync(buffer);
  }
  return buffer;
}

async function decompressStoredBlob(buffer, compressionMethod) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return buffer;
  if (compressionMethod === 'gzip' && buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) {
    return gunzipAsync(buffer);
  }
  return buffer;
}

module.exports = {
  detectFileFormat,
  validateUploadBuffer,
  optimizeBuffer,
  optimizeFile,
  optimizePdf,
  optimizeJpeg,
  optimizePng,
  optimizeOoxml,
  decompressStoredBlobSync,
  decompressStoredBlob,
  getOptimizeMaxInMemoryBytes,
  OPTIMIZE_MAX_IN_MEMORY_BYTES,
  DEFAULT_MAX_BYTES,
  MAX_CONCURRENT_OPTIMIZATIONS
};
