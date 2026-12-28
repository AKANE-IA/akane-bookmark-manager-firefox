import { captureMoveUndo, completeMoveUndo, undoMove } from '../src/undo.js';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertEqual(actual, expected, message) {
  const left = JSON.stringify(actual);
  const right = JSON.stringify(expected);
  if (left !== right) {
    throw new Error(`${message}: expected ${right}, got ${left}`);
  }
}

function baseTree() {
  return [
    {
      id: 'root________',
      type: 'folder',
      title: 'Root',
      children: [
        {
          id: 'toolbar________',
          parentId: 'root________',
          type: 'folder',
          title: 'Bookmarks Toolbar',
          children: [
            {
              id: 'a',
              parentId: 'toolbar________',
              type: 'bookmark',
              title: 'A',
              url: 'https://a.example',
              dateAdded: 1
            },
            {
              id: 'b',
              parentId: 'toolbar________',
              type: 'bookmark',
              title: 'B',
              url: 'https://b.example',
              dateAdded: 2
            },
            {
              id: 'c',
              parentId: 'toolbar________',
              type: 'bookmark',
              title: 'C',
              url: 'https://c.example',
              dateAdded: 3
            }
          ]
        },
        {
          id: 'menu________',
          parentId: 'root________',
          type: 'folder',
          title: 'Bookmarks Menu',
          children: [
            {
              id: 'folder1',
              parentId: 'menu________',
              type: 'folder',
              title: 'Folder 1',
              children: [
                {
                  id: 'f1a',
                  parentId: 'folder1',
                  type: 'bookmark',
                  title: 'F1A',
                  url: 'https://f1a.example',
                  dateAdded: 4
                },
                {
                  id: 'f1b',
                  parentId: 'folder1',
                  type: 'bookmark',
                  title: 'F1B',
                  url: 'https://f1b.example',
                  dateAdded: 5
                }
              ]
            },
            {
              id: 'folder2',
              parentId: 'menu________',
              type: 'folder',
              title: 'Folder 2',
              children: [
                {
                  id: 'f2a',
                  parentId: 'folder2',
                  type: 'bookmark',
                  title: 'F2A',
                  url: 'https://f2a.example',
                  dateAdded: 6
                }
              ]
            }
          ]
        },
        {
          id: 'unfiled________',
          parentId: 'root________',
          type: 'folder',
          title: 'Other Bookmarks',
          children: []
        }
      ]
    }
  ];
}

function findWithParent(node, id, list) {
  if (!node || typeof node !== 'object') return null;
  if (node.id === id) return { node, list, index: list.indexOf(node) };
  if (!Array.isArray(node.children)) return null;
  for (const child of node.children) {
    const found = findWithParent(child, id, node.children);
    if (found) return found;
  }
  return null;
}

function findInTree(tree, id) {
  const roots = Array.isArray(tree) ? tree : [tree];
  for (const root of roots) {
    const found = findWithParent(root, id, roots);
    if (found) return found;
  }
  return null;
}

function containsNode(node, id) {
  if (!node || typeof node !== 'object') return false;
  if (node.id === id) return true;
  if (!Array.isArray(node.children)) return false;
  for (const child of node.children) {
    if (containsNode(child, id)) return true;
  }
  return false;
}

