const INDEX_STATE = new WeakMap();
const FIELD_SEPARATOR = '\u0000';
const PATH_SEPARATOR = '/';

const EMPTY_STATE = {
  rows: [],
  folders: [],
  rowBlobs: [],
  rowTicks: null,
  folderScopes: null,
  folderMatches: null,
  duplicates: new Map()
};

function isObject(value) {
  return value !== null && typeof value === 'object';
}

function normalizeText(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();
}

function normalizeUrl(url) {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (trimmed === '') return null;
  try {
    return new URL(trimmed).href;
  } catch {
    return null;
  }
}

function readMetadata(metadata, id) {
  if (!metadata || typeof metadata !== 'object') return null;
  if (metadata instanceof Map) {
    return metadata.has(id) ? metadata.get(id) : null;
  }
  if (Object.prototype.hasOwnProperty.call(metadata, id)) {
    return metadata[id];
  }
  return null;
}

function makeRowBlob(row) {
  if (!isObject(row)) return '';

  let hostname = '';
  let canonicalUrl = '';
  if (typeof row.url === 'string' && row.url.trim() !== '') {
    try {
      const parsed = new URL(row.url);
      hostname = parsed.hostname;
      canonicalUrl = parsed.href;
    } catch {
      hostname = '';
      canonicalUrl = '';
    }
  }

  const title = normalizeText(row.title);
  const rawUrl = normalizeText(row.url);
  const normalizedUrl = normalizeText(canonicalUrl);
  const domain = normalizeText(hostname);
  const tags = Array.isArray(row.tags)
    ? row.tags.map((tag) => normalizeText(tag)).join(FIELD_SEPARATOR)
    : '';
  const folderPath = normalizeText(row.folderPath);

  return [
    title,
    rawUrl,
    normalizedUrl,
    domain,
    tags,
    folderPath
  ].join(FIELD_SEPARATOR);
}

function makeFolderMatch(folder) {
  if (!isObject(folder)) {
    return { title: '', path: '' };
  }
  return {
    title: normalizeText(folder.title).trim(),
    path: normalizeText(folder.folderPath).trim()
  };
}

function tokenizeQuery(query) {
  const normalized = normalizeText(query).trim();
  if (normalized === '') return [];
  return normalized.split(/\s+/).filter(Boolean);
}

function normalizeLimit(limit, fallback) {
  if (limit === undefined) return fallback;
  if (typeof limit !== 'number' || Number.isNaN(limit)) return fallback;
  if (limit === Infinity) return Infinity;
  if (limit <= 0) return 0;
  if (!Number.isFinite(limit)) return fallback;
  return Math.floor(limit);
}

function isBoundaryAt(text, index) {
  if (index <= 0) return true;
  return !/[\p{L}\p{N}]/u.test(text.charAt(index - 1));
}

function scoreFolderMatch(norm, phrase, tokens) {
  const title = norm.title;
  const path = norm.path;
  const pathSpaced = phrase.includes(' ') ? path.replace(/\//g, ' ') : path;
  let score = 0;

  if (title === phrase) score += 2000;
  else if (title.startsWith(phrase)) score += 800;
  else if (title.includes(phrase)) score += 400;

  if (path === phrase) score += 1200;
  else if (path.startsWith(phrase)) score += 200;
  else if (pathSpaced.startsWith(phrase) || path.includes(phrase)) score += 80;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    let inTitle = false;

    if (title === token) {
      score += 300;
      inTitle = true;
    } else if (title.startsWith(token)) {
      score += 180;
      inTitle = true;
    } else {
      const index = title.indexOf(token);
      if (index >= 0) {
        score += isBoundaryAt(title, index) ? 120 : 80;
        inTitle = true;
      }
    }

    if (!inTitle) {
      if (path.startsWith(token)) score += 40;
      else if (path.includes(PATH_SEPARATOR + token)) score += 32;
      else if (path.includes(token)) score += 20;
    }
  }

  return score;
}

function rowMatchesFolder(row, folderId) {
  if (!isObject(row)) return false;
  if (row.parentId === folderId) return true;
  return Array.isArray(row.ancestorIds) && row.ancestorIds.includes(folderId);
}

