import { mergePageIcons, normalizeIconUrl, safeFaviconData, faviconDataFromBytes, setPageIcon, safeIconValue, akaneIconValue, iconSource } from "../src/favicons.js";
import { AKANE_ICONS } from "../src/akane-icon-catalog.js";
import { extractEmbeddedBookmarkIcons } from "../src/transfer.js";

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function assertEqual(actual, expected, message) {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, received ${String(actual)}`);
  }
}

function isDeepEqual(left, right) {
  if (Object.is(left, right)) {
    return true;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) {
      return false;
    }
    return left.every((value, index) => isDeepEqual(value, right[index]));
  }
  if (left !== null && right !== null && typeof left === "object" && typeof right === "object") {
    if (Array.isArray(left) !== Array.isArray(right)) {
      return false;
    }
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    if (leftKeys.length !== rightKeys.length) {
      return false;
    }
    return leftKeys.every((key) => Object.prototype.hasOwnProperty.call(right, key) && isDeepEqual(left[key], right[key]));
  }
  return false;
}

function assertDeepEqual(actual, expected, message) {
  if (!isDeepEqual(actual, expected)) {
    throw new Error(`${message}: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`);
  }
}

function assertThrows(action, check, message) {
  let caught = null;
  try {
    action();
  } catch (error) {
    caught = error;
  }
  if (caught === null) {
    throw new Error(`${message}: expected an error`);
  }
  if (check && !check(caught)) {
    throw new Error(`${message}: unexpected error ${caught instanceof Error ? caught.message : String(caught)}`);
  }
  return caught;
}

function base64Encode(bytes) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let output = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index];
    const hasSecond = index + 1 < bytes.length;
    const hasThird = index + 2 < bytes.length;
    const second = hasSecond ? bytes[index + 1] : 0;
    const third = hasThird ? bytes[index + 2] : 0;
    const triple = (first << 16) | (second << 8) | third;
    output += alphabet[(triple >> 18) & 63];
    output += alphabet[(triple >> 12) & 63];
    output += hasSecond ? alphabet[(triple >> 6) & 63] : "=";
    output += hasThird ? alphabet[triple & 63] : "=";
  }
  return output;
}

function asciiBytes(text) {
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) {
    bytes[index] = text.charCodeAt(index) & 255;
  }
  return bytes;
}

function bytesToDataUrl(mime, bytes) {
  return `data:${mime};base64,${base64Encode(bytes)}`;
}

function makeLargePngDataUrl(byteLength) {
  const bytes = new Uint8Array(byteLength);
  const magic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let index = 0; index < magic.length; index += 1) {
    bytes[index] = magic[index];
  }
  return `data:image/png;base64,${base64Encode(bytes)}`;
}

function utf8Size(text) {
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

function totalIconBytes(icons) {
  let total = 0;
  for (const [key, value] of Object.entries(icons)) {
    total += utf8Size(key) + utf8Size(value);
  }
  return total;
}

const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PNG_DATA_URL = `data:image/png;base64,${PNG_BASE64}`;
const GIF_DATA_URL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
const SVG_BASE64 = base64Encode(asciiBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>"));
const SVG_DATA_URL = `data:image/svg+xml;base64,${SVG_BASE64}`;

export function runFaviconTests() {
  const tests = [];
  const test = (name, run) => {
    tests.push({ name, run });
  };

  test("safeFaviconData accepts verified base64 raster data URLs and rejects unsafe input", () => {
    assertEqual(safeFaviconData(PNG_DATA_URL), PNG_DATA_URL, "valid PNG data URL must round trip");
    assertEqual(safeFaviconData(`  DATA:IMAGE/PNG;BASE64,${PNG_BASE64}\n`), PNG_DATA_URL, "MIME and data header must normalize");
    assertEqual(safeFaviconData(GIF_DATA_URL), GIF_DATA_URL, "valid GIF data URL must round trip");

    const jpegDataUrl = bytesToDataUrl("image/jpeg", [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    const webpDataUrl = bytesToDataUrl("image/webp", [0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
    const icoDataUrl = bytesToDataUrl("image/x-icon", [0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x10, 0x10, 0x00, 0x00, 0x01, 0x00, 0x20, 0x00, 0x00, 0x00]);
    const vendorIcoDataUrl = bytesToDataUrl("image/vnd.microsoft.icon", [0x00, 0x00, 0x01, 0x00, 0x01, 0x00]);
    assertEqual(safeFaviconData(jpegDataUrl), jpegDataUrl, "valid JPEG magic must be accepted");
    assertEqual(safeFaviconData(webpDataUrl), webpDataUrl, "valid WebP magic must be accepted");
    assertEqual(safeFaviconData(icoDataUrl), icoDataUrl, "valid ICO magic must be accepted");
    assertEqual(safeFaviconData(vendorIcoDataUrl), vendorIcoDataUrl, "valid vendor ICO MIME must be accepted");

    assertEqual(safeFaviconData(SVG_DATA_URL), null, "SVG data URL must be rejected before decoding");
    assertEqual(safeFaviconData("data:image/svg+xml,<svg onload=\"alert(1)\"></svg>"), null, "raw SVG data URL must be rejected");
    assertEqual(safeFaviconData("https://example.com/favicon.ico"), null, "network URL must be rejected");
    assertEqual(safeFaviconData("http://example.com/favicon.png"), null, "HTTP URL must be rejected");
    assertEqual(safeFaviconData("data:image/png,plain"), null, "non-base64 data URL must be rejected");
    assertEqual(safeFaviconData(`data:image/png;charset=utf-8;base64,${PNG_BASE64}`), null, "extra media parameters must be rejected");
    assertEqual(safeFaviconData("data:image/png;base64,"), null, "empty payload must be rejected");
    assertEqual(safeFaviconData("data:image/png;base64,AAAAA"), null, "misaligned base64 must be rejected");
    assertEqual(safeFaviconData("data:image/png;base64,!!!!"), null, "invalid base64 characters must be rejected");
    assertEqual(safeFaviconData(PNG_DATA_URL.slice(0, -1)), null, "truncated base64 padding must be rejected");
    assertEqual(safeFaviconData(bytesToDataUrl("image/png", asciiBytes("not a png image"))), null, "invalid PNG magic must be rejected");
    assertEqual(safeFaviconData(bytesToDataUrl("image/jpeg", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), null, "PNG bytes with JPEG MIME must be rejected");
    assertEqual(safeFaviconData(bytesToDataUrl("image/png", [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])), null, "GIF bytes with PNG MIME must be rejected");
    assertEqual(safeFaviconData(bytesToDataUrl("image/x-icon", [0x00, 0x00, 0x02, 0x00, 0x01, 0x00])), null, "cursor magic must be rejected for ICO");
    assertEqual(safeFaviconData(bytesToDataUrl("image/webp", asciiBytes("RIFF\0\0\0\0WAVE"))), null, "non-WebP RIFF magic must be rejected");
    assertEqual(safeFaviconData(null), null, "null must be rejected");
    assertEqual(safeFaviconData(42), null, "non-string input must be rejected");

    const maximumIcon = makeLargePngDataUrl(49134);
    const oversizedIcon = makeLargePngDataUrl(49137);
    assertEqual(maximumIcon.length, 65534, "boundary fixture length");
    assertEqual(oversizedIcon.length, 65538, "oversized fixture length");
    assertEqual(safeFaviconData(maximumIcon), maximumIcon, "data URL up to 64 KiB must be accepted");
    assertEqual(safeFaviconData(oversizedIcon), null, "data URL over 64 KiB must be rejected");
  });

  test("local raster bytes encode safely without trusting the filename or MIME label", () => {
    const png = Uint8Array.from(atob(PNG_BASE64), character => character.charCodeAt(0));
    assertEqual(faviconDataFromBytes(png), PNG_DATA_URL, "PNG raster must be encoded with its detected type");
    assertEqual(faviconDataFromBytes(asciiBytes("<svg/>")), null, "SVG is not accepted");
    assertEqual(faviconDataFromBytes(new Uint8Array(50 * 1024)), null, "oversized files are rejected");
    assertEqual(faviconDataFromBytes(new Uint8Array()), null, "empty files are rejected");
  });

  test("explicit local icon replacement and removal affect only the exact address", () => {
    const first = "https://same.example/path?part=1";
    const next = "https://same.example/path?part=2";
    const original = { [first]: PNG_DATA_URL, [next]: GIF_DATA_URL };
    const replaced = setPageIcon(original, first, GIF_DATA_URL);
    assertDeepEqual(replaced, { [next]: GIF_DATA_URL, [first]: GIF_DATA_URL }, "only the exact address is replaced");
    assertEqual(original[first], PNG_DATA_URL, "original data is unchanged");
    assertDeepEqual(setPageIcon(replaced, first, null), { [next]: GIF_DATA_URL }, "removal preserves other addresses");
    assertThrows(() => setPageIcon(original, first, "https://remote.example/icon.png"), null, "remote icon is rejected");
    assertThrows(() => setPageIcon(original, "javascript:alert(1)", GIF_DATA_URL), null, "unsafe bookmark is rejected");
  });

  test("AKANE icon references are limited to the packaged catalog", () => {
    assertEqual(AKANE_ICONS.length, 84, "catalog size");
    assertEqual(new Set(AKANE_ICONS.map(icon => icon.id)).size, 84, "catalog IDs are unique");
    const url = "https://example.com/";
    const stored = setPageIcon({}, url, akaneIconValue("mono-code"));
    assertEqual(stored[url], "akane:mono-code", "reference is stored");
    assertEqual(mergePageIcons(stored, { [url]: PNG_DATA_URL }).icons[url], "akane:mono-code", "an import keeps the chosen icon");
    assertEqual(iconSource(stored[url], "light"), "icons/akane/mono-code-light.svg", "light variant");
    assertEqual(iconSource(stored[url], "dark"), "icons/akane/mono-code-dark.svg", "dark variant");
    assertEqual(iconSource(PNG_DATA_URL, "dark"), PNG_DATA_URL, "raster icons are unchanged");
    for (const value of ["akane:unknown", "akane:../cat", "akane:", "AKANE:mono-code"]) {
      assertEqual(safeIconValue(value), null, "rejected: " + value);
      assertThrows(() => setPageIcon({}, url, value), null, "cannot store " + value);
    }
    assertEqual(safeFaviconData("akane:mono-code"), null, "imported image data cannot be a reference");
  });

  test("normalizeIconUrl returns canonical HTTP(S) URLs and preserves path, query and hash", () => {
    assertEqual(
      normalizeIconUrl("  HTTPS://Example.COM:443/Path/File?b=2&a=1#Frag  "),
      "https://example.com/Path/File?b=2&a=1#Frag",
      "scheme, host and default port must canonicalize while preserving components"
    );
    assertEqual(normalizeIconUrl("http://Example.COM:80"), "http://example.com/", "default HTTP port must be removed");
    assertEqual(normalizeIconUrl("https://example.com"), "https://example.com/", "empty path must canonicalize");
    assertEqual(
      normalizeIconUrl("http://plain.example/path?x=1&y=2#section"),
      "http://plain.example/path?x=1&y=2#section",
      "plain HTTP path, query and hash must be preserved"
    );
    assertEqual(
      normalizeIconUrl("https://example.com/a/../b?x=1#h"),
      "https://example.com/b?x=1#h",
      "dot segments must canonicalize"
    );
    const canonical = normalizeIconUrl("https://example.com/path?x=1#h");
    assertEqual(normalizeIconUrl(canonical), canonical, "normalization must be idempotent");

    const rejected = [
      "",
      "   ",
      "not a url",
      "//example.com/",
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "ftp://files.example/",
      "file:///etc/passwd",
      "about:preferences",
      "chrome://browser/",
      "mailto:user@example.com",
      "https://",
      "https://exa\nmple.com/",
      "https://example.com/\u0000"
    ];
    for (const candidate of rejected) {
      assertEqual(normalizeIconUrl(candidate), null, `URL must be rejected: ${JSON.stringify(candidate)}`);
    }
    assertEqual(normalizeIconUrl(null), null, "null URL must be rejected");
    assertEqual(normalizeIconUrl(123), null, "non-string URL must be rejected");
  });

  test("mergePageIcons preserves existing icons, sanitizes entries and reports counts deterministically", () => {
    const current = {
      "https://Keep.Example:443/": PNG_DATA_URL,
      "https://keep.example/": GIF_DATA_URL,
      "javascript:alert(1)": PNG_DATA_URL,
      "https://svg.example/": SVG_DATA_URL,
      "https://keep-2.example/path?x=1#frag": GIF_DATA_URL
    };
    const incoming = {
      "https://keep.example/": GIF_DATA_URL,
      "https://Added.Example:443/Path?x=1#frag": GIF_DATA_URL,
      "https://added.example/Path?x=1#frag": PNG_DATA_URL,
      "https://remote.example/": "https://remote.example/favicon.ico",
      "ftp://bad.example/": PNG_DATA_URL
    };
    const currentSnapshot = JSON.stringify(current);
    const incomingSnapshot = JSON.stringify(incoming);
    const first = mergePageIcons(current, incoming);
    const second = mergePageIcons(current, incoming);
    assertDeepEqual(first, second, "merge must be deterministic");
    assertEqual(JSON.stringify(current), currentSnapshot, "current input must not be mutated");
    assertEqual(JSON.stringify(incoming), incomingSnapshot, "incoming input must not be mutated");
    assertEqual(Object.getPrototypeOf(first.icons), Object.prototype, "icons must be a plain object");
    assertDeepEqual(first.icons, {
      "https://keep.example/": PNG_DATA_URL,
      "https://keep-2.example/path?x=1#frag": GIF_DATA_URL,
      "https://added.example/Path?x=1#frag": GIF_DATA_URL
    }, "existing icons must be preserved and incoming sanitized");
    assertEqual(first.added, 1, "only the new canonical URL may be counted as added");
    assertEqual(first.skipped, 7, "invalid, duplicate and rejected entries must be counted as skipped");

    const empty = mergePageIcons(null, undefined);
    assertDeepEqual(empty, { icons: {}, added: 0, skipped: 0 }, "invalid sources must produce an empty plain object");

    let getterCalls = 0;
    const getterSource = {};
    Object.defineProperty(getterSource, "https://getter.example/", {
      enumerable: true,
      get() {
        getterCalls += 1;
        return PNG_DATA_URL;
      }
    });
    const getterResult = mergePageIcons(getterSource, {});
    assertEqual(getterCalls, 0, "accessor properties must not be invoked");
    assertDeepEqual(getterResult, { icons: {}, added: 0, skipped: 1 }, "accessor properties must be skipped");

    const pollutedSource = JSON.parse(`{"__proto__":"${PNG_DATA_URL}"}`);
    const pollutedResult = mergePageIcons(pollutedSource, {});
    assertDeepEqual(pollutedResult, { icons: {}, added: 0, skipped: 1 }, "prototype keys must be skipped");
    assertEqual(Object.getPrototypeOf(pollutedResult.icons), Object.prototype, "prototype must not be polluted");
    assertEqual({}.favicon, undefined, "global prototype must stay clean");
  });

  test("mergePageIcons enforces total UTF-8 budget while preserving existing entries first", () => {
    const largeIcon = makeLargePngDataUrl(49134);
    const existingKey = "https://existing.example/";
    const current = { [existingKey]: PNG_DATA_URL };
    const incoming = {};
    for (let index = 0; index < 40; index += 1) {
      incoming[`https://budget-${index}.example/`] = largeIcon;
    }
    const first = mergePageIcons(current, incoming);
    const second = mergePageIcons(current, incoming);
    assertDeepEqual(first, second, "budgeted merge must be deterministic");
    assertEqual(first.icons[existingKey], PNG_DATA_URL, "existing icon must survive the budget");
    assert(first.added > 0, "some incoming icons must fit the budget");
    assert(first.added < 40, "the budget must reject later incoming icons");
    assertEqual(first.added + first.skipped, 40, "every incoming entry must be added or skipped");
    assertEqual(Object.keys(first.icons).length, first.added + 1, "icons must contain existing plus added entries");
    assert(totalIconBytes(first.icons) <= 2 * 1024 * 1024, "total UTF-8 size must stay within 2 MiB");
    for (let index = 0; index < 40; index += 1) {
      const key = `https://budget-${index}.example/`;
      const present = Object.prototype.hasOwnProperty.call(first.icons, key);
      if (index < first.added) {
        assert(present, "earlier incoming icons must be kept deterministically");
      } else {
        assert(!present, "later incoming icons must be skipped once the budget fills");
      }
    }
  });

  test("extractEmbeddedBookmarkIcons matches Firefox HTML icons only for existing canonical URLs", () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1700000000">Toolbar</H3>
    <DL><p>
        <DT><A HREF="https://existing.example/path?a=1&amp;b=2#top" ADD_DATE="1700000001" LAST_MODIFIED="1700000002" ICON="${PNG_DATA_URL}">Existing</A>
        <DT><A HREF="https://existing.example/path?a=1&amp;b=2&amp;extra=1#top" ICON="${GIF_DATA_URL}">Query differs</A>
        <DT><A HREF="https://existing.example/path?a=1&amp;b=2#other" ICON="${GIF_DATA_URL}">Hash differs</A>
        <DT><A HREF="https://existing.example/other?a=1&amp;b=2#top" ICON="${GIF_DATA_URL}">Path differs</A>
        <DT><A HREF="https://icon-uri.example/" ICON_URI="https://remote.example/favicon.ico">Remote icon only</A>
        <DT><A HREF="https://svg.example/" ICON="${SVG_DATA_URL}">SVG icon</A>
        <DT><A HREF="https://remote-icon.example/" ICON="https://remote.example/favicon.png">Remote ICON</A>
        <DT><A HREF="https://not-existing.example/" ICON="${PNG_DATA_URL}">Not existing</A>
        <DT><A HREF="https://existing.example/path?a=1&amp;b=2#top" ICON="${GIF_DATA_URL}">Duplicate</A>
        <DT><A HREF="https://slash.example/" ICON="${GIF_DATA_URL}">Slash</A>
    </DL><p>
</DL><p>`;
    const existingUrls = [
      "HTTPS://Existing.Example:443/path?a=1&b=2#top",
      "https://icon-uri.example/",
      "https://svg.example/",
      "https://remote-icon.example/",
      "https://slash.example",
      null,
      42
    ];
    const result = extractEmbeddedBookmarkIcons(html, existingUrls);
    assertEqual(Object.getPrototypeOf(result.icons), Object.prototype, "extracted icons must be a plain object");
    assertDeepEqual(result.icons, {
      "https://existing.example/path?a=1&b=2#top": PNG_DATA_URL,
      "https://slash.example/": GIF_DATA_URL
    }, "only exact canonical existing matches with valid embedded raster icons must be extracted");
    assertEqual(result.matched, 2, "matched count must equal extracted icons");
    assertEqual(result.skipped, 3, "invalid and duplicate icons on existing URLs must be skipped");
    const serialized = JSON.stringify(result);
    assert(!serialized.includes("remote.example"), "ICON_URI and remote ICON values must not be included");
    assert(!serialized.includes("not-existing.example"), "non-existing bookmarks must not be included");
    assert(!serialized.includes("extra=1"), "non-matching query variants must not be included");
    assert(!serialized.includes("svg+xml"), "SVG data must not be included");

    const setResult = extractEmbeddedBookmarkIcons(html, new Set(["HTTPS://SLASH.EXAMPLE:443/"]));
    assertDeepEqual(setResult, {
      icons: { "https://slash.example/": GIF_DATA_URL },
      matched: 1,
      skipped: 0
    }, "Set inputs and canonical host variants must match");
    assertDeepEqual(extractEmbeddedBookmarkIcons(html, []), { icons: {}, matched: 0, skipped: 0 }, "empty existing URL list");
    assertDeepEqual(extractEmbeddedBookmarkIcons(html, null), { icons: {}, matched: 0, skipped: 0 }, "missing existing URL list");
  });

  test("extractEmbeddedBookmarkIcons ignores malicious tags, scripts, comments and remote resources", () => {
    const hadFetch = Object.prototype.hasOwnProperty.call(globalThis, "fetch");
    const originalFetch = globalThis.fetch;
    let replacedFetch = false;
    let fetchCalls = 0;
    const flagBefore = globalThis.__akaneFaviconScriptFlag;
    try {
      try {
        globalThis.fetch = () => {
          fetchCalls += 1;
          return Promise.reject(new Error("Network access is forbidden"));
        };
        replacedFetch = true;
      } catch (error) {
        replacedFetch = false;
      }
      const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
<DT><A HREF="https://safe.example/" ICON="${PNG_DATA_URL}">Safe</A>
<script>globalThis.__akaneFaviconScriptFlag = true; fetch("https://evil.example/icon.png"); const fake = '<DT><A HREF="https://script.example/" ICON="${PNG_DATA_URL}">Fake</A>';</script>
<style>body { background: url("https://evil.example/style.png"); }</style>
<!-- <DT><A HREF="https://comment.example/" ICON="${PNG_DATA_URL}">Commented</A> -->
<iframe src="https://evil.example/frame.html"><DT><A HREF="https://iframe.example/" ICON="${PNG_DATA_URL}">Framed</A></iframe>
<textarea><DT><A HREF="https://textarea.example/" ICON="${PNG_DATA_URL}">Text</A></textarea>
<noscript><DT><A HREF="https://noscript.example/" ICON="${PNG_DATA_URL}">NoScript</A></noscript>
<img src="https://evil.example/pixel.png" onerror="globalThis.__akaneFaviconScriptFlag = true">
<svg xmlns="http://www.w3.org/2000/svg"><a href="https://svg-injected.example/" icon="${PNG_DATA_URL}">SVG</a></svg>
<template><a href="https://template.example/" icon="${PNG_DATA_URL}">Template</a></template>
</DL><p>`;
      const existingUrls = [
        "https://safe.example/",
        "https://script.example/",
        "https://comment.example/",
        "https://iframe.example/",
        "https://textarea.example/",
        "https://noscript.example/",
        "https://svg-injected.example/",
        "https://template.example/"
      ];
      const result = extractEmbeddedBookmarkIcons(html, existingUrls);
      assertDeepEqual(result, {
        icons: { "https://safe.example/": PNG_DATA_URL },
        matched: 1,
        skipped: 0
      }, "only the inert bookmark anchor may be extracted");
      assertEqual(fetchCalls, 0, "extraction must not call fetch");
      assertEqual(globalThis.__akaneFaviconScriptFlag, flagBefore, "inline script must not execute");
    } finally {
      if (replacedFetch) {
        try {
          if (hadFetch) {
            globalThis.fetch = originalFetch;
          } else {
            delete globalThis.fetch;
          }
        } catch (error) {
          globalThis.fetch = originalFetch;
        }
      }
      try {
        if (flagBefore === undefined) {
          delete globalThis.__akaneFaviconScriptFlag;
        } else {
          globalThis.__akaneFaviconScriptFlag = flagBefore;
        }
      } catch (error) {
        globalThis.__akaneFaviconScriptFlag = flagBefore;
      }
    }
  });

  test("extractEmbeddedBookmarkIcons validates input size and bounds extracted output deterministically", () => {
    assertThrows(
      () => extractEmbeddedBookmarkIcons(null, []),
      (error) => error instanceof TypeError,
      "non-string HTML must be rejected"
    );
    assertThrows(
      () => extractEmbeddedBookmarkIcons("a".repeat(10 * 1024 * 1024 + 1), []),
      (error) => error instanceof RangeError,
      "HTML over 10 MiB must be rejected"
    );
    assertThrows(
      () => extractEmbeddedBookmarkIcons("\u00e9".repeat(5 * 1024 * 1024 + 1), []),
      (error) => error instanceof RangeError,
      "multi-byte HTML over 10 MiB must be rejected"
    );

    const largeIcon = makeLargePngDataUrl(49134);
    const existingUrls = [];
    let html = "<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL><p>\n";
    for (let index = 0; index < 40; index += 1) {
      const url = `https://icon-budget-${index}.example/`;
      existingUrls.push(url);
      html += `<DT><A HREF="${url}" ICON="${largeIcon}">Budget ${index}</A>\n`;
    }
    html += "</DL><p>";
    assert(html.length < 10 * 1024 * 1024, "budget fixture must fit the input limit");
    const first = extractEmbeddedBookmarkIcons(html, existingUrls);
    const second = extractEmbeddedBookmarkIcons(html, existingUrls);
    assertDeepEqual(first, second, "bounded extraction must be deterministic");
    assertEqual(Object.getPrototypeOf(first.icons), Object.prototype, "bounded icons must be a plain object");
    assert(first.matched > 0, "some icons must fit the extraction budget");
    assert(first.matched < 40, "the extraction budget must cap large icon counts");
    assertEqual(Object.keys(first.icons).length, first.matched, "matched count must equal extracted icons");
    assertEqual(first.matched + first.skipped, 40, "every matching icon must be matched or skipped");
    assert(totalIconBytes(first.icons) <= 2 * 1024 * 1024, "extracted total UTF-8 size must stay within 2 MiB");
    for (let index = 0; index < 40; index += 1) {
      const url = `https://icon-budget-${index}.example/`;
      const present = Object.prototype.hasOwnProperty.call(first.icons, url);
      if (index < first.matched) {
        assert(present, "earlier extracted icons must be kept deterministically");
      } else {
        assert(!present, "later extracted icons must be skipped once the budget fills");
      }
    }
  });

  const failures = [];
  let passed = 0;
  for (const item of tests) {
    try {
      item.run();
      passed += 1;
    } catch (error) {
      failures.push({
        name: item.name,
        message: error instanceof Error ? error.message : String(error)
      });
    }
  }
  if (failures.length > 0) {
    const details = failures.map((failure) => `${failure.name}: ${failure.message}`).join("; ");
    throw new Error(`Favicon tests failed (${failures.length}/${tests.length}): ${details}`);
  }
  return { passed, failed: 0, total: tests.length };
}
