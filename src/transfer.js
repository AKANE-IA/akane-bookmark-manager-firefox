import {mergePageIcons, normalizeIconUrl, safeFaviconData} from "./favicons.js";

const MAX_INPUT_BYTES = 10 * 1024 * 1024;
const MAX_NODES = 50000;
const MAX_DEPTH = 64;
const BACKUP_FORMAT = "akane-bookmark-backup";
const BACKUP_VERSION = 1;

const HTML_ENTITY_MAP = Object.freeze({
  amp: "&",
  lt: "<",
  gt: ">",
  quot: "\"",
  apos: "'",
  nbsp: "\u00a0",
  copy: "\u00a9",
  reg: "\u00ae",
  trade: "\u2122",
  hellip: "\u2026",
  ndash: "\u2013",
  mdash: "\u2014",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  laquo: "\u00ab",
  raquo: "\u00bb",
  middot: "\u00b7",
  bull: "\u2022",
  deg: "\u00b0",
  euro: "\u20ac",
  pound: "\u00a3",
  yen: "\u00a5",
  cent: "\u00a2",
  sect: "\u00a7",
  para: "\u00b6"
});

const RAW_TEXT_TAGS = new Set([
  "script",
  "style",
  "title",
  "textarea",
  "xmp",
  "iframe",
  "noembed",
  "noframes",
  "noscript"
]);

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

function utf8ByteLengthExceeds(text, limit) {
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
    if (bytes > limit) {
      return true;
    }
  }
  return false;
}

function decodeHtmlEntities(value) {
  if (value.indexOf("&") === -1) {
    return value;
  }
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]+);/g, (match, entity) => {
    if (entity[0] === "#") {
      const hexadecimal = entity[1] === "x" || entity[1] === "X";
      const digits = hexadecimal ? entity.slice(2) : entity.slice(1);
      const codePoint = Number.parseInt(digits, hexadecimal ? 16 : 10);
      if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
        return "\ufffd";
      }
      return String.fromCodePoint(codePoint);
    }
    const mapped = HTML_ENTITY_MAP[entity.toLowerCase()];
    return mapped === undefined ? match : mapped;
  });
}

function normalizeTags(tags) {
  const normalized = [];
  const seen = new Set();
  for (const tag of tags) {
    const candidate = tag.trim();
    if (candidate.length === 0 || seen.has(candidate)) {
      continue;
    }
    seen.add(candidate);
    normalized.push(candidate);
  }
  return normalized;
}

function normalizeMetadata(metadata) {
  if (metadata === undefined || metadata === null) {
    return null;
  }
  if (!isPlainObject(metadata)) {
    throw new TypeError("Bookmark metadata must be an object");
  }
  let tags = [];
  if (metadata.tags !== undefined) {
    if (!Array.isArray(metadata.tags) || metadata.tags.some((tag) => typeof tag !== "string")) {
      throw new TypeError("Bookmark tags must be an array of strings");
    }
    tags = normalizeTags(metadata.tags);
  }
  let favorite = false;
  if (metadata.favorite !== undefined) {
    if (typeof metadata.favorite !== "boolean") {
      throw new TypeError("Bookmark favorite must be a boolean");
    }
    favorite = metadata.favorite;
  }
  return { tags, favorite };
}

function normalizeImportUrl(value) {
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
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.hostname.length === 0) {
      return null;
    }
    return trimmed;
  } catch (error) {
    return null;
  }
}

function clipWarningTitle(title) {
  const compact = title.replace(/\s+/g, " ").trim();
  if (compact.length === 0) {
    return "";
  }
  return compact.length > 80 ? `${compact.slice(0, 77)}...` : compact;
}

function makeSkippedWarning(title) {
  const clipped = clipWarningTitle(title);
  if (clipped.length === 0) {
    return "Skipped bookmark because only HTTP(S) URLs can be imported";
  }
  return `Skipped bookmark "${clipped}" because only HTTP(S) URLs can be imported`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => {
    if (character === "&") {
      return "&amp;";
    }
    if (character === "<") {
      return "&lt;";
    }
    if (character === ">") {
      return "&gt;";
    }
    if (character === "\"") {
      return "&quot;";
    }
    return "&#39;";
  });
}