export function buildSearchIndex(tree, metadata = {}) {
  const rows = [];
  const folders = [];
  const rowTicks = [];
  const folderScopes = new Map();
  const duplicates = new Map();
  let tick = 0;

  const roots = Array.isArray(tree)
    ? tree
    : (isObject(tree) ? [tree] : []);

  const stack = [];
  for (let i = roots.length - 1; i >= 0; i -= 1) {
    stack.push({
      node: roots[i],
      parentId: null,
      ancestors: [],
      parentPath: '',
      isRoot: true
    });
  }

  while (stack.length > 0) {
    const frame = stack.pop();

    if (frame.exit) {
      frame.scope.tout = tick;
      continue;
    }

    const node = frame.node;
    if (!isObject(node)) continue;
    if (node.type === 'separator') continue;

    let kind = null;
    if (node.type === 'folder') kind = 'folder';
    else if (node.type === 'bookmark') kind = 'bookmark';
    else if (typeof node.url === 'string' && node.url.length > 0) kind = 'bookmark';
    else if (Array.isArray(node.children)) kind = 'folder';
    if (kind === null) continue;

    tick += 1;
    const currentTick = tick;
    const id = node.id;
    const title = typeof node.title === 'string' ? node.title : '';

    if (kind === 'folder') {
      const pathSegment = frame.isRoot ? '' : title;
      const folderPath = frame.parentPath
        ? (pathSegment
          ? `${frame.parentPath}${PATH_SEPARATOR}${pathSegment}`
          : frame.parentPath)
        : pathSegment;

      if (!frame.isRoot) {
        folders.push({
          id,
          title,
          parentId: frame.parentId,
          folderPath,
          ancestorIds: frame.ancestors,
          index: folders.length
        });

        const scope = { tin: currentTick, tout: currentTick };
        folderScopes.set(id, scope);
        stack.push({ exit: true, scope });
      }

      const children = Array.isArray(node.children) ? node.children : [];
      const addIdToAncestors = !frame.isRoot && id !== undefined && id !== null;
      const childAncestors = addIdToAncestors
        ? frame.ancestors.concat(id)
        : frame.ancestors;

      for (let i = children.length - 1; i >= 0; i -= 1) {
        stack.push({
          node: children[i],
          parentId: id === undefined ? frame.parentId : id,
          ancestors: childAncestors,
          parentPath: folderPath,
          isRoot: false
        });
      }
      continue;
    }

    const url = typeof node.url === 'string' ? node.url : '';
    const meta = readMetadata(metadata, id);
    let tags = [];
    let favorite = false;

    if (isObject(meta)) {
      if (Array.isArray(meta.tags)) {
        tags = meta.tags.filter((tag) => typeof tag === 'string');
      }
      favorite = Boolean(meta.favorite);
    }

    const dateAdded = node.dateAdded === undefined || node.dateAdded === null
      ? 0
      : node.dateAdded;

    const row = {
      id,
      title,
      url,
      parentId: frame.parentId,
      folderPath: frame.parentPath,
      ancestorIds: frame.ancestors,
      tags,
      favorite,
      dateAdded,
      index: rows.length
    };

    rows.push(row);
    rowTicks.push(currentTick);

    const canonical = normalizeUrl(url);
    if (canonical !== null) {
      let matches = duplicates.get(canonical);
      if (!matches) {
        matches = [];
        duplicates.set(canonical, matches);
      }
      matches.push(row);
    }
  }

  const state = {
    rows,
    folders,
    rowBlobs: rows.map(makeRowBlob),
    rowTicks,
    folderScopes,
    folderMatches: null,
    duplicates
  };

  const index = { rows, folders };
  INDEX_STATE.set(index, state);
  return index;
}

