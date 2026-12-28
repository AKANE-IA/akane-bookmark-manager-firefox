import { createBookmarkService } from '../src/bookmarks.js';

function formatValue(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  try {
    const serialized = JSON.stringify(value);
    return serialized === undefined ? String(value) : serialized;
  } catch (_error) {
    return String(value);
  }
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message || 'Assertion failed');
  }
}

function assertEqual(actual, expected, message) {
  if (!Object.is(actual, expected)) {
    throw new Error(
      `${message || 'assertEqual failed'}: expected ${formatValue(expected)}, got ${formatValue(actual)}`,
    );
  }
}

function deepEqual(actual, expected) {
  if (Object.is(actual, expected)) return true;
  if (typeof actual !== 'object' || typeof expected !== 'object' || actual === null || expected === null) {
    return false;
  }
  if (Array.isArray(actual) !== Array.isArray(expected)) return false;
  if (Array.isArray(actual)) {
    if (actual.length !== expected.length) return false;
    for (let index = 0; index < actual.length; index += 1) {
      if (!deepEqual(actual[index], expected[index])) return false;
    }
    return true;
  }
  const actualKeys = Object.keys(actual);
  const expectedKeys = Object.keys(expected);
  if (actualKeys.length !== expectedKeys.length) return false;
  for (const key of actualKeys) {
    if (!Object.prototype.hasOwnProperty.call(expected, key)) return false;
    if (!deepEqual(actual[key], expected[key])) return false;
  }
  return true;
}

function assertDeepEqual(actual, expected, message) {
  if (!deepEqual(actual, expected)) {
    throw new Error(
      `${message || 'assertDeepEqual failed'}: expected ${formatValue(expected)}, got ${formatValue(actual)}`,
    );
  }
}

async function assertRejects(promise, matcher, message) {
  let rejected = false;
  let error = null;
  try {
    await promise;
  } catch (caught) {
    rejected = true;
    error = caught;
  }
  if (!rejected) {
    throw new Error(`${message || 'Expected promise to reject'}: promise resolved`);
  }
  if (matcher !== undefined) {
    let matched;
    if (typeof matcher === 'function') {
      matched = Boolean(matcher(error));
    } else if (matcher instanceof RegExp) {
      matched = error instanceof Error && matcher.test(error.message);
    } else if (typeof matcher === 'string') {
      matched = error instanceof Error && error.message.includes(matcher);
    } else {
      matched = true;
    }
    if (!matched) {
      const label = error && error.message ? error.message : String(error);
      const code = error && error.code ? ` [${error.code}]` : '';
      throw new Error(`${message || 'Unexpected rejection'}: matcher failed for "${label}"${code}`);
    }
  }
  return error;
}

function clone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function findTreeNode(tree, id) {
  if (!Array.isArray(tree)) return null;
  for (const node of tree) {
    if (node.id === id) return node;
    if (Array.isArray(node.children)) {
      const found = findTreeNode(node.children, id);
      if (found) return found;
    }
  }
  return null;
}

function childIds(tree, parentId) {
  const node = findTreeNode(tree, parentId);
  if (!node || !Array.isArray(node.children)) return [];
  return node.children.map((child) => child.id);
}

function createDefaultTree() {
  return [
    {
      id: 'synthetic-root-7f3',
      title: 'Synthetic Root',
      type: 'folder',
      children: [
        {
          id: 'synthetic-menu-7f3',
          parentId: 'synthetic-root-7f3',
          title: 'Synthetic Menu Root',
          type: 'folder',
          children: [
            {
              id: 'seed-bookmark-menu',
              parentId: 'synthetic-menu-7f3',
              title: 'Unrelated Seed Menu Bookmark',
              type: 'bookmark',
              url: 'https://seed-menu.example/',
            },
          ],
        },
        {
          id: 'synthetic-toolbar-7f3',
          parentId: 'synthetic-root-7f3',
          title: 'Synthetic Toolbar Root',
          type: 'folder',
          children: [
            {
              id: 'seed-folder-toolbar',
              parentId: 'synthetic-toolbar-7f3',
              title: 'Seed Folder',
              type: 'folder',
              children: [
                {
                  id: 'seed-bookmark-nested',
                  parentId: 'seed-folder-toolbar',
                  title: 'Nested Seed Bookmark',
                  type: 'bookmark',
                  url: 'https://nested.example/',
                },
              ],
            },
          ],
        },
        {
          id: 'synthetic-unfiled-7f3',
          parentId: 'synthetic-root-7f3',
          title: 'Synthetic Unfiled Root',
          type: 'folder',
          children: [],
        },
      ],
    },
  ];
}

function makeFakeEvent() {
  const listeners = new Set();
  return {
    addListener(listener) {
      if (typeof listener !== 'function') {
        throw new TypeError('listener must be a function');
      }
      listeners.add(listener);
    },
    removeListener(listener) {
      listeners.delete(listener);
    },
    hasListener(listener) {
      return listeners.has(listener);
    },
    emit(...args) {
      for (const listener of Array.from(listeners)) {
        listener(...args);
      }
    },
    listenerCount() {
      return listeners.size;
    },
  };
}