function extractRootInput(tree) {
  if (Array.isArray(tree)) {
    return tree;
  }
  if (isPlainObject(tree)) {
    if (Array.isArray(tree.roots)) {
      return tree.roots;
    }
    if (Array.isArray(tree.children) || typeof tree.url === "string") {
      return [tree];
    }
  }
  throw new TypeError("Bookmark tree must be an array of nodes");
}

function normalizeExportRoots(tree) {
  const roots = [];
  const visited = new WeakSet();
  let nodeCount = 0;
  const visitNodes = (nodes, depth, target) => {
    if (!Array.isArray(nodes)) {
      throw new TypeError("Bookmark children must be an array");
    }
    for (const node of nodes) {
      if (depth > MAX_DEPTH) {
        throw new RangeError("Bookmark depth exceeds 64");
      }
      if (!isPlainObject(node)) {
        throw new TypeError("Bookmark node must be an object");
      }
      if (visited.has(node)) {
        throw new TypeError("Bookmark tree contains a cycle or shared node");
      }
      visited.add(node);
      nodeCount += 1;
      if (nodeCount > MAX_NODES) {
        throw new RangeError("Bookmark node count exceeds 50000");
      }
      if (typeof node.title !== "string") {
        throw new TypeError("Bookmark title must be a string");
      }
      const hasChildren = hasOwn(node, "children");
      if (hasChildren) {
        if (!Array.isArray(node.children)) {
          throw new TypeError("Bookmark children must be an array");
        }
        if (hasOwn(node, "url") && node.url !== undefined) {
          throw new TypeError("Bookmark node cannot contain both children and url");
        }
        const children = [];
        target.push({ title: node.title, children });
        visitNodes(node.children, depth + 1, children);
        continue;
      }
      if (!hasOwn(node, "url") || typeof node.url !== "string") {
        throw new TypeError("Bookmark node must contain a string url or a children array");
      }
      const bookmark = { title: node.title, url: node.url };
      const metadata = normalizeMetadata(node.metadata);
      if (metadata !== null) {
        bookmark.metadata = metadata;
      }
      target.push(bookmark);
    }
  };
  visitNodes(extractRootInput(tree), 1, roots);
  return roots;
}

export function exportBookmarksHtml(tree) {
  const roots = normalizeExportRoots(tree);
  const lines = [
    "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
    "<META HTTP-EQUIV=\"Content-Type\" CONTENT=\"text/html; charset=UTF-8\">",
    "<TITLE>Bookmarks</TITLE>",
    "<H1>Bookmarks</H1>",
    "<DL><p>"
  ];
  const writeNodes = (nodes, depth) => {
    const indent = "    ".repeat(depth);
    for (const node of nodes) {
      if (Array.isArray(node.children)) {
        lines.push(`${indent}<DT><H3>${escapeHtml(node.title)}</H3>`);
        lines.push(`${indent}<DL><p>`);
        writeNodes(node.children, depth + 1);
        lines.push(`${indent}</DL><p>`);
        continue;
      }
      let line = `${indent}<DT><A HREF="${escapeHtml(node.url)}"`;
      if (node.metadata !== undefined) {
        if (node.metadata.tags.length > 0) {
          line += ` TAGS="${escapeHtml(node.metadata.tags.join(","))}"`;
        }
        if (node.metadata.favorite) {
          line += " FAVORITE=\"true\"";
        }
      }
      line += `>${escapeHtml(node.title)}</A>`;
      lines.push(line);
    }
  };
  writeNodes(roots, 1);
  lines.push("</DL><p>");
  return `${lines.join("\n")}\n`;
}

export function exportBackupJson(tree, metadata = {}) {
  if (!isPlainObject(metadata)) {
    throw new TypeError("Backup metadata must be an object");
  }
  const roots = normalizeExportRoots(tree);
  return JSON.stringify({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    metadata,
    roots
  }, null, 2);
}

function isAsciiLetterCode(code) {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isTagNameCharacter(code) {
  return isAsciiLetterCode(code) || (code >= 48 && code <= 57) || code === 58 || code === 45 || code === 95;
}

function isHtmlWhitespace(character) {
  return character === " " || character === "\n" || character === "\r" || character === "\t" || character === "\f";
}

function findTagEnd(text, start) {
  let quote = "";
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (quote.length > 0) {
      if (character === quote) {
        quote = "";
      }
    } else if (character === "\"" || character === "'") {
      quote = character;
    } else if (character === ">") {
      return index;
    }
  }
  return -1;
}

