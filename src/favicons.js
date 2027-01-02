import {AKANE_ICONS} from './akane-icon-catalog.js';

const AKANE_PREFIX = "akane:";
const AKANE_IDS = new Set(AKANE_ICONS.map(icon => icon.id));
const MAX_FAVICON_DATA_URL_LENGTH = 64 * 1024;
const MAX_TOTAL_FAVICON_BYTES = 2 * 1024 * 1024;
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const DATA_URL_PATTERN = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/i;
const FAVICON_MIME_FORMATS = Object.freeze({
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/x-icon": "ico",
  "image/vnd.microsoft.icon": "ico"
});

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function utf8ByteLength(text) {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function base64Value(code) {
  if (code >= 65 && code <= 90) {
    return code - 65;
  }
  if (code >= 97 && code <= 122) {
    return code - 71;
  }
  if (code >= 48 && code <= 57) {
    return code + 4;
  }
  if (code === 43) {
    return 62;
  }
  if (code === 47) {
    return 63;
  }
  return 0;
}

function decodeBase64(payload) {
  if (payload.length === 0 || payload.length % 4 !== 0 || !BASE64_PATTERN.test(payload)) {
    return null;
  }
  let padding = 0;
  if (payload.charCodeAt(payload.length - 1) === 61) {
    padding = payload.charCodeAt(payload.length - 2) === 61 ? 2 : 1;
  }
  if (padding === 1 && (base64Value(payload.charCodeAt(payload.length - 2)) & 3) !== 0) {
    return null;
  }
  if (padding === 2 && (base64Value(payload.charCodeAt(payload.length - 3)) & 15) !== 0) {
    return null;
  }
  const output = new Uint8Array((payload.length / 4) * 3 - padding);
  let offset = 0;
  for (let index = 0; index < payload.length; index += 4) {
    const first = base64Value(payload.charCodeAt(index));
    const second = base64Value(payload.charCodeAt(index + 1));
    const thirdCode = payload.charCodeAt(index + 2);
    const fourthCode = payload.charCodeAt(index + 3);
    const third = thirdCode === 61 ? 0 : base64Value(thirdCode);
    const fourth = fourthCode === 61 ? 0 : base64Value(fourthCode);
    const triple = (first << 18) | (second << 12) | (third << 6) | fourth;
    if (offset < output.length) {
      output[offset] = (triple >> 16) & 255;
      offset += 1;
    }
    if (offset < output.length) {
      output[offset] = (triple >> 8) & 255;
      offset += 1;
    }
    if (offset < output.length) {
      output[offset] = triple & 255;
      offset += 1;
    }
  }
  return output;
}

function matchesAscii(bytes, offset, text) {
  if (bytes.length < offset + text.length) {
    return false;
  }
  for (let index = 0; index < text.length; index += 1) {
    if (bytes[offset + index] !== text.charCodeAt(index)) {
      return false;
    }
  }
  return true;
}

function matchesRasterMagic(format, bytes) {
  if (format === "png") {
    return bytes.length >= 8 && bytes[0] === 0x89 && matchesAscii(bytes, 1, "PNG\r\n\u001a\n");
  }
  if (format === "jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (format === "gif") {
    return matchesAscii(bytes, 0, "GIF87a") || matchesAscii(bytes, 0, "GIF89a");
  }
  if (format === "webp") {
    return matchesAscii(bytes, 0, "RIFF") && matchesAscii(bytes, 8, "WEBP");
  }
  if (format === "ico") {
    return bytes.length >= 4 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0;
  }
  return false;
}

export function safeFaviconData(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_FAVICON_DATA_URL_LENGTH) {
    return null;
  }
  const match = DATA_URL_PATTERN.exec(trimmed);
  if (match === null) {
    return null;
  }
  const mime = match[1].toLowerCase();
  const format = FAVICON_MIME_FORMATS[mime];
  if (format === undefined) {
    return null;
  }
  const payload = match[2];
  if (payload.length % 4 !== 0 || !BASE64_PATTERN.test(payload)) {
    return null;
  }
  const bytes = decodeBase64(payload);
  if (bytes === null || !matchesRasterMagic(format, bytes)) {
    return null;
  }
  return `data:${mime};base64,${payload}`;
}

