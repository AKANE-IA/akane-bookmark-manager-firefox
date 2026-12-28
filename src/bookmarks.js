const KNOWN_EVENT_NAMES = [
  'onCreated',
  'onChanged',
  'onMoved',
  'onRemoved',
  'onChildrenReordered',
  'onImportBegan',
  'onImportEnded',
];

export class BookmarkServiceError extends Error {
  constructor(code, message, details = {}) {
    super(message, details && details.cause !== undefined ? { cause: details.cause } : undefined);
    this.name = 'BookmarkServiceError';
    this.code = code;
    if (details && details.cause !== undefined) {
      this.cause = details.cause;
    }
    if (details) {
      const { cause: _cause, ...rest } = details;
      Object.assign(this, rest);
    }
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireRecord(value, label) {
  if (!isRecord(value)) {
    throw new BookmarkServiceError('INVALID_ARGUMENT', `${label} must be an object`);
  }
  return value;
}

function requireId(value, label = 'id') {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new BookmarkServiceError('INVALID_ARGUMENT', `${label} must be a non-empty string`);
  }
  return value;
}

function requireTitle(value, label = 'title') {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new BookmarkServiceError('INVALID_ARGUMENT', `${label} must be a non-empty string`);
  }
  return value;
}

function validateHttpUrl(value, label = 'url') {
  if (typeof value !== 'string') {
    throw new BookmarkServiceError('INVALID_URL', `${label} must be a valid HTTP or HTTPS URL`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new BookmarkServiceError('INVALID_URL', `${label} must be a valid HTTP or HTTPS URL`);
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (_error) {
    throw new BookmarkServiceError('INVALID_URL', `${label} must be a valid HTTP or HTTPS URL`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BookmarkServiceError(
      'INVALID_URL',
      `${label} must use the HTTP or HTTPS protocol (received "${parsed.protocol}")`,
    );
  }
  if (!parsed.hostname) {
    throw new BookmarkServiceError('INVALID_URL', `${label} must include a hostname`);
  }
  return trimmed;
}

function nodeChildren(node) {
  return node && Array.isArray(node.children) ? node.children : [];
}

function isFolderNode(node) {
  if (!node || typeof node !== 'object') return false;
  if (node.type === 'folder') return true;
  if (node.type === 'bookmark' || node.type === 'separator') return false;
  if (typeof node.url === 'string') return false;
  return Array.isArray(node.children);
}

function isBookmarkNode(node) {
  if (!node || typeof node !== 'object') return false;
  if (node.type === 'bookmark') return true;
  if (node.type === 'folder' || node.type === 'separator') return false;
  return typeof node.url === 'string';
}

function buildTreeContext(tree) {
  if (!Array.isArray(tree)) {
    throw new BookmarkServiceError('TREE_INVALID', 'Bookmark tree must be an array');
  }

  const byId = new Map();
  const parentOf = new Map();
  const rootIds = new Set();

  const visit = (node, expectedParentId, path) => {
    if (!isRecord(node)) {
      throw new BookmarkServiceError('TREE_INVALID', `Bookmark tree node at ${path} must be an object`);
    }
    const id = node.id;
    if (typeof id !== 'string' || id.length === 0) {
      throw new BookmarkServiceError('TREE_INVALID', `Bookmark tree node at ${path} has no valid id`);
    }
    if (byId.has(id)) {
      throw new BookmarkServiceError('TREE_INVALID', `Bookmark tree contains duplicate id "${id}"`, { id });
    }
    if (node.parentId !== undefined && node.parentId !== null) {
      if (typeof node.parentId !== 'string') {
        throw new BookmarkServiceError('TREE_INVALID', `Bookmark node "${id}" has an invalid parentId`, { id });
      }
      if (expectedParentId !== undefined && node.parentId !== expectedParentId) {
        throw new BookmarkServiceError(
          'TREE_INVALID',
          `Bookmark node "${id}" has parentId "${node.parentId}" but is nested under "${expectedParentId}"`,
          { id, parentId: node.parentId, expectedParentId },
        );
      }
    }
    if (node.children !== undefined && !Array.isArray(node.children)) {
      throw new BookmarkServiceError('TREE_INVALID', `Bookmark node "${id}" has a non-array children field`, { id });
    }

    byId.set(id, node);
    parentOf.set(id, expectedParentId);

    if (Array.isArray(node.children)) {
      for (let index = 0; index < node.children.length; index += 1) {
        visit(node.children[index], id, `${path}.children[${index}]`);
      }
    }
  };

  for (let index = 0; index < tree.length; index += 1) {
    const rootNode = tree[index];
    visit(rootNode, undefined, `[${index}]`);
    rootIds.add(rootNode.id);
  }

  const protectedIds = new Set();
  for (const rootId of rootIds) {
    protectedIds.add(rootId);
    const rootNode = byId.get(rootId);
    for (const child of nodeChildren(rootNode)) {
      if (child && typeof child.id === 'string') {
        protectedIds.add(child.id);
      }
    }
  }

  return { tree, byId, parentOf, rootIds, protectedIds };
}

function getNodeOrThrow(context, id, operation) {
  const node = context.byId.get(id);
  if (!node) {
    throw new BookmarkServiceError('NOT_FOUND', `Item "${id}" does not exist in the bookmark tree`, {
      id,
      operation,
    });
  }
  return node;
}

function getProtectedKind(context, id) {
  if (context.rootIds.has(id)) return 'root node';
  if (context.protectedIds.has(id)) return 'built-in root folder';
  return null;
}

function assertNotProtected(context, id, operation, action) {
  const kind = getProtectedKind(context, id);
  if (kind) {
    throw new BookmarkServiceError('PROTECTED_ITEM', `Cannot ${action} protected ${kind} "${id}"`, {
      id,
      operation,
      protectedKind: context.rootIds.has(id) ? 'root' : 'built-in-root-child',
    });
  }
}

function isFolderDestinationNode(node) {
  if (!isRecord(node)) return false;
  if (node.type === 'separator' || node.type === 'bookmark') return false;
  if (node.url !== undefined && node.url !== null) return false;
  return true;
}

function assertDestinationWritable(node, id, operation) {
  if (node.unmodifiable) {
    throw new BookmarkServiceError('PROTECTED_ITEM', `Destination folder "${id}" is unmodifiable`, {
      id,
      operation,
      field: 'parentId',
      protectedKind: 'unmodifiable',
    });
  }
}

function resolveWritableDestination(context, id, operation) {
  const node = context.byId.get(id);
  if (!node) {
    throw new BookmarkServiceError('NOT_FOUND', `Destination folder "${id}" does not exist`, {
      id,
      operation,
      field: 'parentId',
    });
  }
  if (!isFolderNode(node)) {
    throw new BookmarkServiceError('NOT_A_FOLDER', `Destination "${id}" is not a folder`, {
      id,
      operation,
      field: 'parentId',
    });
  }
  if (context.rootIds.has(id)) {
    throw new BookmarkServiceError(
      'ROOT_NOT_WRITABLE',
      `Root node "${id}" cannot be used as a destination; choose a folder inside it`,
      { id, operation, field: 'parentId' },
    );
  }
  assertDestinationWritable(node, id, operation);
  return node;
}

function wrapNativeError(operation, error, details = {}) {
  if (error instanceof BookmarkServiceError) return error;
  const reason =
    error && typeof error.message === 'string' && error.message.length > 0 ? error.message : String(error);
  return new BookmarkServiceError('NATIVE_API_ERROR', `${operation} failed: ${reason}`, {
    cause: error,
    operation,
    ...details,
  });
}

async function callNative(operation, invoke, details = {}) {
  try {
    return await invoke();
  } catch (error) {
    throw wrapNativeError(operation, error, details);
  }
}

function validateMoveIds(ids, operation) {
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new BookmarkServiceError('INVALID_IDS', 'ids must be a non-empty array of bookmark IDs', {
      operation,
    });
  }
  const result = [];
  const seen = new Set();
  for (let index = 0; index < ids.length; index += 1) {
    const id = ids[index];
    if (typeof id !== 'string' || id.trim().length === 0) {
      throw new BookmarkServiceError('INVALID_IDS', `ids[${index}] must be a non-empty string`, {
        operation,
        index,
      });
    }
    if (seen.has(id)) {
      throw new BookmarkServiceError('DUPLICATE_IDS', `ids contains duplicate item "${id}"`, {
        operation,
        id,
      });
    }
    seen.add(id);
    result.push(id);
  }
  return result;
}

export function createBookmarkService(api) {
  if (!api || (typeof api !== 'object' && typeof api !== 'function')) {
    throw new BookmarkServiceError(
      'INVALID_ARGUMENT',
      'createBookmarkService(api) requires the injected browser.bookmarks API object',
    );
  }
  if (typeof api.getTree !== 'function') {
    throw new BookmarkServiceError('UNSUPPORTED_API', 'Injected bookmarks API must implement getTree()');
  }

  function requireApiMethod(name, operation) {
    if (typeof api[name] !== 'function') {
      throw new BookmarkServiceError(
        'UNSUPPORTED_API',
        `Injected bookmarks API does not implement ${name}()`,
        { operation, method: name },
      );
    }
  }

  async function fetchTree(operation) {
    if (typeof api.getTree !== 'function') {
      throw new BookmarkServiceError('UNSUPPORTED_API', 'Injected bookmarks API must implement getTree()', {
        operation,
        method: 'getTree',
      });
    }
    const tree = await callNative(operation, () => api.getTree(), { method: 'getTree' });
    if (!Array.isArray(tree)) {
      throw new BookmarkServiceError('TREE_INVALID', `${operation} must resolve to an array of tree nodes`, {
        operation,
      });
    }
    return tree;
  }

  async function getTree() {
    return fetchTree('load bookmark tree');
  }

  async function loadContext(operation) {
    const tree = await fetchTree(`load bookmark tree for ${operation}`);
    return buildTreeContext(tree);
  }

  async function getDestinationWithGet(parentId, operation) {
    const result = await callNative(
      `load destination folder "${parentId}"`,
      () => api.get(parentId),
      { id: parentId, operation, method: 'get' },
    );
    let node;
    if (Array.isArray(result)) {
      if (result.length === 0) {
        throw new BookmarkServiceError('NOT_FOUND', `Destination folder "${parentId}" does not exist`, {
          id: parentId,
          operation,
          field: 'parentId',
        });
      }
      if (result.length !== 1) {
        throw new BookmarkServiceError(
          'TREE_INVALID',
          `api.get("${parentId}") must resolve to exactly one bookmark node`,
          { id: parentId, operation, field: 'parentId' },
        );
      }
      node = result[0];
    } else {
      node = result;
    }
    if (!isRecord(node)) {
      throw new BookmarkServiceError(
        'TREE_INVALID',
        `api.get("${parentId}") returned an invalid bookmark node`,
        { id: parentId, operation, field: 'parentId' },
      );
    }
    if (node.id !== parentId) {
      throw new BookmarkServiceError(
        'TREE_INVALID',
        `api.get("${parentId}") returned node "${String(node.id)}" instead of "${parentId}"`,
        { id: parentId, operation, field: 'parentId' },
      );
    }
    if (!isFolderDestinationNode(node)) {
      throw new BookmarkServiceError('NOT_A_FOLDER', `Destination "${parentId}" is not a folder`, {
        id: parentId,
        operation,
        field: 'parentId',
      });
    }
    if (typeof node.parentId !== 'string' || node.parentId.trim().length === 0) {
      throw new BookmarkServiceError(
        'ROOT_NOT_WRITABLE',
        `Root node "${parentId}" cannot be used as a destination; choose a folder inside it`,
        { id: parentId, operation, field: 'parentId' },
      );
    }
    assertDestinationWritable(node, parentId, operation);
    return node;
  }

  async function resolveCreateDestination(parentId, operation) {
    if (typeof api.get === 'function') {
      return getDestinationWithGet(parentId, operation);
    }
    const context = await loadContext(operation);
    return resolveWritableDestination(context, parentId, operation);
  }

  async function createBookmark(input) {
    requireRecord(input, 'createBookmark(input)');
    const parentId = requireId(input.parentId, 'parentId');
    const title = requireTitle(input.title, 'title');
    const url = validateHttpUrl(input.url, 'url');

    await resolveCreateDestination(parentId, 'createBookmark');
    requireApiMethod('create', 'createBookmark');

    return callNative(
      'create bookmark',
      () => api.create({ parentId, title, url }),
      { parentId },
    );
  }

  async function createFolder(input) {
    requireRecord(input, 'createFolder(input)');
    const parentId = requireId(input.parentId, 'parentId');
    const title = requireTitle(input.title, 'title');

    await resolveCreateDestination(parentId, 'createFolder');
    requireApiMethod('create', 'createFolder');

    return callNative(
      'create folder',
      () => api.create({ parentId, title }),
      { parentId },
    );
  }

  async function updateBookmark(id, patch) {
    const bookmarkId = requireId(id, 'id');
    requireRecord(patch, 'updateBookmark(id, patch)');

    const allowedKeys = new Set(['title', 'url']);
    for (const key of Object.keys(patch)) {
      if (!allowedKeys.has(key)) {
        throw new BookmarkServiceError(
          'INVALID_ARGUMENT',
          `updateBookmark does not support field "${key}"; only title and url can be updated`,
          { field: key },
        );
      }
    }
    const hasTitle =
      Object.prototype.hasOwnProperty.call(patch, 'title') && patch.title !== undefined;
    const hasUrl = Object.prototype.hasOwnProperty.call(patch, 'url') && patch.url !== undefined;
    if (!hasTitle && !hasUrl) {
      throw new BookmarkServiceError(
        'INVALID_ARGUMENT',
        'updateBookmark requires at least one of title or url',
      );
    }
    const changes = {};
    if (hasTitle) changes.title = requireTitle(patch.title, 'title');
    if (hasUrl) changes.url = validateHttpUrl(patch.url, 'url');

    const context = await loadContext('updateBookmark');
    const node = getNodeOrThrow(context, bookmarkId, 'updateBookmark');
    assertNotProtected(context, bookmarkId, 'updateBookmark', 'update');
    if (!isBookmarkNode(node)) {
      throw new BookmarkServiceError('NOT_A_BOOKMARK', `Item "${bookmarkId}" is not a bookmark`, {
        id: bookmarkId,
        operation: 'updateBookmark',
      });
    }
    requireApiMethod('update', 'updateBookmark');

    return callNative(
      `update bookmark "${bookmarkId}"`,
      () => api.update(bookmarkId, changes),
      { id: bookmarkId },
    );
  }

  async function renameFolder(id, title) {
    const folderId = requireId(id, 'id');
    const nextTitle = requireTitle(title, 'title');

    const context = await loadContext('renameFolder');
    const node = getNodeOrThrow(context, folderId, 'renameFolder');
    assertNotProtected(context, folderId, 'renameFolder', 'rename');
    if (!isFolderNode(node)) {
      throw new BookmarkServiceError('NOT_A_FOLDER', `Item "${folderId}" is not a folder`, {
        id: folderId,
        operation: 'renameFolder',
      });
    }
    requireApiMethod('update', 'renameFolder');

    return callNative(
      `rename folder "${folderId}"`,
      () => api.update(folderId, { title: nextTitle }),
      { id: folderId },
    );
  }

  async function moveItems(ids, destination) {
    const operation = 'moveItems';
    const selectedIds = validateMoveIds(ids, operation);
    requireRecord(destination, 'moveItems(ids, destination)');
    const parentId = requireId(destination.parentId, 'parentId');
    const indexProvided = destination.index !== undefined;
    let requestedIndex;
    if (indexProvided) {
      if (!Number.isInteger(destination.index) || destination.index < 0) {
        throw new BookmarkServiceError(
          'INVALID_INDEX',
          'moveItems index must be a non-negative integer when provided',
          { operation, index: destination.index },
        );
      }
      requestedIndex = destination.index;
    }

    const context = await loadContext(operation);
    for (const id of selectedIds) {
      getNodeOrThrow(context, id, operation);
    }
    for (const id of selectedIds) {
      assertNotProtected(context, id, operation, 'move');
    }
    const destinationNode = resolveWritableDestination(context, parentId, operation);

    const selectedSet = new Set(selectedIds);
    for (const id of selectedIds) {
      let ancestor = context.parentOf.get(id);
      while (ancestor !== undefined && ancestor !== null) {
        if (selectedSet.has(ancestor)) {
          throw new BookmarkServiceError(
            'NESTED_SELECTION',
            `Cannot move nested selections together: "${ancestor}" contains "${id}"`,
            { operation, ancestorId: ancestor, id, ids: [ancestor, id] },
          );
        }
        ancestor = context.parentOf.get(ancestor);
      }
    }

    let cursor = parentId;
    while (cursor !== undefined && cursor !== null) {
      if (selectedSet.has(cursor)) {
        throw new BookmarkServiceError(
          'CYCLE',
          `Cannot move "${cursor}" into itself or one of its descendants ("${parentId}")`,
          { operation, id: cursor, parentId },
        );
      }
      cursor = context.parentOf.get(cursor);
    }

    const destinationChildrenIds = nodeChildren(destinationNode).map((child) => child.id);
    const remainingChildrenIds = destinationChildrenIds.filter((childId) => !selectedSet.has(childId));
    let insertIndex;
    if (indexProvided) {
      if (requestedIndex > remainingChildrenIds.length) {
        throw new BookmarkServiceError(
          'INDEX_OUT_OF_RANGE',
          `moveItems index ${requestedIndex} is out of range for destination "${parentId}" (allowed 0..${remainingChildrenIds.length})`,
          {
            operation,
            parentId,
            index: requestedIndex,
            maxIndex: remainingChildrenIds.length,
          },
        );
      }
      insertIndex = requestedIndex;
    } else {
      insertIndex = remainingChildrenIds.length;
    }

    requireApiMethod('move', operation);

    const movedNodes = [];
    const completedIds = [];
    let currentDestIds = destinationChildrenIds.slice();

    for (let step = 0; step < selectedIds.length; step += 1) {
      const id = selectedIds[step];
      const currentWithoutId = currentDestIds.filter((childId) => childId !== id);
      const unprocessed = new Set(selectedIds.slice(step + 1));
      const stable = currentWithoutId.filter((childId) => !unprocessed.has(childId));
      const stableIndex = insertIndex + step;
      let rawIndex;
      if (stableIndex < stable.length) {
        const anchorId = stable[stableIndex];
        rawIndex = currentWithoutId.indexOf(anchorId);
      } else {
        rawIndex = currentWithoutId.length;
      }

      try {
        const movedNode = await callNative(
          `move bookmark "${id}"`,
          () => api.move(id, { parentId, index: rawIndex }),
          { id, parentId, index: rawIndex },
        );
        movedNodes.push(movedNode);
        completedIds.push(id);
        currentDestIds = currentWithoutId.slice();
        currentDestIds.splice(rawIndex, 0, id);
      } catch (error) {
        let refreshedTree = null;
        let refreshError = null;
        try {
          refreshedTree = await fetchTree('refresh bookmark tree after move failure');
        } catch (refreshFailure) {
          refreshError = refreshFailure;
        }

        const partial = completedIds.length > 0;
        const code = partial ? 'PARTIAL_MOVE_FAILURE' : 'MOVE_FAILED';
        const reason =
          error && typeof error.message === 'string' && error.message.length > 0
            ? error.message
            : String(error);
        const completedLabel = completedIds.length > 0 ? completedIds.join(', ') : 'none';
        const rootCause =
          error instanceof BookmarkServiceError && error.cause !== undefined ? error.cause : error;
        throw new BookmarkServiceError(
          code,
          `moveItems failed for "${id}" after ${completedIds.length} of ${selectedIds.length} item(s) were moved (completed: ${completedLabel}): ${reason}`,
          {
            cause: rootCause,
            operation,
            failedId: id,
            completedIds: [...completedIds],
            completed: [...completedIds],
            remainingIds: selectedIds.slice(step + 1),
            partial,
            refreshed: refreshedTree !== null,
            refreshedTree,
            tree: refreshedTree,
            refreshError,
            movedNodes: [...movedNodes],
            refresh: () => getTree(),
          },
        );
      }
    }

    return movedNodes;
  }

  async function removeItem(id, options = {}) {
    const itemId = requireId(id, 'id');
    if (options === undefined) options = {};
    if (!isRecord(options)) {
      throw new BookmarkServiceError('INVALID_ARGUMENT', 'removeItem options must be an object');
    }
    const recursive = options.recursive === undefined ? false : options.recursive;
    if (typeof recursive !== 'boolean') {
      throw new BookmarkServiceError('INVALID_ARGUMENT', 'removeItem recursive option must be a boolean');
    }

    const context = await loadContext('removeItem');
    const node = getNodeOrThrow(context, itemId, 'removeItem');
    assertNotProtected(context, itemId, 'removeItem', 'delete');
    const folder = isFolderNode(node);
    const children = nodeChildren(node);

    if (folder && !recursive && children.length > 0) {
      throw new BookmarkServiceError(
        'NON_EMPTY_FOLDER',
        `Cannot delete non-empty folder "${itemId}" without recursive: true`,
        { id: itemId, operation: 'removeItem', childCount: children.length },
      );
    }

    let methodName = 'remove';
    if (folder && recursive && typeof api.removeTree === 'function') {
      methodName = 'removeTree';
    }
    requireApiMethod(methodName, 'removeItem');

    await callNative(
      `remove item "${itemId}"`,
      () => {
        if (methodName === 'removeTree') {
          return api.removeTree(itemId);
        }
        if (folder && recursive) {
          return api.remove(itemId, { recursive: true });
        }
        return api.remove(itemId);
      },
      { id: itemId, recursive },
    );

    return node;
  }

  function collectEventTargets() {
    const names = new Set(KNOWN_EVENT_NAMES);
    for (const key of Object.keys(api)) {
      if (key.startsWith('on')) names.add(key);
    }
    const targets = [];
    for (const name of names) {
      const event = api[name];
      if (event && typeof event.addListener === 'function') {
        targets.push([name, event]);
      }
    }
    return targets;
  }

  function subscribe(callback) {
    if (typeof callback !== 'function') {
      throw new BookmarkServiceError('INVALID_ARGUMENT', 'subscribe(callback) requires a function');
    }

    const bindings = [];
    for (const [name, event] of collectEventTargets()) {
      const listener = (...args) => {
        const first = args[0];
        const shortName = name.startsWith('on') ? name.slice(2) : name;
        const kind = shortName.length > 0 ? shortName[0].toLowerCase() + shortName.slice(1) : shortName;
        const record = {
          type: name,
          event: name,
          name,
          kind,
          action: kind,
          args,
          payload: first,
          data: first,
          id:
            typeof first === 'string'
              ? first
              : first && typeof first === 'object' && typeof first.id === 'string'
                ? first.id
                : undefined,
        };
        try {
          callback(record);
        } catch (_error) {
          return;
        }
      };
      event.addListener(listener);
      bindings.push({ event, listener });
    }

    let active = true;
    return function unsubscribe() {
      if (!active) return;
      active = false;
      for (const { event, listener } of bindings) {
        try {
          if (typeof event.removeListener === 'function') {
            event.removeListener(listener);
          } else if (typeof event.remove === 'function') {
            event.remove(listener);
          }
        } catch (_error) {
          continue;
        }
      }
      bindings.length = 0;
    };
  }

  return {
    getTree,
    createBookmark,
    createFolder,
    updateBookmark,
    renameFolder,
    moveItems,
    removeItem,
    subscribe,
  };
}
