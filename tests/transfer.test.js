import {
  exportBackupJson,
  exportBookmarksHtml,
  importIntoNewFolder,
  previewImport
} from "../src/transfer.js";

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

async function assertRejects(action, check, message) {
  let caught = null;
  try {
    await action();
  } catch (error) {
    caught = error;
  }
  if (caught === null) {
    throw new Error(`${message}: expected a rejection`);
  }
  if (check && !check(caught)) {
    throw new Error(`${message}: unexpected error ${caught instanceof Error ? caught.message : String(caught)}`);
  }
  return caught;
}

function copyMapValues(map) {
  return Array.from(map.values()).map((value) => ({ ...value }));
}

class FakeBookmarkService {
  constructor(options = {}) {
    const folders = options.folders || [];
    const bookmarks = options.bookmarks || [];
    this.folders = new Map();
    this.bookmarks = new Map();
    this.calls = [];
    this.nextId = 1;
    this.inFlight = 0;
    this.maxInFlight = 0;
    this.forbiddenCalls = 0;
    this.failure = options.failure || null;
    this.failureMessage = options.failureMessage || "Injected service failure";
    this.folders.set("root", { id: "root", parentId: null, title: "Root" });
    for (const folder of folders) {
      this.folders.set(folder.id, { ...folder });
    }
    for (const bookmark of bookmarks) {
      this.bookmarks.set(bookmark.id, { ...bookmark });
    }
  }

  async createFolder(payload) {
    return this.perform("createFolder", payload, () => {
      const id = `folder-${this.nextId}`;
      this.nextId += 1;
      this.folders.set(id, { id, parentId: payload.parentId, title: payload.title });
      return { id };
    });
  }

  async createBookmark(payload) {
    return this.perform("createBookmark", payload, () => {
      const id = `bookmark-${this.nextId}`;
      this.nextId += 1;
      this.bookmarks.set(id, {
        id,
        parentId: payload.parentId,
        title: payload.title,
        url: payload.url
      });
      return { id };
    });
  }

  async perform(kind, payload, create) {
    const call = { kind, payload: { ...payload } };
    this.calls.push(call);
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      await Promise.resolve();
      if (this.failure !== null && this.failure(kind, call.payload, this.calls.length)) {
        throw new Error(this.failureMessage);
      }
      return create();
    } finally {
      this.inFlight -= 1;
    }
  }

  async remove() {
    this.forbiddenCalls += 1;
    throw new Error("remove must not be called");
  }

  async update() {
    this.forbiddenCalls += 1;
    throw new Error("update must not be called");
  }

  async removeTree() {
    this.forbiddenCalls += 1;
    throw new Error("removeTree must not be called");
  }

  async move() {
    this.forbiddenCalls += 1;
    throw new Error("move must not be called");
  }
}

function makeNestedBackup(folderDepth, includeBookmark) {
  let node = includeBookmark ? { title: "Leaf", url: "https://leaf.example/" } : { title: "Leaf Folder", children: [] };
  for (let index = folderDepth; index > 0; index -= 1) {
    node = { title: `Folder ${index}`, children: [node] };
  }
  return JSON.stringify({
    format: "akane-bookmark-backup",
    version: 1,
    metadata: {},
    roots: [node]
  });
}