function createFakeService(initialTree) {
  let tree = clone(initialTree);
  let callCount = 0;
  let treeCalls = 0;
  let failOnCall = null;
  let failOnId = null;
  const calls = [];

  async function getTree() {
    treeCalls += 1;
    return clone(tree);
  }

  async function moveItems(ids, target) {
    callCount += 1;
    const call = {
      ids: Array.isArray(ids) ? [...ids] : ids,
      target: target ? { ...target } : target,
      failed: false
    };
    calls.push(call);
    if (failOnCall === callCount || (Array.isArray(ids) && ids.length > 0 && failOnId === ids[0])) {
      call.failed = true;
      throw new Error(`Simulated move failure ${callCount}`);
    }
    if (!Array.isArray(ids) || ids.length === 0) throw new Error('ids must be a non-empty array');
    if (!target || typeof target.parentId !== 'string' || !Number.isInteger(target.index) || target.index < 0) {
      throw new Error('Invalid move target');
    }
    const destination = findInTree(tree, target.parentId);
    if (!destination || !Array.isArray(destination.node.children)) {
      throw new Error('Destination is not a folder');
    }
    if (destination.node.protected === true || destination.node.id === 'root________' || destination.node.id === 'tags________') {
      throw new Error('Destination is protected');
    }
    let offset = 0;
    for (const id of ids) {
      const itemLocation = findInTree(tree, id);
      if (!itemLocation) throw new Error(`Missing item ${id}`);
      if (containsNode(itemLocation.node, target.parentId)) throw new Error('Cyclic move');
      itemLocation.list.splice(itemLocation.index, 1);
      const refreshedDestination = findInTree(tree, target.parentId);
      if (!refreshedDestination || !Array.isArray(refreshedDestination.node.children)) {
        throw new Error('Destination disappeared');
      }
      const insertAt = target.index + offset;
      if (insertAt > refreshedDestination.node.children.length) throw new Error('Index out of range');
      refreshedDestination.node.children.splice(insertAt, 0, itemLocation.node);
      itemLocation.node.parentId = target.parentId;
      offset += 1;
    }
  }

  return {
    getTree,
    moveItems,
    calls,
    get callCount() {
      return callCount;
    },
    get treeCalls() {
      return treeCalls;
    },
    setFailOnCall(value) {
      failOnCall = value;
    },
    setFailOnId(value) {
      failOnId = value;
    },
    replaceTree(nextTree) {
      tree = clone(nextTree);
    },
    readTree() {
      return clone(tree);
    }
  };
}

function locateNode(tree, id) {
  const roots = Array.isArray(tree) ? tree : [tree];
  function walk(node) {
    if (!node || typeof node !== 'object') return null;
    if (node.id === id) return node;
    if (!Array.isArray(node.children)) return null;
    for (const child of node.children) {
      const found = walk(child);
      if (found) return found;
    }
    return null;
  }
  for (const root of roots) {
    const found = walk(root);
    if (found) return found;
  }
  return null;
}

function childIdsOf(tree, parentId) {
  const node = locateNode(tree, parentId);
  return node && Array.isArray(node.children) ? node.children.map((child) => child.id) : null;
}

function snapshotOf(snapshots, parentId) {
  const found = snapshots.find((entry) => entry.parentId === parentId);
  return found ? found.childIds : null;
}

async function runCase(name, fn) {
  try {
    await fn();
    return { name, ok: true, error: null };
  } catch (error) {
    return {
      name,
      ok: false,
      error: error && typeof error.message === 'string' ? error.message : String(error)
    };
  }
}

