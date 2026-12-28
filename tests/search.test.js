import {
  buildSearchIndex,
  searchBookmarks,
  findDuplicates,
  suggestFolders
} from '../src/search.js';

function formatValue(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b) return false;
  if (a && b && typeof a === 'object') {
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i += 1) {
        if (!deepEqual(a[i], b[i])) return false;
      }
      return true;
    }
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (let i = 0; i < keysA.length; i += 1) {
      const key = keysA[i];
      if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
      if (!deepEqual(a[key], b[key])) return false;
    }
    return true;
  }
  return false;
}

function assert(condition, message) {
  if (!condition) throw new Error(message || 'assertion failed');
}

function assertEqual(actual, expected, message) {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message || 'assertEqual failed'}: expected ${formatValue(expected)}, got ${formatValue(actual)}`);
  }
}

function assertDeepEqual(actual, expected, message) {
  if (!deepEqual(actual, expected)) {
    throw new Error(`${message || 'assertDeepEqual failed'}: expected ${formatValue(expected)}, got ${formatValue(actual)}`);
  }
}

function ids(rows) {
  return rows.map((row) => row.id);
}

function sortedIds(rows) {
  return ids(rows).slice().sort();
}

function clock() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function createFixture() {
  const tree = [{
    id: 'root',
    title: 'Firefox Root',
    type: 'folder',
    children: [
      {
        id: 'menu',
        title: 'Bookmarks Menu',
        type: 'folder',
        children: [
          {
            id: 'f-work',
            title: 'Trabajo',
            type: 'folder',
            children: [
              {
                id: 'f-dev',
                title: 'Desarrollo',
                type: 'folder',
                children: [
                  {
                    id: 'bm-docs',
                    title: 'Documentación de Google',
                    url: 'https://docs.google.com/document/d/abc?x=1#top',
                    type: 'bookmark',
                    dateAdded: 100
                  },
                  { id: 'sep-1', title: '---', type: 'separator' }
                ]
              },
              {
                id: 'bm-inbox',
                title: 'Bandeja',
                url: 'https://Example.COM/inbox?folder=1#h',
                type: 'bookmark',
                dateAdded: 200
              }
            ]
          },
          {
            id: 'f-home',
            title: 'Casa',
            type: 'folder',
            children: [
              {
                id: 'bm-news',
                title: 'Noticias',
                url: 'https://news.example.org/world',
                type: 'bookmark',
                dateAdded: 300
              }
            ]
          }
        ]
      },
      {
        id: 'toolbar',
        title: 'Bookmarks Toolbar',
        type: 'folder',
        children: [
          {
            id: 'bm-dup1',
            title: 'Ejemplo uno',
            url: 'https://example.com/path?a=1#frag',
            type: 'bookmark',
            dateAdded: 400
          },
          {
            id: 'bm-dup2',
            title: 'Ejemplo dos',
            url: 'HTTPS://EXAMPLE.COM:443/path?a=1#frag',
            type: 'bookmark',
            dateAdded: 401
          },
          {
            id: 'bm-samepath',
            title: 'Mismo path distinto query',
            url: 'https://example.com/path?a=2#frag',
            type: 'bookmark',
            dateAdded: 402
          },
          {
            id: 'bm-samequery',
            title: 'Mismo query distinto fragmento',
            url: 'https://example.com/path?a=1#otro',
            type: 'bookmark',
            dateAdded: 403
          },
          {
            id: 'bm-accents',
            title: 'Programación en Español',
            url: 'https://es.wikipedia.org/wiki/Programación',
            type: 'bookmark',
            dateAdded: 404
          },
          {
            id: 'bm-badurl',
            title: 'URL local inválida',
            url: 'no es una url válida',
            type: 'bookmark',
            dateAdded: 405
          }
        ]
      },
      {
        id: 'other',
        title: 'Otros marcadores',
        type: 'folder',
        children: []
      }
    ]
  }];

  const metadata = {
    'bm-docs': { tags: ['trabajo', 'Google Docs'], favorite: true },
    'bm-inbox': { tags: ['correo'], favorite: false },
    'bm-dup1': { tags: ['duplicado'] },
    'bm-accents': { tags: ['programación', 'español'], favorite: true }
  };

  return { tree, metadata };
}

function createSuggestionFixture() {
  return buildSearchIndex([{
    id: 'root',
    title: 'Root',
    type: 'folder',
    children: [
      {
        id: 'f-outer',
        title: 'Trabajo',
        type: 'folder',
        children: [
          { id: 'f-archive', title: 'Archivo', type: 'folder', children: [] }
        ]
      },
      { id: 'f-remote', title: 'Trabajo Remoto', type: 'folder', children: [] },
      { id: 'f-other', title: 'Otros', type: 'folder', children: [] }
    ]
  }]);
}

function createSyntheticFixture(bookmarkCount) {
  const root = {
    id: 'syn-root',
    title: 'Synthetic Root',
    type: 'folder',
    children: []
  };
  const folderTarget = Math.max(1, Math.floor(bookmarkCount / 10));
  const leafFolders = [];

  if (folderTarget <= 10) {
    for (let t = 0; t < folderTarget; t += 1) {
      const folder = {
        id: `syn-f-${t}`,
        title: `Grupo ${t}`,
        type: 'folder',
        children: []
      };
      root.children.push(folder);
      leafFolders.push(folder);
    }
  } else {
    const topCount = 10;
    const perTop = Math.floor((folderTarget - topCount) / topCount);
    for (let t = 0; t < topCount; t += 1) {
      const top = {
        id: `syn-top-${t}`,
        title: `Grupo ${t}`,
        type: 'folder',
        children: []
      };
      root.children.push(top);
      for (let s = 0; s < perTop; s += 1) {
        const sub = {
          id: `syn-f-${t}-${s}`,
          title: `Carpeta ${t}-${s}`,
          type: 'folder',
          children: []
        };
        top.children.push(sub);
        leafFolders.push(sub);
      }
    }
  }

  leafFolders[0].children.push({
    id: 'syn-sep-0',
    title: '---',
    type: 'separator'
  });

  const metadata = {};
  for (let i = 0; i < bookmarkCount; i += 1) {
    let url;
    if (i % 100 === 0) {
      url = `https://dup.example.com/item/${i / 100}?shared=1#frag`;
    } else if (i % 100 === 1) {
      url = `HTTPS://DUP.EXAMPLE.COM:443/item/${(i - 1) / 100}?shared=1#frag`;
    } else {
      url = `https://site${i % 37}.example.com/path/${i}?q=${i}#frag`;
    }

    const node = {
      id: `syn-bm-${i}`,
      title: `Marcador sintético ${i}${i % 5 === 0 ? ' Programación' : ''}`,
      url,
      type: 'bookmark',
      dateAdded: 1000 + i
    };
    const folder = leafFolders[i % leafFolders.length];
    folder.children.push(node);
    metadata[node.id] = {
      tags: [`grupo-${i % 20}`, i % 2 === 0 ? 'documentado' : 'general'],
      favorite: i % 13 === 0
    };
  }

  return {
    tree: [root],
    metadata,
    folderCount: folderTarget
  };
}