function createFakeBookmarksApi(options = {}) {
  const state = {
    tree: options.tree ? clone(options.tree) : createDefaultTree(),
    nextId: 1,
  };
  const calls = {
    getTree: 0,
    get: [],
    create: [],
    update: [],
    move: [],
    remove: [],
    removeTree: [],
  };
  const failures = {
    getTree: null,
    get: null,
    create: null,
    update: null,
    move: null,
    remove: null,
    removeTree: null,
  };
  const events = {};
  const api = {};

  function addEvent(name) {
    const event = makeFakeEvent();
    events[name] = event;
    api[name] = event;
    return event;
  }

  for (const name of [
    'onCreated',
    'onChanged',
    'onMoved',
    'onRemoved',
    'onChildrenReordered',
    'onImportBegan',
    'onImportEnded',
  ]) {
    addEvent(name);
  }

  function maybeFail(operation, ...args) {
    const failure = failures[operation];
    if (!failure) return;
    const outcome = typeof failure === 'function' ? failure(...args) : failure;
    if (!outcome) return;
    if (outcome instanceof Error) throw outcome;
    throw new Error(typeof outcome === 'string' ? outcome : `Synthetic ${operation} failure`);
  }

  function findEntry(id) {
    function walk(nodes, parentNode) {
      for (let index = 0; index < nodes.length; index += 1) {
        const node = nodes[index];
        if (node.id === id) {
          return { node, siblings: nodes, index, parentNode };
        }
        if (Array.isArray(node.children)) {
          const found = walk(node.children, node);
          if (found) return found;
        }
      }
      return null;
    }
    return walk(state.tree, null);
  }

  api.getTree = async () => {
    calls.getTree += 1;
    maybeFail('getTree');
    return clone(state.tree);
  };

  if (options.withGet === true) {
    api.get = async (id) => {
      calls.get.push(clone(id));
      maybeFail('get', id);
      const entry = findEntry(id);
      if (!entry) {
        throw new Error(`Can't find bookmark for "${id}"`);
      }
      const { children: _children, ...node } = entry.node;
      return [clone(node)];
    };
  }

  api.create = async (details) => {
    calls.create.push(clone(details));
    maybeFail('create', details);
    if (!details || typeof details !== 'object') {
      throw new Error('create requires a details object');
    }
    const parent = findEntry(details.parentId);
    if (!parent || !Array.isArray(parent.node.children)) {
      throw new Error(`Parent folder "${details.parentId}" not found`);
    }
    const id = `synthetic-created-${state.nextId}`;
    state.nextId += 1;
    const isFolder =
      details.type === 'folder' || (details.url === undefined && details.type !== 'bookmark');
    const node = isFolder
      ? {
          id,
          parentId: parent.node.id,
          title: details.title !== undefined ? details.title : '',
          type: 'folder',
          children: [],
        }
      : {
          id,
          parentId: parent.node.id,
          title: details.title !== undefined ? details.title : '',
          type: 'bookmark',
          url: details.url,
        };
    const insertIndex =
      details.index === undefined ? parent.node.children.length : details.index;
    if (!Number.isInteger(insertIndex) || insertIndex < 0 || insertIndex > parent.node.children.length) {
      throw new Error(`Invalid create index ${insertIndex}`);
    }
    parent.node.children.splice(insertIndex, 0, node);
    events.onCreated.emit(id, clone(node));
    return clone(node);
  };

  api.update = async (id, changes) => {
    calls.update.push({ id, changes: clone(changes) });
    maybeFail('update', id, changes);
    const entry = findEntry(id);
    if (!entry) {
      throw new Error(`Item "${id}" not found`);
    }
    if (changes && Object.prototype.hasOwnProperty.call(changes, 'title')) {
      entry.node.title = changes.title;
    }
    if (changes && Object.prototype.hasOwnProperty.call(changes, 'url')) {
      if (entry.node.type === 'folder') {
        throw new Error(`Cannot set url on folder "${id}"`);
      }
      entry.node.url = changes.url;
    }
    events.onChanged.emit(id, clone(changes));
    return clone(entry.node);
  };

  api.move = async (id, destination) => {
    calls.move.push({ id, destination: clone(destination) });
    maybeFail('move', id, destination);
    if (!destination || typeof destination.parentId !== 'string') {
      throw new Error('move requires destination.parentId');
    }
    const entry = findEntry(id);
    if (!entry) {
      throw new Error(`Item "${id}" not found`);
    }
    const target = findEntry(destination.parentId);
    if (!target || !Array.isArray(target.node.children)) {
      throw new Error(`Destination folder "${destination.parentId}" not found`);
    }
    const oldParentId = entry.parentNode ? entry.parentNode.id : undefined;
    const oldIndex = entry.index;
    entry.siblings.splice(entry.index, 1);
    const insertIndex =
      destination.index === undefined ? target.node.children.length : destination.index;
    if (
      !Number.isInteger(insertIndex) ||
      insertIndex < 0 ||
      insertIndex > target.node.children.length
    ) {
      throw new Error(`Move index ${insertIndex} out of range`);
    }
    target.node.children.splice(insertIndex, 0, entry.node);
    entry.node.parentId = target.node.id;
    events.onMoved.emit(id, {
      parentId: target.node.id,
      index: insertIndex,
      oldParentId,
      oldIndex,
    });
    return clone(entry.node);
  };

  api.remove = async (id, removalOptions) => {
    calls.remove.push(clone(id));
    maybeFail('remove', id, removalOptions);
    const entry = findEntry(id);
    if (!entry) {
      throw new Error(`Item "${id}" not found`);
    }
    const hasChildren = Array.isArray(entry.node.children) && entry.node.children.length > 0;
    if (hasChildren && !(removalOptions && removalOptions.recursive === true)) {
      throw new Error(`Cannot remove non-empty folder "${id}"`);
    }
    entry.siblings.splice(entry.index, 1);
    events.onRemoved.emit(id, {
      parentId: entry.parentNode ? entry.parentNode.id : undefined,
      index: entry.index,
      node: clone(entry.node),
    });
  };

  api.removeTree = async (id) => {
    calls.removeTree.push(clone(id));
    maybeFail('removeTree', id);
    const entry = findEntry(id);
    if (!entry) {
      throw new Error(`Item "${id}" not found`);
    }
    entry.siblings.splice(entry.index, 1);
    events.onRemoved.emit(id, {
      parentId: entry.parentNode ? entry.parentNode.id : undefined,
      index: entry.index,
      node: clone(entry.node),
    });
  };

  return {
    api,
    calls,
    failures,
    events,
    addEvent,
    emit(name, ...args) {
      if (!events[name]) {
        throw new Error(`Unknown synthetic event "${name}"`);
      }
      events[name].emit(...args);
    },
    snapshot() {
      return clone(state.tree);
    },
  };
}

const TESTS = [];

function test(name, run) {
  TESTS.push({ name, run });
}

test('getTree returns the native tree array from the injected API', async () => {
  const fake = createFakeBookmarksApi();
  const service = createBookmarkService(fake.api);
  const tree = await service.getTree();
  assert(Array.isArray(tree), 'getTree must return an array');
  assertDeepEqual(tree, fake.snapshot(), 'getTree must return the native tree');
  assertEqual(tree[0].id, 'synthetic-root-7f3', 'root id should come from the injected API');
});

test('createBookmark adds valid HTTP(S) bookmarks and preserves unrelated data', async () => {
  const fake = createFakeBookmarksApi();
  const service = createBookmarkService(fake.api);
  const notifications = [];
  const unsubscribe = service.subscribe((event) => notifications.push(event));
  const unrelatedBefore = fake.snapshot()[0].children[0].children[0];

  const httpsNode = await service.createBookmark({
    parentId: 'synthetic-toolbar-7f3',
    title: 'Synthetic HTTPS Bookmark',
    url: 'https://synthetic.example/path?x=1',
  });
  const httpNode = await service.createBookmark({
    parentId: 'synthetic-unfiled-7f3',
    title: 'Synthetic HTTP Bookmark',
    url: 'http://plain.example/',
  });

  assertEqual(httpsNode.title, 'Synthetic HTTPS Bookmark', 'created title');
  assertEqual(httpsNode.url, 'https://synthetic.example/path?x=1', 'created url');
  assertEqual(httpsNode.parentId, 'synthetic-toolbar-7f3', 'created parent');
  assertEqual(httpsNode.type, 'bookmark', 'created type');
  assertEqual(httpNode.url, 'http://plain.example/', 'http url accepted');

  const tree = await service.getTree();
  assertDeepEqual(
    tree[0].children[0].children[0],
    unrelatedBefore,
    'unrelated bookmark must be preserved',
  );
  const toolbarIds = childIds(tree, 'synthetic-toolbar-7f3');
  assert(toolbarIds.includes(httpsNode.id), 'new bookmark must be visible in the tree');
  assertEqual(toolbarIds[toolbarIds.length - 1], httpsNode.id, 'new bookmark must be appended');
  assertEqual(fake.calls.create.length, 2, 'native create should be called twice');

  assertEqual(notifications.length, 2, 'two onCreated notifications expected');
  assertEqual(notifications[0].type, 'onCreated', 'notification type');
  assertEqual(notifications[0].payload, httpsNode.id, 'notification payload id');
  assertEqual(notifications[0].args[1].id, httpsNode.id, 'notification node');
  unsubscribe();
});