export async function runUndoTests() {
  const results = [];

  results.push(await runCase('restores a single bookmark move exactly', async () => {
    const service = createFakeService(baseTree());
    const original = service.readTree();
    const plan = captureMoveUndo(original, ['b']);
    assert(plan.ok, 'capture should succeed');
    const roundPlan = JSON.parse(JSON.stringify(plan));
    assertEqual(roundPlan, plan, 'plan should round-trip through JSON');
    await service.moveItems(['b'], { parentId: 'folder1', index: 1 });
    const journal = completeMoveUndo(roundPlan, await service.getTree());
    assert(journal.ok, 'complete should succeed');
    assertEqual(snapshotOf(journal.originalParents, 'toolbar________'), ['a', 'b', 'c'], 'original toolbar snapshot');
    assertEqual(snapshotOf(journal.originalParents, 'folder1'), ['f1a', 'f1b'], 'original folder snapshot');
    assertEqual(snapshotOf(journal.expectedParents, 'toolbar________'), ['a', 'c'], 'expected toolbar snapshot');
    assertEqual(snapshotOf(journal.expectedParents, 'folder1'), ['f1a', 'b', 'f1b'], 'expected folder snapshot');
    const roundJournal = JSON.parse(JSON.stringify(journal));
    assertEqual(roundJournal, journal, 'journal should round-trip through JSON');
    const beforeCalls = service.calls.length;
    const result = await undoMove(service, roundJournal);
    assert(result.ok && result.status === 'undone', 'undo should succeed');
    assert(result.verified === true, 'undo should verify the refreshed tree');
    assertEqual(service.calls.length - beforeCalls, 1, 'undo should issue one move');
    const lastCall = service.calls[service.calls.length - 1];
    assert(Array.isArray(lastCall.ids) && lastCall.ids.length === 1 && lastCall.ids[0] === 'b', 'undo should move a single id per call');
    assertEqual(lastCall.target, { parentId: 'toolbar________', index: 1 }, 'undo restore target');
    assertEqual(service.readTree(), original, 'tree should match the original exactly');
  }));

  results.push(await runCase('restores same-parent multi-item reordering', async () => {
    const service = createFakeService(baseTree());
    const original = service.readTree();
    const plan = captureMoveUndo(original, ['a', 'c']);
    assert(plan.ok, 'capture should succeed');
    await service.moveItems(['a'], { parentId: 'toolbar________', index: 2 });
    await service.moveItems(['c'], { parentId: 'toolbar________', index: 0 });
    const afterMove = await service.getTree();
    assertEqual(childIdsOf(afterMove, 'toolbar________'), ['c', 'b', 'a'], 'post-move order');
    const journal = completeMoveUndo(plan, afterMove);
    assert(journal.ok, 'complete should succeed');
    assertEqual(snapshotOf(journal.originalParents, 'toolbar________'), ['a', 'b', 'c'], 'original order');
    assertEqual(snapshotOf(journal.expectedParents, 'toolbar________'), ['c', 'b', 'a'], 'expected order');
    const beforeCalls = service.calls.length;
    const result = await undoMove(service, journal);
    assert(result.ok, 'undo should succeed');
    assertEqual(service.calls.length - beforeCalls, 2, 'undo should issue two moves');
    assertEqual(service.readTree(), original, 'same-parent order should be restored');
  }));

  results.push(await runCase('restores mixed source parents into one destination', async () => {
    const service = createFakeService(baseTree());
    const original = service.readTree();
    const plan = captureMoveUndo(original, ['a', 'c', 'f1a']);
    assert(plan.ok, 'capture should succeed');
    await service.moveItems(['a'], { parentId: 'unfiled________', index: 0 });
    await service.moveItems(['c'], { parentId: 'unfiled________', index: 1 });
    await service.moveItems(['f1a'], { parentId: 'unfiled________', index: 2 });
    const afterMove = await service.getTree();
    const journal = completeMoveUndo(plan, afterMove);
    assert(journal.ok, 'complete should succeed');
    assertEqual(snapshotOf(journal.originalParents, 'toolbar________'), ['a', 'b', 'c'], 'toolbar original');
    assertEqual(snapshotOf(journal.originalParents, 'folder1'), ['f1a', 'f1b'], 'folder1 original');
    assertEqual(snapshotOf(journal.originalParents, 'unfiled________'), [], 'destination original');
    assertEqual(snapshotOf(journal.expectedParents, 'toolbar________'), ['b'], 'toolbar expected');
    assertEqual(snapshotOf(journal.expectedParents, 'folder1'), ['f1b'], 'folder1 expected');
    assertEqual(snapshotOf(journal.expectedParents, 'unfiled________'), ['a', 'c', 'f1a'], 'destination expected');
    const beforeCalls = service.calls.length;
    const result = await undoMove(service, journal);
    assert(result.ok, 'undo should succeed');
    const undoMoves = service.calls.slice(beforeCalls);
    assertEqual(undoMoves.length, 3, 'undo should issue three sequential moves');
    for (const call of undoMoves) {
      assert(Array.isArray(call.ids) && call.ids.length === 1, 'each move should carry one id');
    }
    assertEqual(service.readTree(), original, 'all original parents should be restored');
  }));

  results.push(await runCase('restores a cross-parent swap', async () => {
    const service = createFakeService(baseTree());
    const original = service.readTree();
    const plan = captureMoveUndo(original, ['b', 'f1a']);
    assert(plan.ok, 'capture should succeed');
    await service.moveItems(['b'], { parentId: 'folder1', index: 0 });
    await service.moveItems(['f1a'], { parentId: 'toolbar________', index: 1 });
    const afterMove = await service.getTree();
    assertEqual(childIdsOf(afterMove, 'toolbar________'), ['a', 'f1a', 'c'], 'toolbar swapped');
    assertEqual(childIdsOf(afterMove, 'folder1'), ['b', 'f1b'], 'folder swapped');
    const journal = completeMoveUndo(plan, afterMove);
    assert(journal.ok, 'complete should succeed');
    const result = await undoMove(service, journal);
    assert(result.ok, 'undo should succeed');
    assertEqual(service.readTree(), original, 'cross-parent swap should be restored');
  }));

  results.push(await runCase('restores a selected folder with native children intact', async () => {
    const service = createFakeService(baseTree());
    const original = service.readTree();
    const plan = captureMoveUndo(original, ['folder1', 'b']);
    assert(plan.ok, 'capture should succeed');
    await service.moveItems(['folder1'], { parentId: 'unfiled________', index: 0 });
    await service.moveItems(['b'], { parentId: 'unfiled________', index: 1 });
    const afterMove = await service.getTree();
    assertEqual(childIdsOf(afterMove, 'folder1'), ['f1a', 'f1b'], 'folder children before undo');
    const journal = completeMoveUndo(plan, afterMove);
    assert(journal.ok, 'complete should succeed');
    const result = await undoMove(service, journal);
    assert(result.ok, 'undo should succeed');
    assertEqual(service.readTree(), original, 'folder and bookmark should return with native data');
    const restoredFolder = locateNode(service.readTree(), 'folder1');
    assertEqual(restoredFolder.title, 'Folder 1', 'folder title preserved');
    assertEqual(restoredFolder.children[0].url, 'https://f1a.example', 'child url preserved');
    assertEqual(restoredFolder.children[1].dateAdded, 5, 'child native field preserved');
  }));

  results.push(await runCase('refuses stale tree without mutating', async () => {
    const service = createFakeService(baseTree());
    const original = service.readTree();
    const plan = captureMoveUndo(original, ['b']);
    await service.moveItems(['b'], { parentId: 'folder1', index: 1 });
    const journal = completeMoveUndo(plan, await service.getTree());
    assert(journal.ok, 'complete should succeed');
    const modified = service.readTree();
    const folder = locateNode(modified, 'folder1');
    folder.children.push({
      id: 'external',
      parentId: 'folder1',
      type: 'bookmark',
      title: 'External',
      url: 'https://external.example'
    });
    service.replaceTree(modified);
    const beforeCalls = service.calls.length;
    const result = await undoMove(service, journal);
    assert(!result.ok, 'undo should refuse stale tree');
    assert(result.status === 'refused' && result.code === 'stale-tree', 'stale refusal code');
    assert(result.mutated === false, 'stale refusal should not mutate');
    assertEqual(service.calls.length, beforeCalls, 'stale refusal should not call moveItems');
    assertEqual(result.completedIds, [], 'stale refusal completed ids');
    assertEqual(result.tree, modified, 'stale refusal returns current tree');
  }));

  results.push(await runCase('refuses missing selected item without mutating', async () => {
    const service = createFakeService(baseTree());
    const original = service.readTree();
    const plan = captureMoveUndo(original, ['b']);
    await service.moveItems(['b'], { parentId: 'folder1', index: 1 });
    const journal = completeMoveUndo(plan, await service.getTree());
    assert(journal.ok, 'complete should succeed');
    const modified = service.readTree();
    const folder = locateNode(modified, 'folder1');
    folder.children = folder.children.filter((child) => child.id !== 'b');
    service.replaceTree(modified);
    const beforeCalls = service.calls.length;
    const result = await undoMove(service, journal);
    assert(!result.ok && result.status === 'refused', 'missing item should be refused');
    assert(result.code === 'missing-item', 'missing item refusal code');
    assertEqual(service.calls.length, beforeCalls, 'missing refusal should not call moveItems');
  }));

  results.push(await runCase('refuses missing destination parent without mutating', async () => {
    const service = createFakeService(baseTree());
    const original = service.readTree();
    const plan = captureMoveUndo(original, ['b']);
    await service.moveItems(['b'], { parentId: 'folder1', index: 1 });
    const journal = completeMoveUndo(plan, await service.getTree());
    assert(journal.ok, 'complete should succeed');
    const modified = service.readTree();
    const root = locateNode(modified, 'root________');
    root.children = root.children.filter((child) => child.id !== 'toolbar________');
    service.replaceTree(modified);
    const beforeCalls = service.calls.length;
    const result = await undoMove(service, journal);
    assert(!result.ok && result.status === 'refused', 'missing destination should be refused');
    assert(result.code === 'missing-parent', 'missing destination refusal code');
    assertEqual(service.calls.length, beforeCalls, 'missing destination should not call moveItems');
  }));

  results.push(await runCase('refuses ambiguous tree without mutating', async () => {
    const service = createFakeService(baseTree());
    const original = service.readTree();
    const plan = captureMoveUndo(original, ['b']);
    await service.moveItems(['b'], { parentId: 'folder1', index: 1 });
    const journal = completeMoveUndo(plan, await service.getTree());
    assert(journal.ok, 'complete should succeed');
    const modified = service.readTree();
    const folder = locateNode(modified, 'folder1');
    folder.children.push({
      id: 'f1a',
      parentId: 'folder1',
      type: 'bookmark',
      title: 'Duplicate',
      url: 'https://duplicate.example'
    });
    service.replaceTree(modified);
    const beforeCalls = service.calls.length;
    const result = await undoMove(service, journal);
    assert(!result.ok && result.status === 'refused', 'ambiguous tree should be refused');
    assert(result.code === 'ambiguous-tree', 'ambiguous tree refusal code');
    assertEqual(service.calls.length, beforeCalls, 'ambiguous tree should not call moveItems');
  }));

  results.push(await runCase('complete refuses stale non-selected sibling order', async () => {
    const service = createFakeService(baseTree());
    const original = service.readTree();
    const plan = captureMoveUndo(original, ['b']);
    assert(plan.ok, 'capture should succeed');
    await service.moveItems(['b'], { parentId: 'folder1', index: 1 });
    const treeAfter = service.readTree();
    const toolbar = locateNode(treeAfter, 'toolbar________');
    toolbar.children = [toolbar.children[1], toolbar.children[0]];
    const journal = completeMoveUndo(plan, treeAfter);
    assert(!journal.ok, 'complete should refuse reordered siblings');
    assert(journal.code === 'stale-order', 'stale order code');
  }));

  results.push(await runCase('refuses protected selection and protected destinations', async () => {
    let plan = captureMoveUndo(baseTree(), ['menu________']);
    assert(!plan.ok && plan.code === 'protected-item', 'protected item refused');
    const flagged = baseTree();
    locateNode(flagged, 'folder1').protected = true;
    plan = captureMoveUndo(flagged, ['f1a']);
    assert(!plan.ok && plan.code === 'protected-destination', 'protected source parent refused');
    const service = createFakeService(baseTree());
    const original = service.readTree();
    plan = captureMoveUndo(original, ['b']);
    await service.moveItems(['b'], { parentId: 'folder1', index: 1 });
    const journal = completeMoveUndo(plan, await service.getTree());
    assert(journal.ok, 'complete should succeed');
    const modified = service.readTree();
    locateNode(modified, 'toolbar________').protected = true;
    service.replaceTree(modified);
    const beforeCalls = service.calls.length;
    const result = await undoMove(service, journal);
    assert(!result.ok && result.status === 'refused', 'protected destination refused');
    assert(result.code === 'protected-destination', 'protected destination code');
    assertEqual(service.calls.length, beforeCalls, 'protected refusal should not call moveItems');
  }));

  results.push(await runCase('refuses nested selection and invalid inputs', async () => {
    const tree = baseTree();
    let result = captureMoveUndo(tree, ['folder1', 'f1a']);
    assert(!result.ok && result.code === 'nested-selection', 'nested selection refused');
    result = captureMoveUndo(tree, ['a', 'a']);
    assert(!result.ok && result.code === 'duplicate-selection', 'duplicate selection refused');
    result = captureMoveUndo(tree, ['missing']);
    assert(!result.ok && result.code === 'missing-item', 'missing selection refused');
    result = captureMoveUndo(tree, []);
    assert(!result.ok && result.code === 'invalid-selection', 'empty selection refused');
    const invalidPlan = completeMoveUndo({ ok: false, code: 'failed' }, tree);
    assert(!invalidPlan.ok && invalidPlan.code === 'invalid-plan', 'invalid plan refused');
    const service = createFakeService(tree);
    const invalidJournal = await undoMove(service, { ok: false });
    assert(!invalidJournal.ok && invalidJournal.status === 'refused', 'invalid journal refused');
    assert(invalidJournal.code === 'invalid-journal', 'invalid journal code');
    const invalidService = await undoMove({}, { ok: true });
    assert(!invalidService.ok && invalidService.code === 'invalid-service', 'invalid service refused');
  }));

  results.push(await runCase('refuses cyclic destinations at complete and undo', async () => {
    const cyclicBefore = [
      {
        id: 'root________',
        type: 'folder',
        children: [
          {
            id: 'toolbar________',
            parentId: 'root________',
            type: 'folder',
            children: [
              {
                id: 'S',
                parentId: 'toolbar________',
                type: 'folder',
                children: [
                  {
                    id: 'F',
                    parentId: 'S',
                    type: 'folder',
                    children: [
                      {
                        id: 'fc',
                        parentId: 'F',
                        type: 'bookmark',
                        url: 'https://fc.example'
                      }
                    ]
                  }
                ]
              }
            ]
          }
        ]
      }
    ];
    const cyclicPlan = captureMoveUndo(cyclicBefore, ['F']);
    assert(cyclicPlan.ok, 'capture should succeed');
    const cyclicAfter = [
      {
        id: 'root________',
        type: 'folder',
        children: [
          {
            id: 'toolbar________',
            parentId: 'root________',
            type: 'folder',
            children: [
              {
                id: 'F',
                parentId: 'toolbar________',
                type: 'folder',
                children: [
                  {
                    id: 'S',
                    parentId: 'F',
                    type: 'folder',
                    children: []
                  }
                ]
              }
            ]
          }
        ]
      }
    ];
    const cyclicJournal = completeMoveUndo(cyclicPlan, cyclicAfter);
    assert(!cyclicJournal.ok && cyclicJournal.code === 'cyclic-destination', 'complete refuses cyclic destination');

    const service = createFakeService(baseTree());
    const original = service.readTree();
    const plan = captureMoveUndo(original, ['folder1']);
    assert(plan.ok, 'capture should succeed');
    await service.moveItems(['folder1'], { parentId: 'unfiled________', index: 0 });
    const journal = completeMoveUndo(plan, await service.getTree());
    assert(journal.ok, 'complete should succeed');
    const modified = service.readTree();
    const root = locateNode(modified, 'root________');
    const menu = locateNode(modified, 'menu________');
    const folder = locateNode(modified, 'folder1');
    const menuIndex = root.children.indexOf(menu);
    root.children.splice(menuIndex, 1);
    menu.parentId = 'folder1';
    folder.children.push(menu);
    service.replaceTree(modified);
    const beforeCalls = service.calls.length;
    const result = await undoMove(service, journal);
    assert(!result.ok && result.status === 'refused', 'undo refuses cyclic destination');
    assert(result.code === 'cyclic-destination', 'cyclic destination code');
    assertEqual(service.calls.length, beforeCalls, 'cyclic refusal should not call moveItems');
  }));

  results.push(await runCase('reports partial failure with completed ids and refreshed tree', async () => {
    const service = createFakeService(baseTree());
    const original = service.readTree();
    const plan = captureMoveUndo(original, ['a', 'f1a']);
    assert(plan.ok, 'capture should succeed');
    await service.moveItems(['a'], { parentId: 'unfiled________', index: 0 });
    await service.moveItems(['f1a'], { parentId: 'unfiled________', index: 1 });
    const afterMove = await service.getTree();
    const journal = completeMoveUndo(plan, afterMove);
    assert(journal.ok, 'complete should succeed');
    const beforeCalls = service.calls.length;
    service.setFailOnCall(beforeCalls + 2);
    const result = await undoMove(service, journal);
    assert(!result.ok, 'partial failure should not be ok');
    assert(result.status === 'partial', 'status should be partial');
    assert(result.code === 'move-failed', 'partial failure code');
    assert(result.mutated === true, 'partial failure should report mutation');
    assertEqual(result.completedIds, ['a'], 'completed ids before failure');
    assertEqual(result.failedId, 'f1a', 'failed id');
    assertEqual(result.remainingIds, ['f1a'], 'remaining ids');
    assert(service.calls.length - beforeCalls === 2, 'no automatic rollback or extra attempts');
    assertEqual(childIdsOf(result.tree, 'toolbar________'), ['a', 'b', 'c'], 'refreshed tree shows first restored item');
    assertEqual(childIdsOf(result.tree, 'unfiled________'), ['f1a'], 'refreshed tree shows uncompleted item');
    assertEqual(childIdsOf(result.tree, 'folder1'), ['f1b'], 'refreshed tree shows failed target unchanged');
  }));

  results.push(await runCase('reports first move failure explicitly', async () => {
    const service = createFakeService(baseTree());
    const original = service.readTree();
    const plan = captureMoveUndo(original, ['a', 'f1a']);
    assert(plan.ok, 'capture should succeed');
    await service.moveItems(['a'], { parentId: 'unfiled________', index: 0 });
    await service.moveItems(['f1a'], { parentId: 'unfiled________', index: 1 });
    const afterMove = await service.getTree();
    const journal = completeMoveUndo(plan, afterMove);
    assert(journal.ok, 'complete should succeed');
    const beforeCalls = service.calls.length;
    service.setFailOnCall(beforeCalls + 1);
    const result = await undoMove(service, journal);
    assert(!result.ok && result.status === 'failed', 'first failure status');
    assert(result.mutated === false, 'first failure did not mutate');
    assertEqual(result.completedIds, [], 'no completed ids');
    assertEqual(result.failedId, 'a', 'first failed id');
    assertEqual(result.remainingIds, ['a', 'f1a'], 'all moves remain');
    assertEqual(service.calls.length - beforeCalls, 1, 'only one attempt allowed');
    assertEqual(result.tree, afterMove, 'refreshed tree remains in post-move state');
  }));

  results.push(await runCase('refuses tampered journal before mutation', async () => {
    const service = createFakeService(baseTree());
    const original = service.readTree();
    const plan = captureMoveUndo(original, ['b']);
    await service.moveItems(['b'], { parentId: 'folder1', index: 1 });
    const journal = completeMoveUndo(plan, await service.getTree());
    assert(journal.ok, 'complete should succeed');
    const tampered = clone(journal);
    tampered.moves[0].index = 99;
    const beforeCalls = service.calls.length;
    const result = await undoMove(service, tampered);
    assert(!result.ok && result.status === 'refused', 'tampered journal refused');
    assert(result.code === 'invalid-journal', 'tampered journal code');
    assertEqual(service.calls.length, beforeCalls, 'tampered journal should not mutate');
  }));

  return results;
}