function buildFallbackState(index) {
  const rows = isObject(index) && Array.isArray(index.rows) ? index.rows : [];
  const folders = isObject(index) && Array.isArray(index.folders) ? index.folders : [];
  const duplicates = new Map();

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!isObject(row)) continue;
    const canonical = normalizeUrl(row.url);
    if (canonical === null) continue;
    let matches = duplicates.get(canonical);
    if (!matches) {
      matches = [];
      duplicates.set(canonical, matches);
    }
    matches.push(row);
  }

  return {
    rows,
    folders,
    rowBlobs: rows.map(makeRowBlob),
    rowTicks: null,
    folderScopes: null,
    folderMatches: null,
    duplicates
  };
}

function getState(index) {
  if (!isObject(index)) return EMPTY_STATE;
  let state = INDEX_STATE.get(index);
  if (!state) {
    state = buildFallbackState(index);
    INDEX_STATE.set(index, state);
  }
  return state;
}

export function searchBookmarks(index, query, options = {}) {
  const { folderId = null, limit = Infinity } = options || {};
  const state = getState(index);
  const max = normalizeLimit(limit, Infinity);
  if (max === 0 || state.rows.length === 0) return [];

  const tokens = tokenizeQuery(query);
  const hasScope = folderId !== null && folderId !== undefined;
  let scope = null;

  if (hasScope && state.folderScopes) {
    scope = state.folderScopes.get(folderId);
    if (!scope) return [];
  }

  const results = [];
  const rows = state.rows;
  const rowBlobs = state.rowBlobs;
  const rowTicks = state.rowTicks;

  for (let i = 0; i < rows.length; i += 1) {
    if (results.length >= max) break;

    const row = rows[i];
    if (!isObject(row)) continue;

    if (hasScope) {
      if (scope && rowTicks) {
        const rowTick = rowTicks[i];
        if (typeof rowTick === 'number') {
          if (rowTick < scope.tin || rowTick > scope.tout) continue;
        } else if (!rowMatchesFolder(row, folderId)) {
          continue;
        }
      } else if (!rowMatchesFolder(row, folderId)) {
        continue;
      }
    }

    let blob = rowBlobs[i];
    if (typeof blob !== 'string') blob = makeRowBlob(row);

    let matches = true;
    for (let t = 0; t < tokens.length; t += 1) {
      if (!blob.includes(tokens[t])) {
        matches = false;
        break;
      }
    }

    if (matches) results.push(row);
  }

  return results;
}

export function findDuplicates(index, url) {
  const target = normalizeUrl(url);
  if (target === null) return [];

  const state = getState(index);
  const matches = state.duplicates.get(target);
  return matches ? matches.slice() : [];
}

export function suggestFolders(index, query, options = {}) {
  const { limit = 10 } = options || {};
  const max = normalizeLimit(limit, 10);
  if (max === 0) return [];

  const state = getState(index);
  const folders = state.folders;
  if (folders.length === 0) return [];

  const tokens = tokenizeQuery(query);

  if (tokens.length === 0) {
    const all = [];
    for (let i = 0; i < folders.length && all.length < max; i += 1) {
      if (isObject(folders[i])) all.push(folders[i]);
    }
    return all;
  }

  const phrase = tokens.join(' ');
  const scored = [];
  if (!state.folderMatches) state.folderMatches = new Array(folders.length);
  const folderMatches = state.folderMatches;

  for (let i = 0; i < folders.length; i += 1) {
    const folder = folders[i];
    if (!isObject(folder)) continue;

    let norm = folderMatches[i];
    if (!norm || typeof norm.path !== 'string') {
      norm = makeFolderMatch(folder);
      folderMatches[i] = norm;
    }

    let matchesAll = true;
    for (let t = 0; t < tokens.length; t += 1) {
      const token = tokens[t];
      if (!norm.title.includes(token) && !norm.path.includes(token)) {
        matchesAll = false;
        break;
      }
    }
    if (!matchesAll) continue;

    scored.push({
      folder,
      norm,
      score: scoreFolderMatch(norm, phrase, tokens),
      order: i
    });
  }

  scored.sort((a, b) => (
    b.score - a.score
    || a.norm.path.length - b.norm.path.length
    || a.norm.title.length - b.norm.title.length
    || a.order - b.order
  ));

  const result = [];
  for (let i = 0; i < scored.length && result.length < max; i += 1) {
    result.push(scored[i].folder);
  }
  return result;
}