test('createBookmark rejects invalid URLs without mutating the tree', async () => {
  const fake = createFakeBookmarksApi();
  const service = createBookmarkService(fake.api);
  const before = fake.snapshot();
  const invalidUrls = [
    'javascript:alert(1)',
    'ftp://synthetic.example/file',
    'not a url',
    'file:///tmp/synthetic',
    'https://',
    '',
    42,
  ];
  for (const url of invalidUrls) {
    await assertRejects(
      service.createBookmark({
        parentId: 'synthetic-unfiled-7f3',
        title: 'Invalid URL Item',
        url,
      }),
      (error) => error.code === 'INVALID_URL',
      `url ${formatValue(url)} should be rejected`,
    );
  }
  assertEqual(fake.calls.create.length, 0, 'native create must not be called');
  assertDeepEqual(fake.snapshot(), before, 'tree must be unchanged');
  assertDeepEqual(await service.getTree(), before, 'visible tree must be unchanged');
});

test('createFolder and renameFolder handle writable destinations and validation', async () => {
  const fake = createFakeBookmarksApi();
  const service = createBookmarkService(fake.api);
  const notifications = [];
  const unsubscribe = service.subscribe((event) => notifications.push(event));

  const folder = await service.createFolder({
    parentId: 'synthetic-unfiled-7f3',
    title: 'Synthetic Folder One',
  });
  assertEqual(folder.type, 'folder', 'created node must be a folder');
  assertDeepEqual(folder.children || [], [], 'new folder must be empty');

  const nested = await service.createFolder({
    parentId: folder.id,
    title: 'Synthetic Folder Two',
  });
  assertEqual(nested.parentId, folder.id, 'nested folder parent');

  const renamed = await service.renameFolder(folder.id, 'Synthetic Folder Renamed');
  assertEqual(renamed.title, 'Synthetic Folder Renamed', 'renamed title');

  await assertRejects(
    service.createFolder({ parentId: 'seed-bookmark-menu', title: 'Bad Parent' }),
    (error) => error.code === 'NOT_A_FOLDER',
  );
  await assertRejects(
    service.createFolder({ parentId: 'synthetic-unfiled-7f3', title: '   ' }),
    (error) => error.code === 'INVALID_ARGUMENT',
  );
  await assertRejects(
    service.createFolder({ parentId: 'missing-folder', title: 'Missing Parent' }),
    (error) => error.code === 'NOT_FOUND',
  );
  await assertRejects(
    service.createBookmark({
      parentId: 'synthetic-root-7f3',
      title: 'Root Child',
      url: 'https://root.example/',
    }),
    (error) => error.code === 'ROOT_NOT_WRITABLE',
  );
  await assertRejects(
    service.createBookmark({
      parentId: 'missing-folder',
      title: 'Missing Parent',
      url: 'https://missing.example/',
    }),
    (error) => error.code === 'NOT_FOUND',
  );
  await assertRejects(
    service.createBookmark({
      parentId: 'seed-bookmark-menu',
      title: 'Not A Folder Parent',
      url: 'https://not-folder.example/',
    }),
    (error) => error.code === 'NOT_A_FOLDER',
  );
  await assertRejects(
    service.renameFolder('seed-bookmark-menu', 'Bad Rename'),
    (error) => error.code === 'NOT_A_FOLDER',
  );
  await assertRejects(
    service.renameFolder('missing-folder', 'Missing Rename'),
    (error) => error.code === 'NOT_FOUND',
  );

  const beforeProtected = fake.snapshot();
  await assertRejects(
    service.renameFolder('synthetic-menu-7f3', 'Hijacked'),
    (error) => error.code === 'PROTECTED_ITEM',
  );
  assertDeepEqual(fake.snapshot(), beforeProtected, 'protected built-in folder must not change');
  assertEqual(fake.calls.create.length, 2, 'only two folders should be created');
  assertEqual(fake.calls.update.length, 1, 'only the valid rename should call update');
  assertEqual(
    notifications.filter((event) => event.type === 'onChanged').length,
    1,
    'one onChanged notification expected',
  );
  assertEqual(
    notifications.filter((event) => event.type === 'onCreated').length,
    2,
    'two onCreated notifications expected',
  );
  unsubscribe();
});

test('updateBookmark edits title and url while preserving unrelated bookmarks', async () => {
  const fake = createFakeBookmarksApi();
  const service = createBookmarkService(fake.api);
  const notifications = [];
  const unsubscribe = service.subscribe((event) => notifications.push(event));

  const created = await service.createBookmark({
    parentId: 'synthetic-unfiled-7f3',
    title: 'Synthetic Editable',
    url: 'https://before.example/',
  });
  const titleUpdated = await service.updateBookmark(created.id, {
    title: 'Synthetic Editable Renamed',
  });
  assertEqual(titleUpdated.title, 'Synthetic Editable Renamed', 'title update');
  assertEqual(titleUpdated.url, 'https://before.example/', 'url preserved on title update');

  const urlUpdated = await service.updateBookmark(created.id, {
    url: 'http://after.example/new',
  });
  assertEqual(urlUpdated.url, 'http://after.example/new', 'url update');
  assertEqual(urlUpdated.title, 'Synthetic Editable Renamed', 'title preserved on url update');

  const bothUpdated = await service.updateBookmark(created.id, {
    title: 'Synthetic Final Title',
    url: 'https://final.example/',
  });
  assertEqual(bothUpdated.title, 'Synthetic Final Title', 'combined title update');
  assertEqual(bothUpdated.url, 'https://final.example/', 'combined url update');

  const beforeInvalid = fake.snapshot();
  await assertRejects(
    service.updateBookmark(created.id, { url: 'javascript:alert(1)' }),
    (error) => error.code === 'INVALID_URL',
  );
  await assertRejects(
    service.updateBookmark(created.id, {}),
    (error) => error.code === 'INVALID_ARGUMENT',
  );
  await assertRejects(
    service.updateBookmark(created.id, { title: '' }),
    (error) => error.code === 'INVALID_ARGUMENT',
  );
  await assertRejects(
    service.updateBookmark(created.id, { title: 'Synthetic', extra: 'nope' }),
    (error) => error.code === 'INVALID_ARGUMENT',
  );
  assertDeepEqual(fake.snapshot(), beforeInvalid, 'invalid updates must not mutate the tree');

  const folder = await service.createFolder({
    parentId: 'synthetic-unfiled-7f3',
    title: 'Synthetic Not A Bookmark',
  });
  await assertRejects(
    service.updateBookmark(folder.id, { title: 'No Folder Update' }),
    (error) => error.code === 'NOT_A_BOOKMARK',
  );
  await assertRejects(
    service.updateBookmark('missing-id', { title: 'No Update' }),
    (error) => error.code === 'NOT_FOUND',
  );
  await assertRejects(
    service.updateBookmark('synthetic-toolbar-7f3', { title: 'No Built-in Update' }),
    (error) => error.code === 'PROTECTED_ITEM',
  );

  const tree = await service.getTree();
  assertEqual(
    findTreeNode(tree, 'seed-bookmark-menu').url,
    'https://seed-menu.example/',
    'unrelated seed bookmark preserved',
  );
  assertEqual(
    findTreeNode(tree, 'seed-bookmark-nested').url,
    'https://nested.example/',
    'unrelated nested seed bookmark preserved',
  );
  assertEqual(fake.calls.update.length, 3, 'only valid updates should call native update');
  assertEqual(
    notifications.filter((event) => event.type === 'onChanged').length,
    3,
    'three onChanged notifications expected',
  );
  unsubscribe();
});