function parseAttributes(text, start, end) {
  const attributes = Object.create(null);
  let index = start;
  while (index < end) {
    while (index < end && isHtmlWhitespace(text[index])) {
      index += 1;
    }
    if (index >= end) {
      break;
    }
    if (text[index] === "/") {
      index += 1;
      continue;
    }
    const nameStart = index;
    while (index < end) {
      const character = text[index];
      if (isHtmlWhitespace(character) || character === "=" || character === "/" || character === ">") {
        break;
      }
      index += 1;
    }
    if (index === nameStart) {
      index += 1;
      continue;
    }
    const name = text.slice(nameStart, index).toLowerCase();
    while (index < end && isHtmlWhitespace(text[index])) {
      index += 1;
    }
    let value = "";
    if (index < end && text[index] === "=") {
      index += 1;
      while (index < end && isHtmlWhitespace(text[index])) {
        index += 1;
      }
      if (index < end && (text[index] === "\"" || text[index] === "'")) {
        const quote = text[index];
        index += 1;
        const valueStart = index;
        while (index < end && text[index] !== quote) {
          index += 1;
        }
        value = text.slice(valueStart, index);
        if (index < end && text[index] === quote) {
          index += 1;
        }
      } else {
        const valueStart = index;
        while (index < end && !isHtmlWhitespace(text[index]) && text[index] !== ">") {
          index += 1;
        }
        value = text.slice(valueStart, index);
      }
    }
    if (!(name in attributes)) {
      attributes[name] = decodeHtmlEntities(value);
    }
  }
  return attributes;
}

function findRawClosingTag(text, from, tagName) {
  let position = from;
  while (position < text.length) {
    const opening = text.indexOf("<", position);
    if (opening === -1) {
      return -1;
    }
    if (text[opening + 1] === "/") {
      let cursor = opening + 2;
      while (cursor < text.length && isHtmlWhitespace(text[cursor])) {
        cursor += 1;
      }
      const candidate = text.slice(cursor, cursor + tagName.length).toLowerCase();
      if (candidate === tagName) {
        const boundary = text[cursor + tagName.length];
        if (boundary === undefined || boundary === ">" || boundary === "/" || isHtmlWhitespace(boundary)) {
          const closing = text.indexOf(">", cursor + tagName.length);
          return closing === -1 ? -1 : closing + 1;
        }
      }
    }
    position = opening + 1;
  }
  return -1;
}

function* tokenizeNetscapeHtml(text) {
  let index = 0;
  let rawTag = null;
  while (index < text.length) {
    if (rawTag !== null) {
      const closing = findRawClosingTag(text, index, rawTag);
      if (closing === -1) {
        return;
      }
      yield { type: "end", name: rawTag };
      index = closing;
      rawTag = null;
      continue;
    }
    const opening = text.indexOf("<", index);
    if (opening === -1) {
      const value = decodeHtmlEntities(text.slice(index));
      if (value.length > 0) {
        yield { type: "text", value };
      }
      return;
    }
    if (opening > index) {
      const value = decodeHtmlEntities(text.slice(index, opening));
      if (value.length > 0) {
        yield { type: "text", value };
      }
    }
    if (text.startsWith("<!--", opening)) {
      const commentEnd = text.indexOf("-->", opening + 4);
      index = commentEnd === -1 ? text.length : commentEnd + 3;
      continue;
    }
    const marker = text[opening + 1];
    if (marker === "!" || marker === "?") {
      const declarationEnd = text.indexOf(">", opening + 2);
      index = declarationEnd === -1 ? text.length : declarationEnd + 1;
      continue;
    }
    if (marker === "/") {
      let cursor = opening + 2;
      while (cursor < text.length && isHtmlWhitespace(text[cursor])) {
        cursor += 1;
      }
      const nameStart = cursor;
      while (cursor < text.length && isTagNameCharacter(text.charCodeAt(cursor))) {
        cursor += 1;
      }
      const name = text.slice(nameStart, cursor).toLowerCase();
      const tagEnd = text.indexOf(">", cursor);
      if (tagEnd === -1) {
        return;
      }
      if (name.length > 0) {
        yield { type: "end", name };
      }
      index = tagEnd + 1;
      continue;
    }
    if (marker !== undefined && isAsciiLetterCode(marker.charCodeAt(0))) {
      const tagEnd = findTagEnd(text, opening + 1);
      if (tagEnd === -1) {
        const trailing = decodeHtmlEntities(text.slice(opening));
        if (trailing.length > 0) {
          yield { type: "text", value: trailing };
        }
        return;
      }
      let cursor = opening + 1;
      while (cursor < tagEnd && isTagNameCharacter(text.charCodeAt(cursor))) {
        cursor += 1;
      }
      const name = text.slice(opening + 1, cursor).toLowerCase();
      const attributes = parseAttributes(text, cursor, tagEnd);
      const selfClosing = text.slice(opening + 1, tagEnd).trimEnd().endsWith("/");
      yield { type: "start", name, attributes, selfClosing };
      index = tagEnd + 1;
      if (RAW_TEXT_TAGS.has(name) && !selfClosing) {
        rawTag = name;
      }
      continue;
    }
    yield { type: "text", value: "<" };
    index = opening + 1;
  }
}