export function runSearchTests() {
  const tests = [];
  const timings = [];

  function test(name, fn) {
    tests.push({ name, fn });
  }

  test('builds flat rows and folders with metadata and root exclusion', () => {
    const { tree, metadata } = createFixture();
    const index = buildSearchIndex(tree, metadata);

    assertEqual(index.rows.length, 9, 'bookmark row count');
    assertEqual(index.folders.length, 6, 'folder row count');
    assert(!index.folders.some((folder) => folder.id === 'root'), 'top root excluded');
    assert(!index.rows.some((row) => row.id === 'sep-1'), 'separator skipped');

    assertDeepEqual(index.folders.map((folder) => folder.id), [
      'menu',
      'f-work',
      'f-dev',
      'f-home',
      'toolbar',
      'other'
    ], 'folder order');

    assertDeepEqual(index.folders[0], {
      id: 'menu',
      title: 'Bookmarks Menu',
      parentId: 'root',
      folderPath: 'Bookmarks Menu',
      ancestorIds: [],
      index: 0
    }, 'top folder row');

    assertDeepEqual(index.folders.find((folder) => folder.id === 'f-dev'), {
      id: 'f-dev',
      title: 'Desarrollo',
      parentId: 'f-work',
      folderPath: 'Bookmarks Menu/Trabajo/Desarrollo',
      ancestorIds: ['menu', 'f-work'],
      index: 2
    }, 'nested folder row');

    assertDeepEqual(index.rows[0], {
      id: 'bm-docs',
      title: 'Documentación de Google',
      url: 'https://docs.google.com/document/d/abc?x=1#top',
      parentId: 'f-dev',
      folderPath: 'Bookmarks Menu/Trabajo/Desarrollo',
      ancestorIds: ['menu', 'f-work', 'f-dev'],
      tags: ['trabajo', 'Google Docs'],
      favorite: true,
      dateAdded: 100,
      index: 0
    }, 'first bookmark row');

    assertDeepEqual(index.rows[2], {
      id: 'bm-news',
      title: 'Noticias',
      url: 'https://news.example.org/world',
      parentId: 'f-home',
      folderPath: 'Bookmarks Menu/Casa',
      ancestorIds: ['menu', 'f-home'],
      tags: [],
      favorite: false,
      dateAdded: 300,
      index: 2
    }, 'defaults for metadata-less bookmark');

    assert(index.rows.every((row, i) => row.index === i), 'bookmark index values');
    assert(index.folders.every((folder, i) => folder.index === i), 'folder index values');

    assertDeepEqual(index.rows[0].ancestorIds, ['menu', 'f-work', 'f-dev'], 'ancestor chain');
    assertEqual(index.rows[8].id, 'bm-badurl', 'last row id');
    assertDeepEqual(index.rows[8].tags, [], 'missing tags default');
    assertEqual(index.rows[8].favorite, false, 'missing favorite default');
    assertEqual(index.rows[8].dateAdded, 405, 'dateAdded preserved');

    const mapMetadata = new Map([
      ['bm-news', { tags: ['mapa'], favorite: true }]
    ]);
    const mapped = buildSearchIndex(tree, mapMetadata);
    const news = mapped.rows.find((row) => row.id === 'bm-news');
    assertDeepEqual(news.tags, ['mapa'], 'Map metadata tags');
    assertEqual(news.favorite, true, 'Map metadata favorite');
  });

  test('searches title, URL, domain, tags and folder path with partial tokens', () => {
    const { tree, metadata } = createFixture();
    const index = buildSearchIndex(tree, metadata);

    assertDeepEqual(ids(searchBookmarks(index, 'programacion')), ['bm-accents'], 'accent-insensitive title');
    assertDeepEqual(ids(searchBookmarks(index, 'ESPANOL')), ['bm-accents'], 'accent and case insensitive');
    assertDeepEqual(ids(searchBookmarks(index, 'doc goo')), ['bm-docs'], 'partial title tokens');
    assertDeepEqual(ids(searchBookmarks(index, 'docs.google')), ['bm-docs'], 'partial URL domain token');
    assertDeepEqual(ids(searchBookmarks(index, 'wikipedia.org')), ['bm-accents'], 'domain match');
    assertDeepEqual(ids(searchBookmarks(index, 'example.org')), ['bm-news'], 'URL host match');
    assertDeepEqual(ids(searchBookmarks(index, 'correo')), ['bm-inbox'], 'tag match');
    assertDeepEqual(ids(searchBookmarks(index, 'desarrollo')), ['bm-docs'], 'folder path match');
    assertDeepEqual(ids(searchBookmarks(index, 'trabajo google')), ['bm-docs'], 'tokens across fields');
    assertDeepEqual(ids(searchBookmarks(index, 'documentacion correo')), [], 'all tokens required');
    assertDeepEqual(ids(searchBookmarks(index, '  DOC   Goo  ')), ['bm-docs'], 'extra whitespace');
    assertDeepEqual(ids(searchBookmarks(index, 'zzzz-no-match')), [], 'no match');
  });

  test('empty query, scope, descendants, limit and stable order', () => {
    const { tree, metadata } = createFixture();
    const index = buildSearchIndex(tree, metadata);

    const allIds = [
      'bm-docs',
      'bm-inbox',
      'bm-news',
      'bm-dup1',
      'bm-dup2',
      'bm-samepath',
      'bm-samequery',
      'bm-accents',
      'bm-badurl'
    ];

    assertDeepEqual(ids(searchBookmarks(index, '')), allIds, 'empty query returns all');
    assertDeepEqual(ids(searchBookmarks(index, '   \t ')), allIds, 'whitespace query returns all');
    assertDeepEqual(ids(searchBookmarks(index, undefined)), allIds, 'undefined query returns all');
    assertDeepEqual(ids(searchBookmarks(index, '', { limit: 3 })), allIds.slice(0, 3), 'limit applied stably');
    assertDeepEqual(ids(searchBookmarks(index, '', { limit: 0 })), [], 'zero limit');
    assertDeepEqual(ids(searchBookmarks(index, '', { limit: -5 })), [], 'negative limit');
    assertDeepEqual(ids(searchBookmarks(index, '', { limit: 2.9 })), allIds.slice(0, 2), 'fractional limit floored');

    assertDeepEqual(ids(searchBookmarks(index, '', { folderId: 'f-work' })), ['bm-docs', 'bm-inbox'], 'scope includes descendants');
    assertDeepEqual(ids(searchBookmarks(index, '', { folderId: 'f-dev' })), ['bm-docs'], 'leaf folder scope');
    assertDeepEqual(ids(searchBookmarks(index, '', { folderId: 'menu' })), ['bm-docs', 'bm-inbox', 'bm-news'], 'nested breadth scope');
    assertDeepEqual(ids(searchBookmarks(index, '', { folderId: 'f-home' })), ['bm-news'], 'sibling scope');
    assertDeepEqual(ids(searchBookmarks(index, '', { folderId: 'root' })), [], 'top root is not selectable');
    assertDeepEqual(ids(searchBookmarks(index, '', { folderId: 'missing' })), [], 'unknown folder scope');

    assertDeepEqual(ids(searchBookmarks(index, 'goo', { folderId: 'f-dev' })), ['bm-docs'], 'query inside scope');
    assertDeepEqual(ids(searchBookmarks(index, 'goo', { folderId: 'f-home' })), [], 'query outside scope');
    assertDeepEqual(ids(searchBookmarks(index, 'example', { folderId: 'toolbar' })), [
      'bm-dup1',
      'bm-dup2',
      'bm-samepath',
      'bm-samequery'
    ], 'scoped URL search');
    assertDeepEqual(ids(searchBookmarks(index, 'example', { folderId: 'toolbar', limit: 2 })), [
      'bm-dup1',
      'bm-dup2'
    ], 'scope plus limit');

    const first = ids(searchBookmarks(index, ''));
    const second = ids(searchBookmarks(index, ''));
    assertDeepEqual(first, second, 'repeated search stable');

    const cloned = JSON.parse(JSON.stringify(index));
    assertDeepEqual(ids(searchBookmarks(cloned, 'programacion')), ['bm-accents'], 'fallback index search');
    assertDeepEqual(ids(searchBookmarks(cloned, '', { folderId: 'f-work' })), ['bm-docs', 'bm-inbox'], 'fallback scope');
  });

  test('duplicates compare normalized valid URLs preserving path, query and fragment', () => {
    const { tree, metadata } = createFixture();
    const index = buildSearchIndex(tree, metadata);

    assertDeepEqual(ids(findDuplicates(index, 'https://example.com/path?a=1#frag')), ['bm-dup1', 'bm-dup2'], 'normalized duplicate pair');
    assertDeepEqual(ids(findDuplicates(index, 'HTTPS://Example.COM:443/path?a=1#frag')), ['bm-dup1', 'bm-dup2'], 'target normalization');
    assertDeepEqual(ids(findDuplicates(index, 'https://example.com/path?a=2#frag')), ['bm-samepath'], 'query preserved');
    assertDeepEqual(ids(findDuplicates(index, 'https://example.com/path?a=1#otro')), ['bm-samequery'], 'fragment preserved');
    assertDeepEqual(ids(findDuplicates(index, 'https://example.com/path?a=1')), [], 'missing fragment differs');
    assertDeepEqual(ids(findDuplicates(index, 'https://example.com/path?a=1#FRAG')), [], 'fragment case preserved');
    assertDeepEqual(ids(findDuplicates(index, 'https://example.com/path?a=1#frag&x=1')), [], 'extra fragment differs');
    assertDeepEqual(ids(findDuplicates(index, 'not a url')), [], 'invalid target');
    assertDeepEqual(ids(findDuplicates(index, '')), [], 'empty target');
    assertDeepEqual(ids(findDuplicates(index, null)), [], 'null target');
    assertDeepEqual(ids(findDuplicates(index, 'no es una url válida')), [], 'invalid stored URL ignored');
    assertDeepEqual(ids(findDuplicates(index, 'https://news.example.org/world')), ['bm-news'], 'single valid match');

    const urlTree = [{
      id: 'r',
      title: '',
      type: 'folder',
      children: [
        { id: 'u1', title: 'u1', url: 'https://example.com/order?b=2&a=1#Frag', type: 'bookmark' },
        { id: 'u2', title: 'u2', url: 'https://example.com/order?a=1&b=2#Frag', type: 'bookmark' },
        { id: 'u3', title: 'u3', url: 'https://example.com/order?b=2&a=1#Frag', type: 'bookmark' },
        { id: 'u4', title: 'u4', url: 'https://example.com/order?b=2&a=1#frag', type: 'bookmark' },
        { id: 'u5', title: 'u5', url: 'https://example.com/order?b=2&a=1', type: 'bookmark' },
        { id: 'u6', title: 'u6', url: 'https://example.com:8443/order?b=2&a=1#Frag', type: 'bookmark' },
        { id: 'u7', title: 'u7', url: 'https://example.com', type: 'bookmark' },
        { id: 'u8', title: 'u8', url: 'https://example.com/', type: 'bookmark' },
        { id: 'u9', title: 'u9', url: 'https://example.com/x/../dir/page', type: 'bookmark' },
        { id: 'u10', title: 'u10', url: 'https://example.com/dir/page', type: 'bookmark' }
      ]
    }];
    const urlIndex = buildSearchIndex(urlTree);

    assertDeepEqual(ids(findDuplicates(urlIndex, 'https://example.com/order?b=2&a=1#Frag')), ['u1', 'u3'], 'query order preserved');
    assertDeepEqual(ids(findDuplicates(urlIndex, 'HTTPS://EXAMPLE.COM:443/order?b=2&a=1#Frag')), ['u1', 'u3'], 'default port and case normalized');
    assertDeepEqual(ids(findDuplicates(urlIndex, 'https://example.com/order?a=1&b=2#Frag')), ['u2'], 'different query order is distinct');
    assertDeepEqual(ids(findDuplicates(urlIndex, 'https://example.com/order?b=2&a=1#frag')), ['u4'], 'lowercase fragment distinct');
    assertDeepEqual(ids(findDuplicates(urlIndex, 'https://example.com/order?b=2&a=1')), ['u5'], 'absent fragment distinct');
    assertDeepEqual(ids(findDuplicates(urlIndex, 'https://example.com:8443/order?b=2&a=1#Frag')), ['u6'], 'non-default port distinct');
    assertDeepEqual(ids(findDuplicates(urlIndex, 'https://example.com')), ['u7', 'u8'], 'root trailing slash normalized');
    assertDeepEqual(ids(findDuplicates(urlIndex, 'https://example.com/dir/page')), ['u9', 'u10'], 'dot segments normalized');

    const cloned = JSON.parse(JSON.stringify(index));
    assertDeepEqual(ids(findDuplicates(cloned, 'https://example.com/path?a=1#frag')), ['bm-dup1', 'bm-dup2'], 'fallback duplicates');
  });

  test('folder suggestions rank title before path and respect limits', () => {
    const { tree, metadata } = createFixture();
    const index = buildSearchIndex(tree, metadata);

    assertDeepEqual(ids(suggestFolders(index, 'trabajo')), ['f-work', 'f-dev'], 'accent-free nested suggestion');
    assertDeepEqual(ids(suggestFolders(index, 'desarrollo')), ['f-dev'], 'single folder match');
    assertDeepEqual(ids(suggestFolders(index, 'casa')), ['f-home'], 'title match');
    assertDeepEqual(ids(suggestFolders(index, 'marcadores')), ['other'], 'title partial match');
    assertDeepEqual(ids(suggestFolders(index, 'zzzz')), [], 'no suggestion match');
    assertDeepEqual(ids(suggestFolders(index, 'programacion')), [], 'bookmarks are not folders');

    const menuSuggestions = suggestFolders(index, 'menu');
    assertEqual(menuSuggestions[0].id, 'menu', 'best folder match first');
    assertEqual(menuSuggestions.length, 4, 'all path matches included');
    assertDeepEqual(sortedIds(menuSuggestions), ['f-dev', 'f-home', 'f-work', 'menu'], 'path matches set');

    assertDeepEqual(ids(suggestFolders(index, '')), [
      'menu',
      'f-work',
      'f-dev',
      'f-home',
      'toolbar',
      'other'
    ], 'empty query lists folders in index order');
    assertDeepEqual(ids(suggestFolders(index, '', { limit: 3 })), ['menu', 'f-work', 'f-dev'], 'suggestion limit');
    assertDeepEqual(ids(suggestFolders(index, '', { limit: 0 })), [], 'zero suggestion limit');
    assertDeepEqual(ids(suggestFolders(index, '', { limit: -1 })), [], 'negative suggestion limit');

    const ranked = createSuggestionFixture();
    assertDeepEqual(ids(suggestFolders(ranked, 'trabajo')), ['f-outer', 'f-remote', 'f-archive'], 'title and prefix outrank path-only');
    assertDeepEqual(ids(suggestFolders(ranked, 'archivo')), ['f-archive'], 'exact child title');
    assertDeepEqual(ids(suggestFolders(ranked, 'trabajo archivo')), ['f-archive'], 'all suggestion tokens required across title and path');

    const accentIndex = buildSearchIndex([{
      id: 'r',
      title: '',
      type: 'folder',
      children: [
        { id: 'a1', title: 'Programación', type: 'folder', children: [] },
        { id: 'a2', title: 'Diseño', type: 'folder', children: [] },
        { id: 'a3', title: 'Soporte', type: 'folder', children: [] }
      ]
    }]);
    assertDeepEqual(ids(suggestFolders(accentIndex, 'programacion')), ['a1'], 'accent-insensitive suggestion');
    assertDeepEqual(ids(suggestFolders(accentIndex, 'DISENO')), ['a2'], 'case-insensitive suggestion');
    assertDeepEqual(ids(suggestFolders(accentIndex, 'sop')), ['a3'], 'partial suggestion');

    const many = buildSearchIndex([{
      id: 'r',
      title: '',
      type: 'folder',
      children: Array.from({ length: 15 }, (_, i) => ({
        id: `mf-${i}`,
        title: `Carpeta ${i} programación`,
        type: 'folder',
        children: []
      }))
    }]);
    assertEqual(suggestFolders(many, '').length, 10, 'default suggestion limit');
    assertEqual(suggestFolders(many, 'carpeta').length, 10, 'default suggestion limit with matches');
    assertEqual(suggestFolders(many, 'carpeta', { limit: Infinity }).length, 15, 'infinite suggestion limit');
    assertDeepEqual(ids(suggestFolders(many, '', { limit: 20 })), Array.from({ length: 15 }, (_, i) => `mf-${i}`), 'all folders when limit allows');

    const cloned = JSON.parse(JSON.stringify(index));
    assertDeepEqual(ids(suggestFolders(cloned, 'trabajo')), ['f-work', 'f-dev'], 'fallback suggestions');
  });

  test('handles empty inputs, malformed nodes and edge metadata', () => {
    const empty = buildSearchIndex([]);
    assertDeepEqual(empty, { rows: [], folders: [] }, 'empty tree index');
    assertDeepEqual(ids(searchBookmarks(empty, 'anything')), [], 'search empty index');
    assertDeepEqual(ids(findDuplicates(empty, 'https://example.com')), [], 'duplicates empty index');
    assertDeepEqual(ids(suggestFolders(empty, 'anything')), [], 'suggestions empty index');

    assertDeepEqual(buildSearchIndex(null), { rows: [], folders: [] }, 'null tree');
    assertDeepEqual(buildSearchIndex(undefined), { rows: [], folders: [] }, 'undefined tree');
    assertDeepEqual(ids(searchBookmarks(null, '')), [], 'search null index');
    assertDeepEqual(ids(findDuplicates(null, 'https://example.com')), [], 'duplicates null index');
    assertDeepEqual(ids(suggestFolders(null, '')), [], 'suggestions null index');

    const edgeTree = [{
      id: 'root',
      title: 'Root title',
      type: 'folder',
      children: [
        null,
        { id: 'sep', title: '---', type: 'separator' },
        { id: 'f-empty', title: 'Vacía', type: 'folder' },
        {
          id: 'f-accent',
          title: 'Diseño',
          type: 'folder',
          children: [
            {
              id: 'b-acc',
              title: 'Configuración',
              url: 'https://ejemplo.es/configuracion?x=1',
              type: 'bookmark',
              dateAdded: 5
            }
          ]
        },
        { id: 'b-notype', title: 'Sin tipo', url: 'https://sin-tipo.test/a' },
        { id: 'f-notype', title: 'Sin tipo carpeta', children: [] }
      ]
    }];

    const edgeIndex = buildSearchIndex(edgeTree, {
      'b-acc': { tags: ['Ajustes', 42, null], favorite: true }
    });

    assertDeepEqual(ids(edgeIndex.rows), ['b-acc', 'b-notype'], 'edge bookmark order');
    assertDeepEqual(ids(edgeIndex.folders), ['f-empty', 'f-accent', 'f-notype'], 'edge folder order');
    assertEqual(edgeIndex.folders[0].folderPath, 'Vacía', 'root title excluded from folder path');
    assertDeepEqual(edgeIndex.rows[0].tags, ['Ajustes'], 'non-string tags filtered');
    assertEqual(edgeIndex.rows[0].favorite, true, 'edge favorite');
    assertEqual(edgeIndex.rows[1].dateAdded, 0, 'missing dateAdded default');
    assertDeepEqual(edgeIndex.rows[1].tags, [], 'missing metadata tags');
    assertEqual(edgeIndex.rows[1].favorite, false, 'missing metadata favorite');

    assertDeepEqual(ids(searchBookmarks(edgeIndex, 'diseno')), ['b-acc'], 'accent-free folder path search');
    assertDeepEqual(ids(searchBookmarks(edgeIndex, 'configuracion')), ['b-acc'], 'accent-free title search');
    assertDeepEqual(ids(searchBookmarks(edgeIndex, 'ajustes')), ['b-acc'], 'edge tag search');
    assertDeepEqual(ids(searchBookmarks(edgeIndex, 'sin tipo')), ['b-notype'], 'inferred bookmark node');
    assertDeepEqual(ids(suggestFolders(edgeIndex, 'diseno')), ['f-accent'], 'edge folder suggestion');
    assertDeepEqual(ids(suggestFolders(edgeIndex, 'vacia')), ['f-empty'], 'empty accent folder suggestion');
    assertDeepEqual(ids(suggestFolders(edgeIndex, 'sin tipo')), ['f-notype'], 'inferred folder suggestion');
  });

  test('handles deep trees iteratively without recursion overflow', () => {
    const depth = 2500;
    let node = {
      id: 'deep-bm',
      title: 'Deep Bookmark',
      url: 'https://deep.example.com/leaf',
      type: 'bookmark',
      dateAdded: 1
    };
    for (let i = depth - 1; i >= 0; i -= 1) {
      node = {
        id: `deep-f-${i}`,
        title: `Nivel ${i}`,
        type: 'folder',
        children: [node]
      };
    }
    const deepTree = [{
      id: 'deep-root',
      title: 'Root should not appear',
      type: 'folder',
      children: [node]
    }];

    const started = clock();
    const index = buildSearchIndex(deepTree);
    const buildMs = clock() - started;

    assertEqual(index.folders.length, depth, 'deep folder count');
    assertEqual(index.rows.length, 1, 'deep bookmark count');
    const row = index.rows[0];
    assertEqual(row.parentId, `deep-f-${depth - 1}`, 'deep parent id');
    assertEqual(row.ancestorIds.length, depth, 'deep ancestor chain length');
    assertEqual(row.ancestorIds[0], 'deep-f-0', 'first deep ancestor');
    assertEqual(row.ancestorIds[depth - 1], `deep-f-${depth - 1}`, 'last deep ancestor');
    assert(row.folderPath.startsWith('Nivel 0/Nivel 1'), 'deep path excludes virtual root title');

    assertDeepEqual(ids(searchBookmarks(index, '', { folderId: 'deep-f-0' })), ['deep-bm'], 'root-level folder scope in deep tree');
    assertDeepEqual(ids(searchBookmarks(index, '', { folderId: 'deep-f-1000' })), ['deep-bm'], 'mid folder scope in deep tree');
    assertDeepEqual(ids(searchBookmarks(index, '', { folderId: `deep-f-${depth - 1}` })), ['deep-bm'], 'leaf folder scope in deep tree');
    assertDeepEqual(ids(searchBookmarks(index, '', { folderId: 'missing-deep' })), [], 'unknown deep folder scope');
    assertDeepEqual(ids(searchBookmarks(index, 'deep leaf')), ['deep-bm'], 'deep cross-field search');
    assertEqual(suggestFolders(index, `nivel ${depth - 1}`)[0].id, `deep-f-${depth - 1}`, 'deep suggestion');

    timings.push({ scenario: 'deep', depth, buildMs });
    assert(buildMs < 10000, `deep tree build exceeded budget: ${buildMs}ms`);
  });

  test('handles 100, 1000 and 10000 synthetic nodes with bounded latency', () => {
    const sizes = [100, 1000, 10000];

    for (let s = 0; s < sizes.length; s += 1) {
      const size = sizes[s];
      const fixture = createSyntheticFixture(size);

      const buildStart = clock();
      const index = buildSearchIndex(fixture.tree, fixture.metadata);
      const buildMs = clock() - buildStart;

      assertEqual(index.rows.length, size, `synthetic ${size} rows`);
      assertEqual(index.folders.length, fixture.folderCount, `synthetic ${size} folders`);
      assert(!index.folders.some((folder) => folder.id === 'syn-root'), `synthetic ${size} root excluded`);
      assert(index.rows.every((row, i) => row.index === i), `synthetic ${size} row indexes`);

      const searchStart = clock();
      const allMatches = searchBookmarks(index, 'example');
      const searchMs = clock() - searchStart;
      assertEqual(allMatches.length, size, `synthetic ${size} search all URLs`);

      const accentStart = clock();
      const accentMatches = searchBookmarks(index, 'programacion');
      const accentMs = clock() - accentStart;
      assertEqual(accentMatches.length, size / 5, `synthetic ${size} accent search matches`);
      assert(accentMatches.some((row) => row.id === 'syn-bm-25'), `synthetic ${size} accent search contains 25`);

      const scopeStart = clock();
      const scoped = searchBookmarks(index, '', { folderId: index.folders[0].id });
      const scopeMs = clock() - scopeStart;
      assert(scoped.length > 0, `synthetic ${size} scoped results`);

      const dupStart = clock();
      const duplicates = findDuplicates(index, 'https://dup.example.com/item/0?shared=1#frag');
      const dupMs = clock() - dupStart;
      assertDeepEqual(sortedIds(duplicates), ['syn-bm-0', 'syn-bm-1'], `synthetic ${size} duplicate pair`);

      const suggestStart = clock();
      const suggestions = suggestFolders(index, 'grupo', { limit: 10 });
      const suggestMs = clock() - suggestStart;
      assertEqual(suggestions.length, 10, `synthetic ${size} suggestions`);
      assert(suggestions.every((folder) => folder.folderPath.toLowerCase().includes('grupo')), `synthetic ${size} suggestion paths`);

      const fullSuggestStart = clock();
      const manySuggestions = suggestFolders(index, 'carpeta', { limit: 50 });
      const fullSuggestMs = clock() - fullSuggestStart;
      assert(manySuggestions.length <= 50, `synthetic ${size} capped suggestions`);

      timings.push({
        scenario: 'synthetic',
        nodes: size,
        bookmarks: size,
        folders: fixture.folderCount,
        buildMs,
        searchMs,
        accentMs,
        scopeMs,
        duplicateMs: dupMs,
        suggestMs,
        fullSuggestMs
      });

      assert(buildMs < 5000, `synthetic ${size} build exceeded budget: ${buildMs}ms`);
      assert(searchMs < 2000, `synthetic ${size} search exceeded budget: ${searchMs}ms`);
      assert(accentMs < 2000, `synthetic ${size} accent search exceeded budget: ${accentMs}ms`);
      assert(scopeMs < 2000, `synthetic ${size} scoped search exceeded budget: ${scopeMs}ms`);
      assert(dupMs < 1000, `synthetic ${size} duplicates exceeded budget: ${dupMs}ms`);
      assert(suggestMs < 2000, `synthetic ${size} suggestions exceeded budget: ${suggestMs}ms`);
      assert(fullSuggestMs < 2000, `synthetic ${size} full suggestions exceeded budget: ${fullSuggestMs}ms`);
    }
  });

  const results = [];
  const failures = [];
  let passed = 0;
  let failed = 0;

  for (let i = 0; i < tests.length; i += 1) {
    const item = tests[i];
    try {
      item.fn();
      passed += 1;
      results.push({ name: item.name, ok: true });
    } catch (error) {
      failed += 1;
      const message = error && error.message ? error.message : String(error);
      failures.push({ name: item.name, error: message });
      results.push({ name: item.name, ok: false, error: message });
    }
  }

  const summary = {
    total: passed + failed,
    passed,
    failed,
    results,
    failures,
    timings
  };

  if (failed > 0) {
    const message = `Search tests failed (${failed} of ${summary.total}):\n`
      + failures.map((failure) => `- ${failure.name}: ${failure.error}`).join('\n');
    const error = new Error(message);
    error.summary = summary;
    throw error;
  }

  return summary;
}

export default runSearchTests;

const isDirectRun = typeof process !== 'undefined'
  && process.argv
  && process.argv[1]
  && decodeURIComponent(new URL(import.meta.url).pathname) === process.argv[1];

if (isDirectRun) {
  try {
    const summary = runSearchTests();
    console.log(`Search tests: ${summary.passed}/${summary.total} passed`);
    for (let i = 0; i < summary.timings.length; i += 1) {
      console.log(JSON.stringify(summary.timings[i]));
    }
  } catch (error) {
    console.error(error && error.message ? error.message : String(error));
    if (error && error.summary && Array.isArray(error.summary.timings)) {
      for (let i = 0; i < error.summary.timings.length; i += 1) {
        console.log(JSON.stringify(error.summary.timings[i]));
      }
    }
    process.exitCode = 1;
  }
}