test('moveItems appends in selection order when index is omitted', async () => {
  const fake = createFakeBookmarksApi();
  const service = createBookmarkService(fake.api);

  const destination = await service.createFolder({
    parentId: 'synthetic-unfiled-7f3',
    title: 'Synthetic Append Destination',
  });
  const source = await service.createFolder({
    parentId: 'synthetic-unfiled-7f3',
    title: 'Synthetic Append Source',
  });
  const existingOne = await service.createBookmark({
    parentId: destination.id,
    title: 'Existing One',
    url: 'https://existing-one.example/',
  });
  const existingTwo = await service.createBookmark({
    parentId: destination.id,
    title: 'Existing Two',
    url: 'https://existing-two.example/',
  });
  const firstMoved = await service.createBookmark({
    parentId: source.id,
    title: 'Moved One',
    url: 'https://moved-one.example/',
  });
  const secondMoved = await service.createBookmark({
    parentId: source.id,
    title: 'Moved Two',
    url: 'https://moved-two.example/',
  });
  const thirdMoved = await service.createBookmark({
    parentId: source.id,
    title: 'Moved Three',
    url: 'https://moved-three.example/',
  });

  const movedNodes = await service.moveItems(
    [secondMoved.id, firstMoved.id, thirdMoved.id],
    { parentId: destination.id },
  );
  assertDeepEqual(
    movedNodes.map((node) => node.id),
    [secondMoved.id, firstMoved.id, thirdMoved.id],
    'resolved nodes must follow selection order',
  );

  const tree = await service.getTree();
  assertDeepEqual(
    childIds(tree, destination.id),
    [
      existingOne.id,
      existingTwo.id,
      secondMoved.id,
      firstMoved.id,
      thirdMoved.id,
    ],
    'append must preserve selection order after existing children',
  );
  assertDeepEqual(childIds(tree, source.id), [], 'source folder must be emptied');
});

test('moveItems honors explicit indices and same-folder reorder semantics', async () => {
  const fake = createFakeBookmarksApi();
  const service = createBookmarkService(fake.api);

  const destination = await service.createFolder({
    parentId: 'synthetic-unfiled-7f3',
    title: 'Synthetic Reorder Destination',
  });
  const a = await service.createBookmark({
    parentId: destination.id,
    title: 'A',
    url: 'https://a.example/',
  });
  const b = await service.createBookmark({
    parentId: destination.id,
    title: 'B',
    url: 'https://b.example/',
  });
  const c = await service.createBookmark({
    parentId: destination.id,
    title: 'C',
    url: 'https://c.example/',
  });
  const d = await service.createBookmark({
    parentId: destination.id,
    title: 'D',
    url: 'https://d.example/',
  });

  assertDeepEqual(
    childIds(fake.snapshot(), destination.id),
    [a.id, b.id, c.id, d.id],
    'initial order',
  );

  await service.moveItems([c.id], { parentId: destination.id, index: 0 });
  assertDeepEqual(
    childIds(fake.snapshot(), destination.id),
    [c.id, a.id, b.id, d.id],
    'single item move to index 0',
  );

  const reordered = await service.moveItems([c.id, d.id], {
    parentId: destination.id,
    index: 1,
  });
  assertDeepEqual(
    reordered.map((node) => node.id),
    [c.id, d.id],
    'reorder resolves moved nodes in selection order',
  );
  assertDeepEqual(
    childIds(fake.snapshot(), destination.id),
    [a.id, c.id, d.id, b.id],
    'multiple same-folder items must land in selection order at index 1',
  );

  const otherSource = await service.createFolder({
    parentId: 'synthetic-unfiled-7f3',
    title: 'Synthetic Other Source',
  });
  const x = await service.createBookmark({
    parentId: otherSource.id,
    title: 'X',
    url: 'https://x.example/',
  });
  await service.moveItems([x.id], { parentId: destination.id, index: 1 });
  assertDeepEqual(
    childIds(fake.snapshot(), destination.id),
    [a.id, x.id, c.id, d.id, b.id],
    'cross-folder item must land at explicit index',
  );

  await service.moveItems([b.id], { parentId: destination.id, index: 0 });
  assertDeepEqual(
    childIds(fake.snapshot(), destination.id),
    [b.id, a.id, x.id, c.id, d.id],
    'item moved to index 0',
  );

  const beforeInvalid = fake.snapshot();
  const moveCallsBeforeInvalid = fake.calls.move.length;
  await assertRejects(
    service.moveItems([b.id], { parentId: destination.id, index: 5 }),
    (error) => error.code === 'INDEX_OUT_OF_RANGE',
  );
  await assertRejects(
    service.moveItems([b.id], { parentId: destination.id, index: -1 }),
    (error) => error.code === 'INVALID_INDEX',
  );
  await assertRejects(
    service.moveItems([b.id], { parentId: destination.id, index: 1.5 }),
    (error) => error.code === 'INVALID_INDEX',
  );
  await assertRejects(
    service.moveItems([b.id], { parentId: destination.id, index: '1' }),
    (error) => error.code === 'INVALID_INDEX',
  );
  assertEqual(fake.calls.move.length, moveCallsBeforeInvalid, 'invalid indices must not call move');
  assertDeepEqual(fake.snapshot(), beforeInvalid, 'invalid indices must not mutate the tree');
});

test('moveItems rejects protected roots and built-in root folders as items', async () => {
  const fake = createFakeBookmarksApi();
  const service = createBookmarkService(fake.api);
  const before = fake.snapshot();
  const protectedIds = [
    'synthetic-root-7f3',
    'synthetic-menu-7f3',
    'synthetic-toolbar-7f3',
    'synthetic-unfiled-7f3',
  ];

  for (const id of protectedIds) {
    await assertRejects(
      service.renameFolder(id, 'Synthetic Hijack'),
      (error) => error.code === 'PROTECTED_ITEM',
      `rename protected ${id}`,
    );
    await assertRejects(
      service.removeItem(id),
      (error) => error.code === 'PROTECTED_ITEM',
      `remove protected ${id}`,
    );
    await assertRejects(
      service.removeItem(id, { recursive: true }),
      (error) => error.code === 'PROTECTED_ITEM',
      `recursive remove protected ${id}`,
    );
    await assertRejects(
      service.moveItems([id], { parentId: 'synthetic-toolbar-7f3' }),
      (error) => error.code === 'PROTECTED_ITEM',
      `move protected ${id}`,
    );
  }

  assertDeepEqual(fake.snapshot(), before, 'protected items must remain unchanged');
  assertEqual(fake.calls.update.length, 0, 'no update should reach native API');
  assertEqual(fake.calls.remove.length, 0, 'no remove should reach native API');
  assertEqual(fake.calls.removeTree.length, 0, 'no removeTree should reach native API');
  assertEqual(fake.calls.move.length, 0, 'no move should reach native API');
});