const IGNORED_ICON_CONTAINERS = new Set(["svg", "math", "template"]);

function collectCanonicalExistingUrls(existingUrls) {
  const urls = new Set();
  if (existingUrls === null || existingUrls === undefined || typeof existingUrls === "string") {
    return urls;
  }
  if (typeof existingUrls[Symbol.iterator] !== "function") {
    return urls;
  }
  for (const value of existingUrls) {
    const canonical = normalizeIconUrl(value);
    if (canonical !== null) {
      urls.add(canonical);
    }
  }
  return urls;
}

export function extractEmbeddedBookmarkIcons(text, existingUrls) {
  if (typeof text !== "string") {
    throw new TypeError("Import text must be a string");
  }
  if (utf8ByteLengthExceeds(text, MAX_INPUT_BYTES)) {
    throw new RangeError("Import input exceeds 10 MiB");
  }
  const expectedUrls = collectCanonicalExistingUrls(existingUrls);
  if (expectedUrls.size === 0) {
    return { icons: {}, matched: 0, skipped: 0 };
  }
  const collected = {};
  let skipped = 0;
  let ignoredDepth = 0;
  for (const token of tokenizeNetscapeHtml(text)) {
    if (token.type === "start") {
      if (IGNORED_ICON_CONTAINERS.has(token.name) && !token.selfClosing) {
        ignoredDepth += 1;
        continue;
      }
      if (ignoredDepth > 0 || token.name !== "a") {
        continue;
      }
      const bookmarkUrl = normalizeIconUrl(token.attributes.href);
      if (bookmarkUrl === null || !expectedUrls.has(bookmarkUrl)) {
        continue;
      }
      const rawIcon = token.attributes.icon;
      if (typeof rawIcon !== "string" || rawIcon.trim().length === 0) {
        continue;
      }
      const dataUrl = safeFaviconData(rawIcon);
      if (dataUrl === null) {
        skipped += 1;
        continue;
      }
      if (hasOwn(collected, bookmarkUrl)) {
        skipped += 1;
        continue;
      }
      Object.defineProperty(collected, bookmarkUrl, {
        value: dataUrl,
        enumerable: true,
        writable: true,
        configurable: true
      });
      continue;
    }
    if (token.type === "end" && IGNORED_ICON_CONTAINERS.has(token.name) && ignoredDepth > 0) {
      ignoredDepth -= 1;
    }
  }
  const merged = mergePageIcons({}, collected);
  return {
    icons: merged.icons,
    matched: merged.added,
    skipped: skipped + merged.skipped
  };
}

function metadataFromHtmlAttributes(attributes) {
  const favoriteValue = attributes.favorite;
  let favorite = false;
  if (typeof favoriteValue === "string") {
    const normalized = favoriteValue.trim().toLowerCase();
    favorite = normalized === "true" || normalized === "1" || normalized === "yes";
  }
  const tagsValue = attributes.tags;
  const tags = typeof tagsValue === "string" ? normalizeTags(tagsValue.split(",")) : [];
  if (tags.length === 0 && !favorite) {
    return null;
  }
  return { tags, favorite };
}