export async function runTransferTests() {
  const tests = [];
  const test = (name, run) => {
    tests.push({ name, run });
  };

  test("exportBookmarksHtml escapes text and attributes while preserving hierarchy and native URLs", () => {
    const tree = [
      {
        title: "Folder <One> & \"quoted\"",
        children: [
          {
            title: "Safe <link> & \"quote\" 'apos'",
            url: "https://example.com/path?a=1&b=\"two\"<x>",
            metadata: { tags: ["work & \"tag\"", "a<b"], favorite: true }
          },
          { title: "Unsafe JS", url: "javascript:alert('x')" },
          { title: "Unsafe Data", url: "data:text/html,<script>alert(1)</script>" }
        ]
      },
      { title: "Root bookmark", url: "https://root.example/" }
    ];
    const html = exportBookmarksHtml(tree);
    assert(html.startsWith("<!DOCTYPE NETSCAPE-Bookmark-file-1>\n"), "Netscape doctype must be present");
    assert(html.includes("<DT><H3>Folder &lt;One&gt; &amp; &quot;quoted&quot;</H3>"), "folder title must be escaped");
    assert(html.includes("HREF=\"https://example.com/path?a=1&amp;b=&quot;two&quot;&lt;x&gt;\""), "HREF must escape attribute characters");
    assert(html.includes("TAGS=\"work &amp; &quot;tag&quot;,a&lt;b\""), "TAGS must escape attribute characters");
    assert(html.includes("FAVORITE=\"true\""), "favorite metadata must be exported to HTML");
    assert(html.includes("HREF=\"javascript:alert(&#39;x&#39;)\""), "unsafe URL must remain in exported copy");
    assert(html.includes("HREF=\"data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;\""), "data URL must remain escaped in exported copy");
    assert(!html.includes("<script>"), "raw script markup must not be emitted");
    assert(html.indexOf("Folder &lt;One&gt;") < html.indexOf("Root bookmark"), "hierarchy order must be retained");
    const preview = previewImport(html, "html");
    assertEqual(preview.folders, 1, "exported HTML folder count");
    assertEqual(preview.bookmarks, 2, "safe exported HTML bookmark count");
    assertEqual(preview.skipped, 2, "unsafe exported HTML URLs must be skipped on import");
    assertDeepEqual(preview.roots, [
      {
        title: "Folder <One> & \"quoted\"",
        children: [
          {
            title: "Safe <link> & \"quote\" 'apos'",
            url: "https://example.com/path?a=1&b=\"two\"<x>",
            metadata: { tags: ["work & \"tag\"", "a<b"], favorite: true }
          }
        ]
      },
      { title: "Root bookmark", url: "https://root.example/" }
    ], "exported HTML must round trip safe nodes");
  });

  test("previewImport parses Firefox and Chrome Netscape HTML and skips unsafe URLs", () => {
    const flagBefore = globalThis.__akaneTransferScriptFlag;
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1700000000" PERSONAL_TOOLBAR_FOLDER="true">Toolbar &amp; More</H3>
    <DL><p>
        <DT><A HREF="https://example.com/?a=1&amp;b=2" ADD_DATE="1700000001" TAGS="alpha, beta ,alpha">Example &#39;One&#39; &lt;Safe&gt;</A>
        <DT><A HREF="https://entity.example/?a=1&amp;b=2">Fish &amp; Chips &#x27;n&#x27; &#128512; &nbsp; &unknown;</A>
        <DT><A HREF="javascript:alert(1)">Unsafe JS</A>
        <DT><A HREF="data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;">Unsafe Data</A>
        <DT><A HREF="file:///etc/passwd">Unsafe File</A>
        <DT><A HREF="about:preferences">Unsafe About</A>
        <DT><A HREF="chrome://browser/content/">Unsafe Chrome</A>
        <DT><A HREF="ftp://files.example/">Unsafe FTP</A>
        <DT><A HREF="http://plain.example/path?x=&#x26;y">Plain HTTP</A>
        <DT><A HREF="https://dup.example/">Duplicate title</A>
        <DT><A HREF="https://dup.example/2">Duplicate title</A>
    </DL><p>
    <DT><H3>Empty Folder</H3>
    <DT><H3>Second Folder</H3>
    <DL><p>
        <DT><A HREF='https://single.example/'>Single quoted</A>
    </DL><p>
    <DT><A HREF="https://root.example/">Root Level</A>
</DL><p>
<script>globalThis.__akaneTransferScriptFlag = true; const fake = '<DT><A HREF="https://evil.example/">Evil</A>';</script>
<img src="https://tracker.example/pixel" onerror="globalThis.__akaneTransferScriptFlag = true">
<iframe src="https://frame.example/"><DT><A HREF="https://frame-bookmark.example/">Frame</A></iframe>
<!-- <DT><A HREF="https://comment.example/">Commented</A> -->
`;
    const preview = previewImport(html, "html");
    assertEqual(globalThis.__akaneTransferScriptFlag, flagBefore, "script content must not execute");
    assertEqual(preview.folders, 3, "Netscape folder count");
    assertEqual(preview.bookmarks, 7, "Netscape safe bookmark count");
    assertEqual(preview.skipped, 6, "Netscape unsafe bookmark count");
    assertEqual(preview.warnings.length, 6, "each skipped bookmark must produce a warning");
    assertEqual(preview.roots.length, 4, "top level root count");
    assertDeepEqual(preview.roots[0], {
      title: "Toolbar & More",
      children: [
        {
          title: "Example 'One' <Safe>",
          url: "https://example.com/?a=1&b=2",
          metadata: { tags: ["alpha", "beta"], favorite: false }
        },
        {
          title: "Fish & Chips 'n' \ud83d\ude00 \u00a0 &unknown;",
          url: "https://entity.example/?a=1&b=2"
        },
        {
          title: "Plain HTTP",
          url: "http://plain.example/path?x=&y"
        },
        {
          title: "Duplicate title",
          url: "https://dup.example/"
        },
        {
          title: "Duplicate title",
          url: "https://dup.example/2"
        }
      ]
    }, "toolbar folder must preserve accepted nodes and metadata");
    assertDeepEqual(preview.roots[1], { title: "Empty Folder", children: [] }, "empty folder must be preserved");
    assertDeepEqual(preview.roots[2], {
      title: "Second Folder",
      children: [{ title: "Single quoted", url: "https://single.example/" }]
    }, "single quoted attributes must parse");
    assertDeepEqual(preview.roots[3], { title: "Root Level", url: "https://root.example/" }, "root level bookmark must parse");
    const serialized = JSON.stringify(preview.roots);
    assert(!serialized.includes("evil.example"), "script content must not become a bookmark");
    assert(!serialized.includes("tracker.example"), "image source must not become a bookmark");
    assert(!serialized.includes("frame.example"), "iframe content must not become a bookmark");
    assert(!serialized.includes("comment.example"), "HTML comments must not become bookmarks");
  });

  test("previewImport never touches the live document, network or remote scripts", () => {
    const hadFetch = Object.prototype.hasOwnProperty.call(globalThis, "fetch");
    const originalFetch = globalThis.fetch;
    let replacedFetch = false;
    let fetchCalls = 0;
    const documentObject = typeof globalThis.document !== "undefined" ? globalThis.document : null;
    const bodyBefore = documentObject !== null && documentObject.body !== null && documentObject.body !== undefined ? documentObject.body.innerHTML : null;
    const flagBefore = globalThis.__akaneTransferLiveFlag;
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
<DT><H3>Safe</H3>
<DL><p>
<DT><A HREF="https://safe.example/">Safe Bookmark</A>
<script>globalThis.__akaneTransferLiveFlag = true; document.body.innerHTML = "changed"; fetch("https://evil.example/script.js");</script>
<img src="https://evil.example/image.png" onerror="globalThis.__akaneTransferLiveFlag = true">
<iframe src="https://evil.example/frame.html"></iframe>
<link rel="stylesheet" href="https://evil.example/style.css">
</DL><p>
</DL><p>`;
      const preview = previewImport(html);
      assertEqual(preview.bookmarks, 1, "only the safe bookmark must be parsed");
      assertEqual(fetchCalls, 0, "preview parsing must not call fetch");
      assertEqual(globalThis.__akaneTransferLiveFlag, flagBefore, "remote script must not run");
      if (documentObject !== null && bodyBefore !== null) {
        assertEqual(documentObject.body.innerHTML, bodyBefore, "live document must stay unchanged");
      }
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
          delete globalThis.__akaneTransferLiveFlag;
        } else {
          globalThis.__akaneTransferLiveFlag = flagBefore;
        }
      } catch (error) {
        globalThis.__akaneTransferLiveFlag = flagBefore;
      }
    }
  });

  test("exportBackupJson produces a versioned copy with tags and favorite", () => {
    const tree = [
      {
        title: "Backup Folder",
        children: [
          {
            title: "Tagged",
            url: "https://tagged.example/",
            metadata: { tags: ["work", " fav ", "work"], favorite: true }
          },
          { title: "Unsafe JSON", url: "javascript:alert(1)" },
          {
            title: "Empty Meta",
            url: "http://empty.example/",
            metadata: { tags: [], favorite: false }
          }
        ]
      }
    ];
    const raw = exportBackupJson(tree, { source: "unit-test", revision: 2 });
    const backup = JSON.parse(raw);
    assertEqual(backup.format, "akane-bookmark-backup", "backup format");
    assertEqual(backup.version, 1, "backup version");
    assertDeepEqual(backup.metadata, { source: "unit-test", revision: 2 }, "backup top level metadata");
    assertDeepEqual(backup.roots, [
      {
        title: "Backup Folder",
        children: [
          {
            title: "Tagged",
            url: "https://tagged.example/",
            metadata: { tags: ["work", "fav"], favorite: true }
          },
          { title: "Unsafe JSON", url: "javascript:alert(1)" },
          {
            title: "Empty Meta",
            url: "http://empty.example/",
            metadata: { tags: [], favorite: false }
          }
        ]
      }
    ], "backup must preserve metadata and unsafe URLs");
    const preview = previewImport(raw);
    assertEqual(preview.folders, 1, "JSON backup folder count");
    assertEqual(preview.bookmarks, 2, "JSON backup safe bookmark count");
    assertEqual(preview.skipped, 1, "JSON backup unsafe bookmark count");
    assertEqual(preview.warnings.length, 1, "JSON backup skip warning count");
    assertDeepEqual(preview.roots, [
      {
        title: "Backup Folder",
        children: [
          {
            title: "Tagged",
            url: "https://tagged.example/",
            metadata: { tags: ["work", "fav"], favorite: true }
          },
          {
            title: "Empty Meta",
            url: "http://empty.example/",
            metadata: { tags: [], favorite: false }
          }
        ]
      }
    ], "JSON preview must normalize accepted nodes");
    const minimal = JSON.parse(exportBackupJson([]));
    assertDeepEqual(minimal, {
      format: "akane-bookmark-backup",
      version: 1,
      metadata: {},
      roots: []
    }, "empty backup must have default metadata");
  });

  test("previewImport rejects malformed JSON, unknown versions and invalid structures", () => {
    assertThrows(() => previewImport("{not valid json", "json"), (error) => /Malformed JSON/.test(error.message), "malformed JSON");
    assertThrows(() => previewImport(JSON.stringify({ version: 2, roots: [] }), "json"), (error) => /version/i.test(error.message), "unknown version");
    assertThrows(() => previewImport(JSON.stringify({ version: 1, format: "other", roots: [] }), "json"), (error) => /format/i.test(error.message), "unknown format");
    assertThrows(() => previewImport(JSON.stringify({ version: 1, roots: {} }), "json"), (error) => error instanceof Error, "roots must be array");
    assertThrows(() => previewImport(JSON.stringify({ version: 1, roots: [{ title: "Bad", url: 123 }] }), "json"), (error) => error instanceof TypeError, "url must be string");
    assertThrows(() => previewImport(JSON.stringify({ version: 1, roots: [{ title: "Bad", url: "https://ok.example/", metadata: { tags: "nope" } }] }), "json"), (error) => error instanceof TypeError, "tags must be array");
    assertThrows(() => previewImport(JSON.stringify({ version: 1, roots: [{ title: "Both", url: "https://ok.example/", children: [] }] }), "json"), (error) => error instanceof TypeError, "node cannot be folder and bookmark");
    assertThrows(() => previewImport("<DL></DL>", "xml"), (error) => /format/i.test(error.message), "unknown import format");
    assertThrows(() => previewImport("plain text"), (error) => /determine/i.test(error.message), "unknown auto format");
    assertThrows(() => previewImport(42), (error) => error instanceof TypeError, "text must be string");
    assertThrows(() => exportBookmarksHtml([{ title: "x", url: 5 }]), (error) => error instanceof TypeError, "export url must be string");
    assertThrows(() => exportBookmarksHtml([{ title: "x", url: "https://x.example/", children: [] }]), (error) => error instanceof TypeError, "export node cannot be both types");
    assertThrows(() => exportBackupJson([], null), (error) => error instanceof TypeError, "backup metadata must be object");
  });

  test("previewImport enforces UTF-8 input, node count and depth limits", () => {
    assertThrows(() => previewImport("a".repeat(10 * 1024 * 1024 + 1)), (error) => error instanceof RangeError, "ASCII input over 10 MiB");
    assertThrows(() => previewImport("\u00e9".repeat(5 * 1024 * 1024 + 1), "json"), (error) => error instanceof RangeError, "UTF-8 input over 10 MiB");
    const validDeep = previewImport(makeNestedBackup(63, true), "json");
    assertEqual(validDeep.folders, 63, "depth 64 bookmark must be allowed");
    assertEqual(validDeep.bookmarks, 1, "depth 64 bookmark count");
    assertThrows(() => previewImport(makeNestedBackup(64, true), "json"), (error) => error instanceof RangeError, "depth 65 bookmark must be rejected");
    let deepHtml = "<DL><p>";
    for (let index = 0; index < 64; index += 1) {
      deepHtml += `<DT><H3>F${index}</H3><DL><p>`;
    }
    deepHtml += "<DT><A HREF=\"https://deep.example/\">Deep</A>";
    for (let index = 0; index < 64; index += 1) {
      deepHtml += "</DL><p>";
    }
    deepHtml += "</DL><p>";
    assertThrows(() => previewImport(deepHtml, "html"), (error) => error instanceof RangeError, "HTML depth 65 must be rejected");
    const manyNodes = [];
    for (let index = 0; index < 50001; index += 1) {
      manyNodes.push({ title: "n", url: "https://example.com/" });
    }
    const tooManyBackup = JSON.stringify({ version: 1, roots: manyNodes });
    assertThrows(() => previewImport(tooManyBackup, "json"), (error) => error instanceof RangeError, "50001 nodes must be rejected");
  });

  test("previewImport detects formats automatically and handles JSON BOM", () => {
    const json = exportBackupJson([
      {
        title: "A",
        url: "https://a.example/",
        metadata: { tags: ["t"], favorite: true }
      }
    ]);
    const fromJson = previewImport(json);
    assertDeepEqual(fromJson, previewImport(json, " JSON "), "explicit and automatic JSON detection must match");
    assertDeepEqual(previewImport(`\ufeff${json}`, "json"), fromJson, "JSON BOM with explicit format");
    assertDeepEqual(previewImport(`\ufeff${json}`), fromJson, "JSON BOM with automatic format");
    assertDeepEqual(fromJson.roots, [
      {
        title: "A",
        url: "https://a.example/",
        metadata: { tags: ["t"], favorite: true }
      }
    ], "JSON metadata must round trip");
    const html = exportBookmarksHtml([{ title: "H", url: "https://h.example/" }]);
    const fromHtml = previewImport(html);
    assertDeepEqual(fromHtml, previewImport(html, "HTML"), "explicit and automatic HTML detection must match");
    assertDeepEqual(fromHtml, previewImport(html, "netscape"), "netscape alias must match HTML");
  });

  test("importIntoNewFolder creates a wrapper and all nodes sequentially with new metadata ids", async () => {
    const source = [
      {
        title: "Imported Root",
        children: [
          {
            title: "Duplicate",
            children: [
              {
                title: "Same Title",
                url: "https://one.example/",
                metadata: { tags: ["alpha", "beta"], favorite: true }
              },
              { title: "Same Title", url: "https://two.example/" }
            ]
          },
          {
            title: "Duplicate",
            children: [{ title: "Nested", url: "http://three.example/" }]
          },
          {
            title: "Top Level",
            url: "https://four.example/",
            metadata: { tags: ["solo"], favorite: false }
          }
        ]
      },
      { title: "Loose", url: "https://five.example/" }
    ];
    const preview = previewImport(exportBackupJson(source), "json");
    const service = new FakeBookmarkService({
      folders: [{ id: "existing-folder", parentId: "root", title: "Existing" }],
      bookmarks: [{ id: "existing-bookmark", parentId: "existing-folder", title: "Keep Me", url: "https://keep.example/" }]
    });
    const beforeFolders = copyMapValues(service.folders);
    const beforeBookmarks = copyMapValues(service.bookmarks);
    const result = await importIntoNewFolder(service, preview, {
      parentId: "existing-folder",
      title: "Imported Wrapper"
    });
    assertDeepEqual(service.calls, [
      { kind: "createFolder", payload: { parentId: "existing-folder", title: "Imported Wrapper" } },
      { kind: "createFolder", payload: { parentId: "folder-1", title: "Imported Root" } },
      { kind: "createFolder", payload: { parentId: "folder-2", title: "Duplicate" } },
      { kind: "createBookmark", payload: { parentId: "folder-3", title: "Same Title", url: "https://one.example/" } },
      { kind: "createBookmark", payload: { parentId: "folder-3", title: "Same Title", url: "https://two.example/" } },
      { kind: "createFolder", payload: { parentId: "folder-2", title: "Duplicate" } },
      { kind: "createBookmark", payload: { parentId: "folder-6", title: "Nested", url: "http://three.example/" } },
      { kind: "createBookmark", payload: { parentId: "folder-2", title: "Top Level", url: "https://four.example/" } },
      { kind: "createBookmark", payload: { parentId: "folder-1", title: "Loose", url: "https://five.example/" } }
    ], "service calls must be sequential and depth first");
    assertDeepEqual(result, {
      folderId: "folder-1",
      createdFolders: 3,
      createdBookmarks: 5,
      metadata: {
        "bookmark-4": { tags: ["alpha", "beta"], favorite: true },
        "bookmark-8": { tags: ["solo"], favorite: false }
      }
    }, "import result must report counts and metadata keyed by new ids");
    for (const folder of beforeFolders) {
      assertDeepEqual(service.folders.get(folder.id), folder, "existing folder must remain unchanged");
    }
    for (const bookmark of beforeBookmarks) {
      assertDeepEqual(service.bookmarks.get(bookmark.id), bookmark, "existing bookmark must remain unchanged");
    }
    assertEqual(service.folders.size, beforeFolders.length + 4, "wrapper and three imported folders must be created");
    assertEqual(service.bookmarks.size, beforeBookmarks.length + 5, "five imported bookmarks must be created");
    const duplicateFolders = Array.from(service.folders.values()).filter((folder) => folder.title === "Duplicate");
    assertEqual(duplicateFolders.length, 2, "duplicate folder titles must both be created");
    assert(duplicateFolders[0].id !== duplicateFolders[1].id, "duplicate folders must receive distinct ids");
    const duplicateBookmarks = Array.from(service.bookmarks.values()).filter((bookmark) => bookmark.title === "Same Title");
    assertEqual(duplicateBookmarks.length, 2, "duplicate bookmark titles must both be created");
    assertDeepEqual(duplicateBookmarks.map((bookmark) => bookmark.url), ["https://one.example/", "https://two.example/"], "duplicate bookmark URLs must be preserved");
    assertEqual(service.forbiddenCalls, 0, "destructive or mutating service methods must not be called");
    assertEqual(service.maxInFlight, 1, "service calls must be sequential");
    for (const call of service.calls) {
      if (call.kind === "createFolder") {
        assertDeepEqual(Object.keys(call.payload).sort(), ["parentId", "title"], "folder payload shape");
      } else {
        assertDeepEqual(Object.keys(call.payload).sort(), ["parentId", "title", "url"], "bookmark payload shape");
      }
    }
  });

  test("importIntoNewFolder validates the entire preview and options before creating anything", async () => {
    const invalidPreviews = [
      {
        roots: [
          { title: "Good", url: "https://good.example/" },
          { title: "Bad", url: "javascript:alert(1)" }
        ],
        folders: 0,
        bookmarks: 2,
        skipped: 0,
        warnings: []
      },
      { roots: [{ title: "Bad Folder", children: "nope" }] },
      { roots: [{ title: "Bad Meta", url: "https://ok.example/", metadata: { favorite: "yes" } }] },
      { roots: [{ title: "Missing URL" }] },
      { roots: [{ title: "Both", url: "https://ok.example/", children: [] }] },
      { roots: "not-an-array" },
      null
    ];
    for (let index = 0; index < invalidPreviews.length; index += 1) {
      const service = new FakeBookmarkService({
        folders: [{ id: "existing", parentId: "root", title: "Existing" }],
        bookmarks: [{ id: "existing-bookmark", parentId: "existing", title: "Existing", url: "https://existing.example/" }]
      });
      const beforeFolders = copyMapValues(service.folders);
      const beforeBookmarks = copyMapValues(service.bookmarks);
      await assertRejects(() => importIntoNewFolder(service, invalidPreviews[index], {
        parentId: "existing",
        title: "Wrapper"
      }), null, `invalid preview ${index}`);
      assertEqual(service.calls.length, 0, `invalid preview ${index} must not call the service`);
      assertDeepEqual(copyMapValues(service.folders), beforeFolders, `invalid preview ${index} must not change folders`);
      assertDeepEqual(copyMapValues(service.bookmarks), beforeBookmarks, `invalid preview ${index} must not change bookmarks`);
    }
    const goodPreview = previewImport(exportBackupJson([
      { title: "Good", url: "https://good.example/" }
    ]), "json");
    const service = new FakeBookmarkService();
    await assertRejects(() => importIntoNewFolder(service, goodPreview, {
      parentId: "",
      title: "Wrapper"
    }), null, "empty parentId must be rejected");
    await assertRejects(() => importIntoNewFolder(service, goodPreview, {
      parentId: "root",
      title: ""
    }), null, "empty title must be rejected");
    await assertRejects(() => importIntoNewFolder({
      createFolder: () => ({ id: "x" })
    }, goodPreview, {
      parentId: "root",
      title: "Wrapper"
    }), null, "service missing createBookmark must be rejected");
    assertEqual(service.calls.length, 0, "invalid options must not call the service");
  });

  test("importIntoNewFolder reports partial failures with wrapper id, counts and remaining work", async () => {
    const preview = previewImport(exportBackupJson([
      {
        title: "Folder A",
        children: [
          { title: "First", url: "https://first.example/" },
          { title: "Second", url: "https://second.example/" },
          { title: "Third", url: "https://third.example/" }
        ]
      },
      { title: "After", url: "https://after.example/" }
    ]), "json");
    const partialService = new FakeBookmarkService({
      failure: (kind, payload) => kind === "createBookmark" && payload.title === "Second"
    });
    const failure = await assertRejects(() => importIntoNewFolder(partialService, preview, {
      parentId: "root",
      title: "Wrapper"
    }), null, "partial failure");
    assert(failure instanceof Error, "partial failure must be an Error");
    assertEqual(failure.code, "IMPORT_PARTIAL_FAILURE", "partial failure code");
    assertEqual(failure.folderId, "folder-1", "wrapper id must be reported");
    assertEqual(failure.createdFolders, 1, "created folder count");
    assertEqual(failure.createdBookmarks, 1, "created bookmark count");
    assertEqual(failure.remaining, 3, "remaining node count");
    assertEqual(failure.remainingFolders, 0, "remaining folder count");
    assertEqual(failure.remainingBookmarks, 3, "remaining bookmark count");
    assertDeepEqual(failure.remainingItems, [
      { kind: "bookmark", title: "Second", url: "https://second.example/" },
      { kind: "bookmark", title: "Third", url: "https://third.example/" },
      { kind: "bookmark", title: "After", url: "https://after.example/" }
    ], "remaining items must be reported");
    assert(failure.cause instanceof Error, "failure cause must be retained");
    assertEqual(partialService.calls.length, 4, "import must stop at the failing call");
    assertDeepEqual(partialService.folders.get("folder-1"), {
      id: "folder-1",
      parentId: "root",
      title: "Wrapper"
    }, "wrapper must remain after partial failure");
    assertDeepEqual(partialService.folders.get("folder-2"), {
      id: "folder-2",
      parentId: "folder-1",
      title: "Folder A"
    }, "created folder must remain after partial failure");
    assertDeepEqual(partialService.bookmarks.get("bookmark-3"), {
      id: "bookmark-3",
      parentId: "folder-2",
      title: "First",
      url: "https://first.example/"
    }, "created bookmark must remain after partial failure");
    assertEqual(partialService.folders.size, 3, "no folders may be removed on failure");
    assertEqual(partialService.bookmarks.size, 1, "failed and later bookmarks must not be created");
    assertEqual(partialService.forbiddenCalls, 0, "no rollback or deletion may be attempted");
    const wrapperService = new FakeBookmarkService({
      failure: (kind, payload) => kind === "createFolder" && payload.title === "Blocked Wrapper"
    });
    const wrapperFailure = await assertRejects(() => importIntoNewFolder(wrapperService, preview, {
      parentId: "root",
      title: "Blocked Wrapper"
    }), null, "wrapper failure");
    assertEqual(wrapperFailure.code, "IMPORT_WRAPPER_FAILURE", "wrapper failure code");
    assertEqual(wrapperFailure.folderId, null, "wrapper failure has no folder id");
    assertEqual(wrapperFailure.createdFolders, 0, "wrapper failure created folder count");
    assertEqual(wrapperFailure.createdBookmarks, 0, "wrapper failure created bookmark count");
    assertEqual(wrapperFailure.remaining, 5, "wrapper failure remaining node count");
    assertEqual(wrapperFailure.remainingFolders, 1, "wrapper failure remaining folder count");
    assertEqual(wrapperFailure.remainingBookmarks, 4, "wrapper failure remaining bookmark count");
    assertEqual(wrapperService.calls.length, 1, "wrapper failure must not continue");
    assertEqual(wrapperService.folders.size, 1, "wrapper failure must not create folders");
    assertEqual(wrapperService.bookmarks.size, 0, "wrapper failure must not create bookmarks");
    assertEqual(wrapperService.forbiddenCalls, 0, "wrapper failure must not roll back");
  });

  test("importIntoNewFolder creates only the wrapper for an empty preview and accepts string ids", async () => {
    const service = {
      folders: [],
      bookmarks: [],
      async createFolder(payload) {
        const id = `s-folder-${this.folders.length + 1}`;
        this.folders.push({ id, ...payload });
        return id;
      },
      async createBookmark(payload) {
        const id = `s-bookmark-${this.bookmarks.length + 1}`;
        this.bookmarks.push({ id, ...payload });
        return id;
      }
    };
    const preview = previewImport(exportBackupJson([]), "json");
    assertDeepEqual(preview, {
      roots: [],
      folders: 0,
      bookmarks: 0,
      skipped: 0,
      warnings: []
    }, "empty backup preview");
    const result = await importIntoNewFolder(service, preview, {
      parentId: "root",
      title: "Empty Wrapper"
    });
    assertDeepEqual(result, {
      folderId: "s-folder-1",
      createdFolders: 0,
      createdBookmarks: 0,
      metadata: {}
    }, "empty import result");
    assertDeepEqual(service.folders, [
      { id: "s-folder-1", parentId: "root", title: "Empty Wrapper" }
    ], "empty import must create only the wrapper");
    assertDeepEqual(service.bookmarks, [], "empty import must not create bookmarks");
  });

  const failures = [];
  let passed = 0;
  for (const item of tests) {
    try {
      await item.run();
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
    throw new Error(`Transfer tests failed (${failures.length}/${tests.length}): ${details}`);
  }
  return { passed, failed: 0, total: tests.length };
}