test('moveItems allows built-in root folders as destinations and validates destinations and IDs', async () => {
  const fake = createFakeBookmarksApi();
  const service = createBookmarkService(fake.api);

  const destinationFolder = await service.createFolder({
    parentId: 'synthetic-toolbar-7f3',
    title: 'Synthetic Movable Folder',
  });
  const movable = await service.createBookmark({
    parentId: 'synthetic-menu-7f3',
    title: 'Synthetic Movable',
    url: 'https://movable.example/',
  });

  await assertRejects(
    service.moveItems([], { parentId: 'synthetic-unfiled-7f3' }),
    (error) => error.code === 'INVALID_IDS',
  );
  await assertRejects(
    service.moveItems('not-an-array', { parentId: 'synthetic-unfiled-7f3' }),
    (error) => error.code === 'INVALID_IDS',
  );
  await assertRejects(
    service.moveItems([42], { parentId: 'synthetic-unfiled-7f3' }),
    (error) => error.code === 'INVALID_IDS',
  );
  await assertRejects(
    service.moveItems([movable.id, movable.id], { parentId: 'synthetic-unfiled-7f3' }),
    (error) => error.code === 'DUPLICATE_IDS',
  );
  await assertRejects(
    service.moveItems(['missing-id'], { parentId: 'synthetic-unfiled-7f3' }),
    (error) => error.code === 'NOT_FOUND',
  );
  await assertRejects(
    service.moveItems([movable.id], { parentId: 'missing-folder' }),
    (error) => error.code === 'NOT_FOUND',
  );
  await assertRejects(
    service.moveItems([movable.id], { parentId: 'seed-bookmark-menu' }),
    (error) => error.code === 'NOT_A_FOLDER',
  );
  await assertRejects(
    service.moveItems([movable.id], { parentId: 'synthetic-root-7f3' }),
    (error) => error.code === 'ROOT_NOT_WRITABLE',
  );
  await assertRejects(
    service.moveItems([movable.id], null),
    (error) => error.code === 'INVALID_ARGUMENT',
  );
  await assertRejects(
    service.moveItems([movable.id], { parentId: 'synthetic-unfiled-7f3', index: -1 }),
    (error) => error.code === 'INVALID_INDEX',
  );
  await assertRejects(
    service.moveItems([movable.id], { parentId: 'synthetic-unfiled-7f3', index: 1.5 }),
    (error) => error.code === 'INVALID_INDEX',
  );
  assertEqual(fake.calls.move.length, 0, 'invalid move requests must not call native move');

  const moved = await service.moveItems([movable.id], {
    parentId: 'synthetic-toolbar-7f3',
  });
  assertDeepEqual(
    moved.map((node) => node.id),
    [movable.id],
    'moving into a built-in root folder should resolve the moved node',
  );
  const toolbarIds = childIds(await service.getTree(), 'synthetic-toolbar-7f3');
  assert(toolbarIds.includes(destinationFolder.id), 'existing folder must be preserved');
  assertEqual(
    toolbarIds[toolbarIds.length - 1],
    movable.id,
    'built-in root folder must accept moved items',
  );
});

test('moveItems rejects cycles and nested selections before moving anything', async () => {
  const fake = createFakeBookmarksApi();
  const service = createBookmarkService(fake.api);

  const parent = await service.createFolder({
    parentId: 'synthetic-unfiled-7f3',
    title: 'Synthetic Parent Folder',
  });
  const child = await service.createFolder({
    parentId: parent.id,
    title: 'Synthetic Child Folder',
  });
  const grandchild = await service.createFolder({
    parentId: child.id,
    title: 'Synthetic Grandchild Folder',
  });
  const deepBookmark = await service.createBookmark({
    parentId: grandchild.id,
    title: 'Synthetic Deep Bookmark',
    url: 'https://deep.example/',
  });
  const outside = await service.createFolder({
    parentId: 'synthetic-unfiled-7f3',
    title: 'Synthetic Outside Folder',
  });

  const beforeInvalid = fake.snapshot();
  await assertRejects(
    service.moveItems([parent.id], { parentId: parent.id }),
    (error) => error.code === 'CYCLE',
  );
  await assertRejects(
    service.moveItems([parent.id], { parentId: child.id }),
    (error) => error.code === 'CYCLE',
  );
  await assertRejects(
    service.moveItems([parent.id], { parentId: grandchild.id }),
    (error) => error.code === 'CYCLE',
  );
  await assertRejects(
    service.moveItems([parent.id, child.id], { parentId: outside.id }),
    (error) => error.code === 'NESTED_SELECTION',
  );
  await assertRejects(
    service.moveItems([child.id, parent.id], { parentId: outside.id }),
    (error) => error.code === 'NESTED_SELECTION',
  );
  await assertRejects(
    service.moveItems([parent.id, deepBookmark.id], { parentId: outside.id }),
    (error) => error.code === 'NESTED_SELECTION',
  );

  assertDeepEqual(
    fake.snapshot(),
    beforeInvalid,
    'cycle and nested selection rejections must not mutate the tree',
  );
  assertEqual(fake.calls.move.length, 0, 'rejected moves must not call native move');

  const moved = await service.moveItems([child.id], {
    parentId: 'synthetic-unfiled-7f3',
  });
  assertDeepEqual(
    moved.map((node) => node.id),
    [child.id],
    'moving a child up to an ancestor is allowed',
  );
  const tree = await service.getTree();
  assert(!childIds(tree, parent.id).includes(child.id), 'child must leave its parent');
  assert(childIds(tree, 'synthetic-unfiled-7f3').includes(child.id), 'child must reach unfiled');
  assert(findTreeNode(tree, grandchild.id), 'grandchild preserved');
  assert(findTreeNode(tree, deepBookmark.id), 'deep bookmark preserved');
});

test('removeItem refuses non-empty folders without recursive and deletes bookmarks and recursive trees', async () => {
  const fake = createFakeBookmarksApi();
  const service = createBookmarkService(fake.api);
  const notifications = [];
  const unsubscribe = service.subscribe((event) => notifications.push(event));

  const folder = await service.createFolder({
    parentId: 'synthetic-unfiled-7f3',
    title: 'Synthetic Delete Folder',
  });
  const child = await service.createBookmark({
    parentId: folder.id,
    title: 'Synthetic Child',
    url: 'https://child.example/',
  });

  const beforeRefusal = fake.snapshot();
  await assertRejects(
    service.removeItem(folder.id),
    (error) => error.code === 'NON_EMPTY_FOLDER',
  );
  await assertRejects(
    service.removeItem(folder.id, { recursive: false }),
    (error) => error.code === 'NON_EMPTY_FOLDER',
  );
  await assertRejects(
    service.removeItem(folder.id, { recursive: 'yes' }),
    (error) => error.code === 'INVALID_ARGUMENT',
  );
  assertDeepEqual(fake.snapshot(), beforeRefusal, 'deletion refusal must preserve the subtree');
  assertEqual(fake.calls.remove.length, 0, 'refused delete must not call native remove');
  assertEqual(fake.calls.removeTree.length, 0, 'refused delete must not call native removeTree');

  const removedChild = await service.removeItem(child.id);
  assertEqual(removedChild.id, child.id, 'removed bookmark snapshot returned');
  assertEqual(findTreeNode(await service.getTree(), child.id), null, 'bookmark removed');

  const emptyFolder = await service.createFolder({
    parentId: 'synthetic-unfiled-7f3',
    title: 'Synthetic Empty Folder',
  });
  const removedEmpty = await service.removeItem(emptyFolder.id);
  assertEqual(removedEmpty.id, emptyFolder.id, 'removed empty folder snapshot returned');
  assertEqual(findTreeNode(await service.getTree(), emptyFolder.id), null, 'empty folder removed');

  const secondChild = await service.createBookmark({
    parentId: folder.id,
    title: 'Synthetic Child Two',
    url: 'https://child-two.example/',
  });
  const removedTree = await service.removeItem(folder.id, { recursive: true });
  assertEqual(removedTree.id, folder.id, 'removed folder snapshot returned');
  assert(
    Array.isArray(removedTree.children) && removedTree.children.length === 1,
    'recursive snapshot should include child',
  );
  const afterTree = await service.getTree();
  assertEqual(findTreeNode(afterTree, folder.id), null, 'folder removed');
  assertEqual(findTreeNode(afterTree, secondChild.id), null, 'descendant removed');
  assert(fake.calls.removeTree.includes(folder.id), 'recursive folder delete should use removeTree');

  await assertRejects(
    service.removeItem('missing-id'),
    (error) => error.code === 'NOT_FOUND',
  );
  assert(
    notifications.some((event) => event.type === 'onRemoved' && event.payload === child.id),
    'onRemoved notification for bookmark',
  );
  assert(
    notifications.some((event) => event.type === 'onRemoved' && event.payload === folder.id),
    'onRemoved notification for folder',
  );
  unsubscribe();
});