function parseNetscapeHtml(text) {
  const roots = [];
  const folderStack = [];
  const dlStack = [];
  let pendingFolder = null;
  let capture = null;
  let totalNodes = 0;
  let folderCount = 0;
  let bookmarkCount = 0;
  let skipped = 0;
  const warnings = [];
  const currentChildren = () => folderStack.length > 0 ? folderStack[folderStack.length - 1].children : roots;
  const recordNode = () => {
    totalNodes += 1;
    if (totalNodes > MAX_NODES) {
      throw new RangeError("Bookmark node count exceeds 50000");
    }
  };
  const finalizeCapture = () => {
    if (capture === null) {
      return;
    }
    const current = capture;
    capture = null;
    const depth = folderStack.length + 1;
    if (depth > MAX_DEPTH) {
      throw new RangeError("Bookmark depth exceeds 64");
    }
    const title = current.textParts.join("");
    recordNode();
    if (current.kind === "folder") {
      const folder = { title, children: [] };
      currentChildren().push(folder);
      folderCount += 1;
      pendingFolder = folder;
      return;
    }
    const safeUrl = normalizeImportUrl(current.attributes.href);
    if (safeUrl === null) {
      skipped += 1;
      warnings.push(makeSkippedWarning(title));
      return;
    }
    const bookmark = { title, url: safeUrl };
    const metadata = metadataFromHtmlAttributes(current.attributes);
    if (metadata !== null) {
      bookmark.metadata = metadata;
    }
    currentChildren().push(bookmark);
    bookmarkCount += 1;
  };
  for (const token of tokenizeNetscapeHtml(text)) {
    if (token.type === "text") {
      if (capture !== null) {
        capture.textParts.push(token.value);
      }
      continue;
    }
    if (token.type === "start") {
      if (token.name === "h3" || token.name === "a") {
        finalizeCapture();
        pendingFolder = null;
        capture = {
          kind: token.name === "h3" ? "folder" : "bookmark",
          attributes: token.attributes,
          textParts: []
        };
        if (token.selfClosing) {
          finalizeCapture();
        }
        continue;
      }
      if (token.name === "dt") {
        finalizeCapture();
        continue;
      }
      if (token.name === "dl") {
        finalizeCapture();
        if (token.selfClosing) {
          pendingFolder = null;
          continue;
        }
        if (pendingFolder !== null) {
          folderStack.push(pendingFolder);
          dlStack.push(true);
          pendingFolder = null;
        } else {
          dlStack.push(false);
        }
        continue;
      }
      continue;
    }
    if (token.type === "end") {
      if ((token.name === "h3" && capture !== null && capture.kind === "folder") || (token.name === "a" && capture !== null && capture.kind === "bookmark")) {
        finalizeCapture();
        continue;
      }
      if (token.name === "dl") {
        finalizeCapture();
        const pushedFolder = dlStack.pop();
        if (pushedFolder === true && folderStack.length > 0) {
          folderStack.pop();
        }
        pendingFolder = null;
      }
    }
  }
  finalizeCapture();
  return {
    roots,
    folders: folderCount,
    bookmarks: bookmarkCount,
    skipped,
    warnings
  };
}

function parseJsonBackup(text) {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    const failure = new Error("Malformed JSON bookmark backup");
    failure.cause = error;
    throw failure;
  }
  if (!isPlainObject(parsed)) {
    throw new Error("Bookmark backup must be a JSON object");
  }
  if (parsed.version !== BACKUP_VERSION) {
    throw new Error(`Unsupported bookmark backup version: ${String(parsed.version)}`);
  }
  if (parsed.format !== undefined && parsed.format !== BACKUP_FORMAT) {
    throw new Error(`Unsupported bookmark backup format: ${String(parsed.format)}`);
  }
  if (!Array.isArray(parsed.roots)) {
    throw new Error("Bookmark backup roots must be an array");
  }
  const roots = [];
  let totalNodes = 0;
  let folderCount = 0;
  let bookmarkCount = 0;
  let skipped = 0;
  const warnings = [];
  const visitNodes = (nodes, depth, target) => {
    for (const node of nodes) {
      if (depth > MAX_DEPTH) {
        throw new RangeError("Bookmark depth exceeds 64");
      }
      totalNodes += 1;
      if (totalNodes > MAX_NODES) {
        throw new RangeError("Bookmark node count exceeds 50000");
      }
      if (!isPlainObject(node)) {
        throw new TypeError("Bookmark node must be an object");
      }
      if (typeof node.title !== "string") {
        throw new TypeError("Bookmark title must be a string");
      }
      if (hasOwn(node, "children")) {
        if (!Array.isArray(node.children)) {
          throw new TypeError("Bookmark children must be an array");
        }
        if (hasOwn(node, "url") && node.url !== undefined) {
          throw new TypeError("Bookmark node cannot contain both children and url");
        }
        const children = [];
        target.push({ title: node.title, children });
        folderCount += 1;
        visitNodes(node.children, depth + 1, children);
        continue;
      }
      if (!hasOwn(node, "url") || typeof node.url !== "string") {
        throw new TypeError("Bookmark url must be a string");
      }
      const metadata = normalizeMetadata(node.metadata);
      const safeUrl = normalizeImportUrl(node.url);
      if (safeUrl === null) {
        skipped += 1;
        warnings.push(makeSkippedWarning(node.title));
        continue;
      }
      const bookmark = { title: node.title, url: safeUrl };
      if (metadata !== null) {
        bookmark.metadata = metadata;
      }
      target.push(bookmark);
      bookmarkCount += 1;
    }
  };
  visitNodes(parsed.roots, 1, roots);
  return {
    roots,
    folders: folderCount,
    bookmarks: bookmarkCount,
    skipped,
    warnings
  };
}