export function akaneIconId(value) {
  if (typeof value !== "string" || !value.startsWith(AKANE_PREFIX)) return null;
  const id = value.slice(AKANE_PREFIX.length);
  return AKANE_IDS.has(id) ? id : null;
}

export function akaneIconValue(id) {
  return AKANE_IDS.has(id) ? AKANE_PREFIX + id : null;
}

export function safeIconValue(value) {
  return akaneIconId(value) ? value : safeFaviconData(value);
}

export function iconSource(value, theme) {
  const id = akaneIconId(value);
  return id ? `icons/akane/${id}-${theme === "dark" ? "dark" : "light"}.svg` : safeFaviconData(value);
}

export function normalizeIconUrl(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    return null;
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (error) {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.hostname.length === 0) {
    return null;
  }
  return parsed.href;
}

export function mergePageIcons(current, incoming) {
  const icons = {};
  let totalBytes = 0;
  let added = 0;
  let skipped = 0;
  const include = (source, isIncoming) => {
    if (!isPlainObject(source)) {
      return;
    }
    for (const key of Object.keys(source)) {
      const descriptor = Object.getOwnPropertyDescriptor(source, key);
      if (descriptor === undefined || !hasOwn(descriptor, "value")) {
        skipped += 1;
        continue;
      }
      const canonicalUrl = normalizeIconUrl(key);
      const dataUrl = safeIconValue(descriptor.value);
      if (canonicalUrl === null || dataUrl === null) {
        skipped += 1;
        continue;
      }
      if (hasOwn(icons, canonicalUrl)) {
        skipped += 1;
        continue;
      }
      const entryBytes = utf8ByteLength(canonicalUrl) + utf8ByteLength(dataUrl);
      if (totalBytes + entryBytes > MAX_TOTAL_FAVICON_BYTES) {
        skipped += 1;
        continue;
      }
      Object.defineProperty(icons, canonicalUrl, {
        value: dataUrl,
        enumerable: true,
        writable: true,
        configurable: true
      });
      totalBytes += entryBytes;
      if (isIncoming) {
        added += 1;
      }
    }
  };
  include(current, false);
  include(incoming, true);
  return { icons, added, skipped };
}

export function faviconDataFromBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > Math.floor((MAX_FAVICON_DATA_URL_LENGTH - 32) / 4) * 3) {
    return null;
  }
  const mime = Object.keys(FAVICON_MIME_FORMATS).find(key => matchesRasterMagic(FAVICON_MIME_FORMATS[key], bytes));
  if (!mime) {
    return null;
  }
  let raw = "";
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return safeFaviconData(`data:${mime};base64,${btoa(raw)}`);
}

export async function readLocalFavicon(file) {
  if (!file || typeof file.arrayBuffer !== "function" || file.size > Math.floor((MAX_FAVICON_DATA_URL_LENGTH - 32) / 4) * 3) {
    throw new Error("Choose a PNG, ICO, JPEG, GIF or WebP image smaller than 48 KiB.");
  }
  const data = faviconDataFromBytes(new Uint8Array(await file.arrayBuffer()));
  if (!data) throw new Error("This file is not a supported raster image. SVG and remote addresses are not accepted.");
  const image = new Image();
  image.src = data;
  try { await image.decode(); } catch { throw new Error("This image could not be decoded. Choose a different image."); }
  return data;
}

export function setPageIcon(current, url, value) {
  const key = normalizeIconUrl(url);
  if (!key) throw new Error("Choose a valid HTTP(S) bookmark address.");
  const { icons } = mergePageIcons(current, {});
  delete icons[key];
  if (value === null) return icons;
  const data = safeIconValue(value);
  if (!data) throw new Error("The selected page icon is invalid.");
  const result = mergePageIcons(icons, { [key]: data });
  if (!result.added) throw new Error("The local page icon cache is full. Clear unused images in Import / export.");
  return result.icons;
}