test('moveItems reports partial failure with completed IDs and a refreshed tree', async () => {
  const fake = createFakeBookmarksApi();
  const service = createBookmarkService(fake.api);
  const notifications = [];
  const unsubscribe = service.subscribe((event) => notifications.push(event));

  const destination = await service.createFolder({
    parentId: 'synthetic-unfiled-7f3',
    title: 'Synthetic Partial Destination',
  });
  const source = await service.createFolder({
    parentId: 'synthetic-unfiled-7f3',
    title: 'Synthetic Partial Source',
  });
  const one = await service.createBookmark({
    parentId: source.id,
    title: 'Partial One',
    url: 'https://partial-one.example/',
  });
  const two = await service.createBookmark({
    parentId: source.id,
    title: 'Partial Two',
    url: 'https://partial-two.example/',
  });
  const three = await service.createBookmark({
    parentId: source.id,
    title: 'Partial Three',
    url: 'https://partial-three.example/',
  });

  const notificationsBefore = notifications.length;
  const getTreeBefore = fake.calls.getTree;
  fake.failures.move = (id) =>
    id === two.id ? new Error('Synthetic move failure for second item') : null;

  const error = await assertRejects(
    service.moveItems([one.id, two.id, three.id], { parentId: destination.id }),
    (caught) => caught.code === 'PARTIAL_MOVE_FAILURE' && typeof caught.refresh === 'function',
    'partial move should throw an explicit partial failure',
  );

  assertDeepEqual(error.completedIds, [one.id], 'completed IDs must list the first moved item');
  assertDeepEqual(error.completed, [one.id], 'completed alias');
  assertEqual(error.failedId, two.id, 'failed id');
  assertDeepEqual(error.remainingIds, [three.id], 'remaining ids were not attempted');
  assertEqual(error.partial, true, 'partial flag');
  assertEqual(error.refreshed, true, 'refreshed flag');
  assert(Array.isArray(error.refreshedTree), 'refreshed tree must be attached');
  assertEqual(error.tree, error.refreshedTree, 'tree alias');
  assertEqual(error.refreshError, null, 'no refresh error');
  assertEqual(
    error.cause && error.cause.message,
    'Synthetic move failure for second item',
    'original failure preserved as cause',
  );
  assert(
    error.message.includes('Synthetic move failure for second item'),
    'message must include the native reason',
  );
  assertEqual(fake.calls.getTree, getTreeBefore + 2, 'load tree plus one refresh call expected');
  assertEqual(fake.calls.move.length, 2, 'one successful move and one failed move attempted');

  const movedEvents = notifications
    .slice(notificationsBefore)
    .filter((event) => event.type === 'onMoved');
  assertDeepEqual(
    movedEvents.map((event) => event.payload),
    [one.id],
    'only the successful move should be notified',
  );
  assertDeepEqual(
    childIds(error.refreshedTree, destination.id),
    [one.id],
    'refreshed tree must show the completed move only',
  );
  assertDeepEqual(
    childIds(error.refreshedTree, source.id),
    [two.id, three.id],
    'remaining items must still be in the source folder',
  );

  const freshTree = await error.refresh();
  assertDeepEqual(
    childIds(freshTree, destination.id),
    [one.id],
    'error.refresh() should return the current tree',
  );
  unsubscribe();
});

test('moveItems reports failure on the first item with no completed IDs and a refreshed tree', async () => {
  const fake = createFakeBookmarksApi();
  const service = createBookmarkService(fake.api);

  const destination = await service.createFolder({
    parentId: 'synthetic-unfiled-7f3',
    title: 'Synthetic First Failure Destination',
  });
  const item = await service.createBookmark({
    parentId: 'synthetic-unfiled-7f3',
    title: 'Synthetic First Failure Item',
    url: 'https://first-failure.example/',
  });

  fake.failures.move = () => new Error('Synthetic first move failure');
  const getTreeBefore = fake.calls.getTree;
  const error = await assertRejects(
    service.moveItems([item.id], { parentId: destination.id }),
    (caught) => caught.code === 'MOVE_FAILED' && caught.partial === false,
  );

  assertDeepEqual(error.completedIds, [], 'no completed IDs expected');
  assertEqual(error.failedId, item.id, 'failed id');
  assert(Array.isArray(error.refreshedTree), 'refreshed tree attached');
  assertEqual(fake.calls.getTree, getTreeBefore + 2, 'load tree plus one refresh call expected');
  assertDeepEqual(childIds(error.refreshedTree, destination.id), [], 'destination unchanged');
});

test('subscribe receives native bookmark change events and unsubscribe detaches listeners', async () => {
  const fake = createFakeBookmarksApi();
  const extraEvent = fake.addEvent('onSyntheticExtra');
  const service = createBookmarkService(fake.api);
  const receivedA = [];
  const receivedB = [];
  const unsubscribeA = service.subscribe((event) => receivedA.push(event));
  const unsubscribeB = service.subscribe((event) => receivedB.push(event));

  assertEqual(typeof unsubscribeA, 'function', 'subscribe must return an unsubscribe function');
  assertEqual(fake.events.onCreated.listenerCount(), 2, 'two subscribers should attach');
  assertEqual(extraEvent.listenerCount(), 2, 'custom on* events should also be wired');

  const folder = await service.createFolder({
    parentId: 'synthetic-unfiled-7f3',
    title: 'Synthetic Notify Folder',
  });
  const bookmark = await service.createBookmark({
    parentId: folder.id,
    title: 'Synthetic Notify Bookmark',
    url: 'https://notify.example/',
  });
  await service.updateBookmark(bookmark.id, { title: 'Synthetic Notify Renamed' });
  await service.moveItems([bookmark.id], { parentId: 'synthetic-toolbar-7f3', index: 0 });
  await service.removeItem(bookmark.id);
  fake.emit('onChildrenReordered', folder.id, { children: [] });
  fake.emit('onImportBegan');
  fake.emit('onSyntheticExtra', { id: 'synthetic-extra-id', value: 7 });

  const receivedTypes = receivedA.map((event) => event.type);
  for (const expectedType of [
    'onCreated',
    'onChanged',
    'onMoved',
    'onRemoved',
    'onChildrenReordered',
    'onImportBegan',
    'onSyntheticExtra',
  ]) {
    assert(receivedTypes.includes(expectedType), `missing notification ${expectedType}`);
  }
  assertEqual(receivedB.length, receivedA.length, 'both subscribers should receive the same events');

  const reorderEvent = receivedA.find((event) => event.type === 'onChildrenReordered');
  assertEqual(reorderEvent.payload, folder.id, 'reorder payload id');
  assertDeepEqual(reorderEvent.args[1], { children: [] }, 'reorder event args preserved');
  const extraNotification = receivedA.find((event) => event.type === 'onSyntheticExtra');
  assertEqual(extraNotification.id, 'synthetic-extra-id', 'id convenience from object payload');
  assertEqual(extraNotification.kind, 'syntheticExtra', 'normalized kind');

  const receivedACount = receivedA.length;
  const receivedBCount = receivedB.length;
  unsubscribeA();
  unsubscribeA();
  assertEqual(fake.events.onCreated.listenerCount(), 1, 'unsubscribe should detach only its listener');

  fake.emit('onCreated', 'synthetic-late', { id: 'synthetic-late' });
  assertEqual(receivedA.length, receivedACount, 'unsubscribed callback must not receive events');
  assertEqual(receivedB.length, receivedBCount + 1, 'remaining subscriber still receives events');
  assertEqual(fake.events.onCreated.listenerCount(), 1, 'one listener should remain');

  unsubscribeB();
  for (const event of Object.values(fake.events)) {
    assertEqual(event.listenerCount(), 0, 'all listeners should be detached');
  }
});