function firstSignificantCharacter(text) {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code === 0xfeff || code === 9 || code === 10 || code === 12 || code === 13 || code === 32) {
      continue;
    }
    return text[index];
  }
  return "";
}

export function previewImport(text, format = "auto") {
  if (typeof text !== "string") {
    throw new TypeError("Import text must be a string");
  }
  if (utf8ByteLengthExceeds(text, MAX_INPUT_BYTES)) {
    throw new RangeError("Import input exceeds 10 MiB");
  }
  if (typeof format !== "string") {
    throw new TypeError("Import format must be a string");
  }
  const normalizedFormat = format.trim().toLowerCase();
  let resolvedFormat;
  if (normalizedFormat === "auto") {
    const first = firstSignificantCharacter(text);
    if (first === "{") {
      resolvedFormat = "json";
    } else if (first === "<") {
      resolvedFormat = "html";
    } else {
      throw new Error("Unable to determine import format");
    }
  } else if (normalizedFormat === "json") {
    resolvedFormat = "json";
  } else if (normalizedFormat === "html" || normalizedFormat === "netscape") {
    resolvedFormat = "html";
  } else {
    throw new Error(`Unsupported import format: ${format}`);
  }
  if (resolvedFormat === "json") {
    return parseJsonBackup(text);
  }
  return parseNetscapeHtml(text);
}

function buildImportPlan(preview) {
  if (!isPlainObject(preview) || !Array.isArray(preview.roots)) {
    throw new TypeError("Import preview must contain a roots array");
  }
  const operations = [];
  let totalNodes = 0;
  const visitNodes = (nodes, depth, parentOperation) => {
    for (const node of nodes) {
      if (depth > MAX_DEPTH) {
        throw new RangeError("Bookmark depth exceeds 64");
      }
      totalNodes += 1;
      if (totalNodes > MAX_NODES) {
        throw new RangeError("Bookmark node count exceeds 50000");
      }
      if (!isPlainObject(node)) {
        throw new TypeError("Import preview node must be an object");
      }
      if (typeof node.title !== "string") {
        throw new TypeError("Import preview title must be a string");
      }
      if (hasOwn(node, "children")) {
        if (!Array.isArray(node.children)) {
          throw new TypeError("Import preview children must be an array");
        }
        if (hasOwn(node, "url") && node.url !== undefined) {
          throw new TypeError("Import preview node cannot contain both children and url");
        }
        const operation = { kind: "folder", title: node.title, parent: parentOperation };
        operations.push(operation);
        visitNodes(node.children, depth + 1, operation);
        continue;
      }
      if (!hasOwn(node, "url") || typeof node.url !== "string") {
        throw new TypeError("Import preview url must be a string");
      }
      const safeUrl = normalizeImportUrl(node.url);
      if (safeUrl === null) {
        throw new TypeError("Import preview contains a non-HTTP(S) bookmark URL");
      }
      const metadata = normalizeMetadata(node.metadata);
      operations.push({
        kind: "bookmark",
        title: node.title,
        url: safeUrl,
        metadata,
        parent: parentOperation
      });
    }
  };
  visitNodes(preview.roots, 1, null);
  return operations;
}

function readCreatedId(result) {
  if (typeof result === "string" && result.length > 0) {
    return result;
  }
  if (typeof result === "number" && Number.isFinite(result)) {
    return result;
  }
  if (isPlainObject(result)) {
    if (typeof result.id === "string" && result.id.length > 0) {
      return result.id;
    }
    if (typeof result.id === "number" && Number.isFinite(result.id)) {
      return result.id;
    }
  }
  throw new Error("Bookmark service returned an invalid identifier");
}