test('subscribe isolates throwing callbacks and handles APIs without events', async () => {
  const fake = createFakeBookmarksApi();
  const service = createBookmarkService(fake.api);
  const received = [];
  service.subscribe(() => {
    throw new Error('Synthetic subscriber error');
  });
  const unsubscribe = service.subscribe((event) => received.push(event));

  fake.emit('onCreated', 'synthetic-id', { id: 'synthetic-id', title: 'Synthetic' });
  assertEqual(received.length, 1, 'throwing subscriber must not block other subscribers');
  unsubscribe();

  const eventlessApi = { getTree: fake.api.getTree };
  const eventlessService = createBookmarkService(eventlessApi);
  const eventlessUnsubscribe = eventlessService.subscribe(() => {});
  assertEqual(
    typeof eventlessUnsubscribe,
    'function',
    'subscribe must work without events and return unsubscribe',
  );
  eventlessUnsubscribe();

  await assertRejects(
    Promise.resolve().then(() => eventlessService.subscribe('not-a-function')),
    (error) => error.code === 'INVALID_ARGUMENT',
  );
  await assertRejects(
    Promise.resolve().then(() => createBookmarkService({})),
    (error) => error.code === 'UNSUPPORTED_API',
  );
});

test('native API failures are wrapped with clear errors', async () => {
  const fake = createFakeBookmarksApi();
  const service = createBookmarkService(fake.api);

  const originalError = new Error('Synthetic create exploded');
  fake.failures.create = originalError;
  const createError = await assertRejects(
    service.createBookmark({
      parentId: 'synthetic-unfiled-7f3',
      title: 'Synthetic Failure',
      url: 'https://failure.example/',
    }),
    (error) => error.code === 'NATIVE_API_ERROR',
  );
  assert(createError.message.includes('create bookmark'), 'create error must name the operation');
  assert(
    createError.message.includes('Synthetic create exploded'),
    'create error must include the native reason',
  );
  assertEqual(createError.cause, originalError, 'original native error preserved');
  fake.failures.create = null;

  fake.failures.move = new Error('Synthetic move exploded');
  const moveError = await assertRejects(
    service.moveItems(['seed-bookmark-menu'], { parentId: 'synthetic-unfiled-7f3' }),
    (error) => error.code === 'MOVE_FAILED',
  );
  assert(
    moveError.message.includes('Synthetic move exploded'),
    'move error must include the native reason',
  );
  assert(Array.isArray(moveError.refreshedTree), 'move failure must include a refreshed tree');
  fake.failures.move = null;

  const getTreeError = new Error('Synthetic getTree exploded');
  fake.failures.getTree = getTreeError;
  const loadError = await assertRejects(
    service.getTree(),
    (error) => error.code === 'NATIVE_API_ERROR',
  );
  assert(
    loadError.message.includes('Synthetic getTree exploded'),
    'load error must include the native reason',
  );
  assertEqual(loadError.cause, getTreeError, 'original getTree error preserved');
  fake.failures.getTree = null;

  const tree = await service.getTree();
  assert(findTreeNode(tree, 'seed-bookmark-menu'), 'tree should recover after a transient failure');
});

test('protection is derived from the loaded tree rather than hardcoded IDs', async () => {
  const customTree = [
    {
      id: 'r-001',
      title: 'Synthetic Root',
      type: 'folder',
      children: [
        {
          id: 'f-alpha',
          parentId: 'r-001',
          title: 'Synthetic Alpha',
          type: 'folder',
          children: [],
        },
        {
          id: 'f-beta',
          parentId: 'r-001',
          title: 'Synthetic Beta',
          type: 'folder',
          children: [],
        },
      ],
    },
  ];
  const fake = createFakeBookmarksApi({ tree: customTree });
  const service = createBookmarkService(fake.api);

  await assertRejects(
    service.renameFolder('f-alpha', 'Hijacked'),
    (error) => error.code === 'PROTECTED_ITEM',
  );
  await assertRejects(
    service.removeItem('f-beta'),
    (error) => error.code === 'PROTECTED_ITEM',
  );
  await assertRejects(
    service.moveItems(['f-alpha'], { parentId: 'f-beta' }),
    (error) => error.code === 'PROTECTED_ITEM',
  );

  const created = await service.createBookmark({
    parentId: 'f-alpha',
    title: 'Synthetic Custom Child',
    url: 'https://custom.example/',
  });
  assertEqual(created.parentId, 'f-alpha', 'discovered built-in root child must be writable');

  const moved = await service.moveItems([created.id], { parentId: 'f-beta' });
  assertEqual(moved[0].parentId, 'f-beta', 'move into another discovered writable root child');

  const tree = await service.getTree();
  assertEqual(findTreeNode(tree, 'f-alpha').title, 'Synthetic Alpha', 'custom root child preserved');
  assertEqual(findTreeNode(tree, 'f-beta').title, 'Synthetic Beta', 'custom root child preserved');
});

test('createBookmark and createFolder avoid per-node getTree calls when api.get is available', async () => {
  const fake = createFakeBookmarksApi({ withGet: true });
  const service = createBookmarkService(fake.api);
  const perKind = 1200;

  for (let index = 0; index < perKind; index += 1) {
    await service.createBookmark({
      parentId: 'synthetic-unfiled-7f3',
      title: `Synthetic Bulk Bookmark ${index}`,
      url: `https://bulk-${index}.example/`,
    });
    await service.createFolder({
      parentId: 'synthetic-unfiled-7f3',
      title: `Synthetic Bulk Folder ${index}`,
    });
  }

  assertEqual(fake.calls.getTree, 0, 'getTree must not be called during per-node creation');
  assertEqual(fake.calls.get.length, perKind * 2, 'api.get must validate each destination');
  assertEqual(fake.calls.get[0], 'synthetic-unfiled-7f3', 'api.get must receive the destination id');
  assertEqual(fake.calls.create.length, perKind * 2, 'native create must be called for every node');
  const createdIds = childIds(fake.snapshot(), 'synthetic-unfiled-7f3');
  assertEqual(createdIds.length, perKind * 2, 'all created nodes must be present');
});