function countRemainingOperations(operations, startIndex, kind) {
  let count = 0;
  for (let index = startIndex; index < operations.length; index += 1) {
    if (operations[index].kind === kind) {
      count += 1;
    }
  }
  return count;
}

function describeRemainingOperations(operations, startIndex) {
  return operations.slice(startIndex).map((operation) => {
    if (operation.kind === "folder") {
      return { kind: "folder", title: operation.title };
    }
    return { kind: "bookmark", title: operation.title, url: operation.url };
  });
}

function errorMessageOf(error) {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return String(error);
}

function createImportError(message, details, cause) {
  const error = new Error(message);
  error.code = details.code;
  error.folderId = details.folderId;
  error.createdFolders = details.createdFolders;
  error.createdBookmarks = details.createdBookmarks;
  error.remaining = details.remaining;
  error.remainingFolders = details.remainingFolders;
  error.remainingBookmarks = details.remainingBookmarks;
  error.remainingItems = details.remainingItems;
  error.cause = cause;
  return error;
}

export async function importIntoNewFolder(service, preview, options) {
  if (!service || typeof service.createFolder !== "function" || typeof service.createBookmark !== "function") {
    throw new TypeError("Bookmark service must provide createFolder and createBookmark");
  }
  if (!isPlainObject(options)) {
    throw new TypeError("Import options must be an object");
  }
  const parentId = options.parentId;
  const title = options.title;
  if (typeof parentId !== "string" || parentId.length === 0) {
    throw new TypeError("Import parentId must be a non-empty string");
  }
  if (typeof title !== "string" || title.length === 0) {
    throw new TypeError("Import folder title must be a non-empty string");
  }
  const operations = buildImportPlan(preview);
  let wrapperId;
  try {
    const createdWrapper = await service.createFolder({ parentId, title });
    wrapperId = readCreatedId(createdWrapper);
  } catch (error) {
    throw createImportError(
      `Bookmark import failed while creating the destination folder: ${errorMessageOf(error)}`,
      {
        code: "IMPORT_WRAPPER_FAILURE",
        folderId: null,
        createdFolders: 0,
        createdBookmarks: 0,
        remaining: operations.length,
        remainingFolders: countRemainingOperations(operations, 0, "folder"),
        remainingBookmarks: countRemainingOperations(operations, 0, "bookmark"),
        remainingItems: describeRemainingOperations(operations, 0)
      },
      error
    );
  }
  const createdIds = new Map();
  const metadata = {};
  let createdFolders = 0;
  let createdBookmarks = 0;
  for (let index = 0; index < operations.length; index += 1) {
    const operation = operations[index];
    const targetParentId = operation.parent === null ? wrapperId : createdIds.get(operation.parent);
    try {
      if (operation.kind === "folder") {
        const created = await service.createFolder({ parentId: targetParentId, title: operation.title });
        const createdId = readCreatedId(created);
        createdIds.set(operation, createdId);
        createdFolders += 1;
        continue;
      }
      const created = await service.createBookmark({
        parentId: targetParentId,
        title: operation.title,
        url: operation.url
      });
      const createdId = readCreatedId(created);
      createdIds.set(operation, createdId);
      createdBookmarks += 1;
      if (operation.metadata !== null) {
        Object.defineProperty(metadata, String(createdId), {
          value: {
            tags: operation.metadata.tags.slice(),
            favorite: operation.metadata.favorite
          },
          enumerable: true,
          writable: true,
          configurable: true
        });
      }
    } catch (error) {
      throw createImportError(
        `Bookmark import stopped after creating ${createdFolders} folders and ${createdBookmarks} bookmarks: ${errorMessageOf(error)}`,
        {
          code: "IMPORT_PARTIAL_FAILURE",
          folderId: wrapperId,
          createdFolders,
          createdBookmarks,
          remaining: operations.length - index,
          remainingFolders: countRemainingOperations(operations, index, "folder"),
          remainingBookmarks: countRemainingOperations(operations, index, "bookmark"),
          remainingItems: describeRemainingOperations(operations, index)
        },
        error
      );
    }
  }
  return {
    folderId: wrapperId,
    createdFolders,
    createdBookmarks,
    metadata
  };
}