test('createBookmark and createFolder reject empty, root, separator, managed, and not-found api.get destinations without calling create', async () => {
  const cases = [
    {
      name: 'empty result',
      parentId: 'synthetic-unfiled-7f3',
      code: 'NOT_FOUND',
      get: async () => [],
    },
    {
      name: 'root folder',
      parentId: 'synthetic-root-7f3',
      code: 'ROOT_NOT_WRITABLE',
      get: async () => [{ id: 'synthetic-root-7f3', type: 'folder', children: [] }],
    },
    {
      name: 'separator',
      parentId: 'synthetic-separator-7f3',
      code: 'NOT_A_FOLDER',
      get: async () => [
        {
          id: 'synthetic-separator-7f3',
          parentId: 'synthetic-root-7f3',
          type: 'separator',
        },
      ],
    },
    {
      name: 'managed folder',
      parentId: 'synthetic-managed-7f3',
      code: 'PROTECTED_ITEM',
      get: async () => [
        {
          id: 'synthetic-managed-7f3',
          parentId: 'synthetic-root-7f3',
          type: 'folder',
          unmodifiable: 'managed',
          children: [],
        },
      ],
    },
    {
      name: 'not-found rejection',
      parentId: 'synthetic-missing-7f3',
      code: 'NATIVE_API_ERROR',
      get: async () => {
        throw new Error('Synthetic bookmark not found');
      },
    },
    {
      name: 'invalid null result',
      parentId: 'synthetic-null-7f3',
      code: 'TREE_INVALID',
      get: async () => null,
    },
    {
      name: 'wrong returned id',
      parentId: 'synthetic-wrong-7f3',
      code: 'TREE_INVALID',
      get: async () => [
        {
          id: 'synthetic-other-7f3',
          parentId: 'synthetic-root-7f3',
          type: 'folder',
        },
      ],
    },
    {
      name: 'duplicate results',
      parentId: 'synthetic-duplicate-7f3',
      code: 'TREE_INVALID',
      get: async () => [
        { id: 'synthetic-duplicate-7f3', parentId: 'synthetic-root-7f3', type: 'folder' },
        { id: 'synthetic-duplicate-7f3', parentId: 'synthetic-root-7f3', type: 'folder' },
      ],
    },
    {
      name: 'bookmark destination',
      parentId: 'seed-bookmark-menu',
      code: 'NOT_A_FOLDER',
      get: async () => [
        {
          id: 'seed-bookmark-menu',
          parentId: 'synthetic-menu-7f3',
          type: 'bookmark',
          url: 'https://seed-menu.example/',
        },
      ],
    },
    {
      name: 'unmodifiable boolean folder',
      parentId: 'synthetic-locked-7f3',
      code: 'PROTECTED_ITEM',
      get: async () => [
        {
          id: 'synthetic-locked-7f3',
          parentId: 'synthetic-root-7f3',
          type: 'folder',
          unmodifiable: true,
        },
      ],
    },
  ];

  for (const entry of cases) {
    const fake = createFakeBookmarksApi();
    let getCalls = 0;
    fake.api.get = async (id) => {
      getCalls += 1;
      assertEqual(id, entry.parentId, 'api.get must receive the requested destination id');
      return entry.get();
    };
    const service = createBookmarkService(fake.api);

    await assertRejects(
      service.createBookmark({
        parentId: entry.parentId,
        title: 'Synthetic Rejected Bookmark',
        url: 'https://rejected.example/',
      }),
      (error) => error.code === entry.code,
      `createBookmark should reject ${entry.name}`,
    );
    await assertRejects(
      service.createFolder({
        parentId: entry.parentId,
        title: 'Synthetic Rejected Folder',
      }),
      (error) => error.code === entry.code,
      `createFolder should reject ${entry.name}`,
    );

    assertEqual(getCalls, 2, `api.get must be called for both create operations (${entry.name})`);
    assertEqual(fake.calls.create.length, 0, `native create must not be called for ${entry.name}`);
    assertEqual(fake.calls.getTree, 0, `getTree must not be called as fallback for ${entry.name}`);
  }
});

test('createBookmark and createFolder accept native folder shapes from api.get', async () => {
  const results = [
    [{ id: 'synthetic-unfiled-7f3', parentId: 'synthetic-root-7f3', type: 'folder' }],
    { id: 'synthetic-unfiled-7f3', parentId: 'synthetic-root-7f3' },
  ];

  for (const result of results) {
    const fake = createFakeBookmarksApi();
    fake.api.get = async (id) => {
      assertEqual(id, 'synthetic-unfiled-7f3', 'api.get must receive the destination id');
      return result;
    };
    const service = createBookmarkService(fake.api);

    const bookmark = await service.createBookmark({
      parentId: 'synthetic-unfiled-7f3',
      title: 'Synthetic Native Shape Bookmark',
      url: 'https://native-shape.example/',
    });
    const folder = await service.createFolder({
      parentId: 'synthetic-unfiled-7f3',
      title: 'Synthetic Native Shape Folder',
    });

    assertEqual(bookmark.parentId, 'synthetic-unfiled-7f3', 'bookmark parent');
    assertEqual(folder.parentId, 'synthetic-unfiled-7f3', 'folder parent');
    assertEqual(fake.calls.create.length, 2, 'both creations must reach native create');
    assertEqual(fake.calls.getTree, 0, 'getTree must not be called when api.get validates');
  }
});

test('creation without api.get preserves full-tree validation and refuses unmodifiable destinations', async () => {
  const tree = createDefaultTree();
  tree[0].children[2].unmodifiable = 'managed';
  const fake = createFakeBookmarksApi({ tree });
  const service = createBookmarkService(fake.api);

  assertEqual(typeof fake.api.get, 'undefined', 'synthetic API must not expose get');

  await assertRejects(
    service.createBookmark({
      parentId: 'synthetic-unfiled-7f3',
      title: 'Synthetic Blocked Bookmark',
      url: 'https://blocked.example/',
    }),
    (error) => error.code === 'PROTECTED_ITEM',
  );
  await assertRejects(
    service.createFolder({
      parentId: 'synthetic-unfiled-7f3',
      title: 'Synthetic Blocked Folder',
    }),
    (error) => error.code === 'PROTECTED_ITEM',
  );

  assertEqual(fake.calls.create.length, 0, 'unmodifiable destination must not reach native create');
  assertEqual(fake.calls.getTree, 2, 'fallback must load the full tree for each rejected create');

  const created = await service.createFolder({
    parentId: 'synthetic-toolbar-7f3',
    title: 'Synthetic Allowed Fallback Folder',
  });
  assertEqual(created.parentId, 'synthetic-toolbar-7f3', 'fallback create should still work');
  assertEqual(fake.calls.getTree, 3, 'fallback create must load the full tree');
  assertEqual(fake.calls.create.length, 1, 'allowed fallback create calls native create');
});

export async function runBookmarkTests() {
  const results = [];
  for (const entry of TESTS) {
    try {
      await entry.run();
      results.push({ name: entry.name, passed: true, ok: true, error: null });
    } catch (error) {
      results.push({
        name: entry.name,
        passed: false,
        ok: false,
        error: error && error.message ? error.message : String(error),
        code: error && typeof error.code === 'string' ? error.code : null,
      });
    }
  }
  return results;
}
