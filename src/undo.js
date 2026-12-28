const VERSION = 1;
const PLAN_TYPE = 'move-undo-plan';
const JOURNAL_TYPE = 'move-undo-journal';

const PROTECTED_ITEM_IDS = new Set([
  'root________',
  'menu________',
  'toolbar________',
  'unfiled________',
  'mobile________',
  'tags________'
]);

const PROTECTED_DESTINATION_IDS = new Set(['root________', 'tags________']);

function failure(code, reason) {
  return { ok: false, code, reason };
}

function isValidId(value) {
  return (typeof value === 'string' && value.length > 0) || (typeof value === 'number' && Number.isFinite(value));
}

function hasProtectionFlag(node) {
  if (!node) return false;
  return node.protected === true || node.isProtected === true || node.readOnly === true || node.isReadOnly === true;
}

function isProtectedItem(node) {
  if (!node) return false;
  return PROTECTED_ITEM_IDS.has(node.id) || hasProtectionFlag(node);
}

function isProtectedDestination(node) {
  if (!node) return false;
  return PROTECTED_DESTINATION_IDS.has(node.id) || hasProtectionFlag(node);
}

function isFolderNode(node) {
  if (!node || typeof node !== 'object') return false;
  if (node.type === 'folder' || node.type === 'menu') return true;
  if (node.type === 'bookmark' || node.type === 'separator') return false;
  return Array.isArray(node.children);
}

function nodeKind(node) {
  if (node && typeof node.type === 'string' && node.type.length > 0) return node.type;
  return isFolderNode(node) ? 'folder' : 'bookmark';
}

function arraysEqual(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right)) return false;
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

function movesEqual(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right)) return false;
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    const a = left[i];
    const b = right[i];
    if (!a || !b) return false;
    if (a.id !== b.id || a.parentId !== b.parentId || a.index !== b.index) return false;
  }
  return true;
}

function getRootNodes(tree) {
  if (Array.isArray(tree)) return tree;
  if (!tree || typeof tree !== 'object') return null;
  if (Array.isArray(tree.roots)) return tree.roots;
  if (Array.isArray(tree.children)) {
    if (tree.id !== undefined) return [tree];
    return tree.children;
  }
  if (tree.root && typeof tree.root === 'object' && !Array.isArray(tree.root)) return [tree.root];
  return null;
}

function normalizeTree(tree) {
  const roots = getRootNodes(tree);
  if (!roots || roots.length === 0) return failure('invalid-tree', 'Tree must contain a root node');
  const nodesById = new Map();
  const parentById = new Map();
  const childrenById = new Map();
  const seenObjects = new WeakSet();
  const stack = [];
  for (let i = roots.length - 1; i >= 0; i--) {
    stack.push({ node: roots[i], parentId: null });
  }
  while (stack.length > 0) {
    const entry = stack.pop();
    const node = entry.node;
    const parentId = entry.parentId;
    if (!node || typeof node !== 'object' || Array.isArray(node)) {
      return failure('invalid-tree', 'Tree nodes must be objects');
    }
    if (seenObjects.has(node)) {
      return failure('ambiguous-tree', 'Tree contains a cycle or repeated node object');
    }
    seenObjects.add(node);
    if (!isValidId(node.id)) {
      return failure('invalid-node', 'Tree node is missing a valid id');
    }
    if (nodesById.has(node.id)) {
      return failure('ambiguous-tree', `Duplicate node id ${String(node.id)}`);
    }
    if (parentId !== null && node.parentId !== undefined && node.parentId !== null && node.parentId !== parentId) {
      return failure('ambiguous-tree', `Node ${String(node.id)} has conflicting parentId`);
    }
    if (node.children !== undefined && !Array.isArray(node.children)) {
      return failure('invalid-tree', `Node ${String(node.id)} has invalid children`);
    }
    nodesById.set(node.id, node);
    parentById.set(node.id, parentId);
    const childIds = [];
    if (Array.isArray(node.children)) {
      const seenChildren = new Set();
      for (const child of node.children) {
        if (!child || typeof child !== 'object' || Array.isArray(child)) {
          return failure('invalid-tree', `Node ${String(node.id)} has an invalid child`);
        }
        if (!isValidId(child.id)) {
          return failure('invalid-node', `Node ${String(node.id)} has a child without a valid id`);
        }
        if (seenChildren.has(child.id)) {
          return failure('ambiguous-tree', `Node ${String(node.id)} repeats child ${String(child.id)}`);
        }
        seenChildren.add(child.id);
        childIds.push(child.id);
      }
    }
    childrenById.set(node.id, childIds);
    if (Array.isArray(node.children)) {
      for (let i = node.children.length - 1; i >= 0; i--) {
        stack.push({ node: node.children[i], parentId: node.id });
      }
    }
  }
  return { ok: true, nodesById, parentById, childrenById };
}

function isAncestor(tree, ancestorId, nodeId) {
  let current = tree.parentById.get(nodeId);
  const visited = new Set();
  while (current !== null && current !== undefined) {
    if (current === ancestorId) return true;
    if (visited.has(current)) return false;
    visited.add(current);
    current = tree.parentById.get(current);
  }
  return false;
}

function validateSelectedIds(selectedIds, label) {
  if (!Array.isArray(selectedIds) || selectedIds.length === 0) {
    return failure(label, 'Selected ids must be a non-empty array');
  }
  const set = new Set();
  for (const id of selectedIds) {
    if (!isValidId(id)) return failure(label, 'Selected ids contain an invalid id');
    if (set.has(id)) return failure(label, 'Selected ids contain a duplicate');
    if (PROTECTED_ITEM_IDS.has(id)) return failure('protected-item', `Selected item ${String(id)} is protected`);
    set.add(id);
  }
  return { ok: true, set };
}

function validatePlan(plan) {
  if (!plan || typeof plan !== 'object' || plan.ok !== true) {
    return failure('invalid-plan', 'Plan is missing or was not captured successfully');
  }
  if (plan.version !== VERSION || plan.type !== PLAN_TYPE) {
    return failure('invalid-plan', 'Unsupported plan format');
  }
  const selectedResult = validateSelectedIds(plan.selectedIds, 'invalid-plan');
  if (!selectedResult.ok) return selectedResult;
  const selectedSet = selectedResult.set;
  if (!Array.isArray(plan.items) || plan.items.length !== plan.selectedIds.length) {
    return failure('invalid-plan', 'Plan items do not match selected ids');
  }
  const itemsById = new Map();
  for (const item of plan.items) {
    if (!item || typeof item !== 'object') return failure('invalid-plan', 'Plan item is invalid');
    if (!isValidId(item.id) || !selectedSet.has(item.id) || itemsById.has(item.id)) {
      return failure('invalid-plan', 'Plan item has an invalid or duplicate id');
    }
    if (!isValidId(item.sourceParentId)) return failure('invalid-plan', 'Plan item has an invalid source parent');
    if (!Number.isInteger(item.sourceIndex) || item.sourceIndex < 0) {
      return failure('invalid-plan', 'Plan item has an invalid source index');
    }
    if (typeof item.kind !== 'string' || item.kind.length === 0) {
      return failure('invalid-plan', 'Plan item has an invalid kind');
    }
    if (typeof item.isFolder !== 'boolean') return failure('invalid-plan', 'Plan item has an invalid folder flag');
    if (PROTECTED_DESTINATION_IDS.has(item.sourceParentId)) {
      return failure('protected-destination', `Source parent ${String(item.sourceParentId)} is protected`);
    }
    itemsById.set(item.id, item);
  }
  if (itemsById.size !== selectedSet.size) return failure('invalid-plan', 'Plan is missing selected items');
  if (!Array.isArray(plan.sourceParents) || plan.sourceParents.length === 0) {
    return failure('invalid-plan', 'Plan has no source parent snapshots');
  }
  const parentMap = new Map();
  const seenChildren = new Set();
  for (const snapshot of plan.sourceParents) {
    if (!snapshot || typeof snapshot !== 'object') {
      return failure('invalid-plan', 'Plan source parent snapshot is invalid');
    }
    if (!isValidId(snapshot.parentId) || parentMap.has(snapshot.parentId)) {
      return failure('invalid-plan', 'Plan source parent id is invalid or duplicated');
    }
    if (PROTECTED_DESTINATION_IDS.has(snapshot.parentId)) {
      return failure('protected-destination', `Source parent ${String(snapshot.parentId)} is protected`);
    }
    if (!Array.isArray(snapshot.childIds) || snapshot.childIds.length === 0) {
      return failure('invalid-plan', 'Plan source parent snapshot has no children');
    }
    const localSeen = new Set();
    const childIds = [];
    for (const childId of snapshot.childIds) {
      if (!isValidId(childId)) return failure('invalid-plan', 'Plan source snapshot has an invalid child id');
      if (localSeen.has(childId) || seenChildren.has(childId)) {
        return failure('invalid-plan', 'Plan source snapshots repeat a child id');
      }
      if (childId === snapshot.parentId) return failure('invalid-plan', 'Plan snapshot lists parent as its own child');
      localSeen.add(childId);
      seenChildren.add(childId);
      childIds.push(childId);
    }
    parentMap.set(snapshot.parentId, childIds);
  }
  for (const item of itemsById.values()) {
    const children = parentMap.get(item.sourceParentId);
    if (!children) return failure('invalid-plan', 'Plan item references an unknown source parent');
    if (item.sourceIndex >= children.length || children[item.sourceIndex] !== item.id) {
      return failure('invalid-plan', 'Plan source index does not match source snapshot');
    }
  }
  return { ok: true, selectedIds: [...plan.selectedIds], selectedSet, itemsById, parentMap };
}

function parseParentSnapshots(snapshots, label) {
  if (!Array.isArray(snapshots) || snapshots.length === 0) {
    return failure('invalid-journal', `${label} snapshots are missing`);
  }
  const map = new Map();
  const seenChildren = new Set();
  for (const snapshot of snapshots) {
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
      return failure('invalid-journal', `${label} snapshot is invalid`);
    }
    if (!isValidId(snapshot.parentId)) {
      return failure('invalid-journal', `${label} snapshot has an invalid parent id`);
    }
    if (map.has(snapshot.parentId)) {
      return failure('invalid-journal', `${label} snapshots repeat parent ${String(snapshot.parentId)}`);
    }
    if (PROTECTED_DESTINATION_IDS.has(snapshot.parentId)) {
      return failure('protected-destination', `Parent ${String(snapshot.parentId)} is protected`);
    }
    if (!Array.isArray(snapshot.childIds)) {
      return failure('invalid-journal', `${label} snapshot has no childIds array`);
    }
    const localSeen = new Set();
    const childIds = [];
    for (const childId of snapshot.childIds) {
      if (!isValidId(childId)) {
        return failure('invalid-journal', `${label} snapshot contains an invalid child id`);
      }
      if (localSeen.has(childId) || seenChildren.has(childId)) {
        return failure('invalid-journal', `${label} snapshots repeat a child id`);
      }
      if (childId === snapshot.parentId) {
        return failure('invalid-journal', `${label} snapshot lists parent as its own child`);
      }
      localSeen.add(childId);
      seenChildren.add(childId);
      childIds.push(childId);
    }
    map.set(snapshot.parentId, childIds);
  }
  return { ok: true, map };
}

function planRestoreMoves(selectedIds, selectedSet, currentParentByChild, expectedMap, originalMap, affectedParentIds) {
  const currentLists = new Map();
  for (const parentId of affectedParentIds) {
    if (!expectedMap.has(parentId)) {
      return failure('invalid-hierarchy', `Affected parent ${String(parentId)} is missing from expected snapshot`);
    }
    currentLists.set(parentId, [...expectedMap.get(parentId)]);
  }
  const currentParent = new Map();
  for (const id of selectedIds) {
    const parentId = currentParentByChild.get(id);
    if (parentId === null || parentId === undefined || !currentLists.has(parentId)) {
      return failure('invalid-hierarchy', `Selected item ${String(id)} is outside the affected parents`);
    }
    currentParent.set(id, parentId);
  }
  const moves = [];
  for (const targetParentId of affectedParentIds) {
    const targetList = originalMap.get(targetParentId);
    if (!targetList) {
      return failure('invalid-journal', `Original snapshot for parent ${String(targetParentId)} is missing`);
    }
    const targetSelected = targetList.filter((id) => selectedSet.has(id));
    for (const id of targetSelected) {
      if (targetParentId === id) {
        return failure('cyclic-destination', `Item ${String(id)} cannot contain itself`);
      }
      const fromParentId = currentParent.get(id);
      if (!currentLists.has(fromParentId)) {
        return failure('invalid-hierarchy', `Item ${String(id)} has an unknown current parent`);
      }
      const fromList = currentLists.get(fromParentId);
      const fromIndex = fromList.indexOf(id);
      if (fromIndex < 0) {
        return failure('invalid-hierarchy', `Item ${String(id)} is missing from its current parent`);
      }
      fromList.splice(fromIndex, 1);
      const targetNow = currentLists.get(targetParentId);
      const targetIndex = targetList.indexOf(id);
      if (targetIndex < 0) {
        return failure('invalid-journal', `Item ${String(id)} is missing from its target snapshot`);
      }
      let insertAt = 0;
      for (let i = 0; i < targetNow.length; i++) {
        const candidateIndex = targetList.indexOf(targetNow[i]);
        if (candidateIndex !== -1 && candidateIndex < targetIndex) insertAt = i + 1;
      }
      targetNow.splice(insertAt, 0, id);
      currentParent.set(id, targetParentId);
      if (!(fromParentId === targetParentId && fromIndex === insertAt)) {
        moves.push({ id, parentId: targetParentId, index: insertAt });
      }
    }
  }
  for (const parentId of affectedParentIds) {
    if (!arraysEqual(currentLists.get(parentId), originalMap.get(parentId))) {
      return failure('unrestorable-order', `Cannot restore child order for parent ${String(parentId)}`);
    }
  }
  return { ok: true, moves };
}

export function captureMoveUndo(treeBefore, ids) {
  if (!Array.isArray(ids) || ids.length === 0) {
    return failure('invalid-selection', 'ids must be a non-empty array');
  }
  const seenIds = new Set();
  for (const id of ids) {
    if (!isValidId(id)) return failure('invalid-selection', 'Selection contains an invalid id');
    if (seenIds.has(id)) return failure('duplicate-selection', `Selection contains duplicate id ${String(id)}`);
    seenIds.add(id);
  }
  const treeResult = normalizeTree(treeBefore);
  if (!treeResult.ok) return treeResult;
  const tree = treeResult;
  const items = [];
  const sourceParentsMap = new Map();
  for (const id of ids) {
    const node = tree.nodesById.get(id);
    if (!node) return failure('missing-item', `Selected item ${String(id)} does not exist`);
    if (isProtectedItem(node)) {
      return failure('protected-item', `Selected item ${String(id)} is protected`);
    }
    const sourceParentId = tree.parentById.get(id);
    if (sourceParentId === null || sourceParentId === undefined) {
      return failure('unmovable-item', `Selected item ${String(id)} has no parent`);
    }
    const parentNode = tree.nodesById.get(sourceParentId);
    if (!parentNode || !isFolderNode(parentNode)) {
      return failure('invalid-source-parent', `Selected item ${String(id)} has no folder parent`);
    }
    if (isProtectedDestination(parentNode)) {
      return failure('protected-destination', `Source parent ${String(sourceParentId)} is protected`);
    }
    const childIds = tree.childrenById.get(sourceParentId) || [];
    const sourceIndex = childIds.indexOf(id);
    if (sourceIndex < 0) return failure('invalid-tree', `Selected item ${String(id)} is not in its parent`);
    items.push({
      id,
      sourceParentId,
      sourceIndex,
      kind: nodeKind(node),
      isFolder: isFolderNode(node)
    });
    if (!sourceParentsMap.has(sourceParentId)) {
      sourceParentsMap.set(sourceParentId, { parentId: sourceParentId, childIds: [...childIds] });
    }
  }
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const first = ids[i];
      const second = ids[j];
      if (isAncestor(tree, first, second) || isAncestor(tree, second, first)) {
        return failure('nested-selection', `Selected items ${String(first)} and ${String(second)} are nested`);
      }
    }
  }
  return {
    ok: true,
    version: VERSION,
    type: PLAN_TYPE,
    selectedIds: [...ids],
    items,
    sourceParents: Array.from(sourceParentsMap.values())
  };
}

export function completeMoveUndo(plan, treeAfter) {
  const planResult = validatePlan(plan);
  if (!planResult.ok) return planResult;
  const treeResult = normalizeTree(treeAfter);
  if (!treeResult.ok) return treeResult;
  const tree = treeResult;
  const selectedIds = planResult.selectedIds;
  const selectedSet = planResult.selectedSet;
  const itemsById = planResult.itemsById;
  const planParentMap = planResult.parentMap;
  for (const item of itemsById.values()) {
    const node = tree.nodesById.get(item.id);
    if (!node) return failure('missing-item', `Selected item ${String(item.id)} is missing after the move`);
    if (isProtectedItem(node)) {
      return failure('protected-item', `Selected item ${String(item.id)} is protected`);
    }
    if (isFolderNode(node) !== item.isFolder || nodeKind(node) !== item.kind) {
      return failure('changed-item', `Selected item ${String(item.id)} changed kind`);
    }
    const postParentId = tree.parentById.get(item.id);
    if (postParentId === null || postParentId === undefined) {
      return failure('invalid-hierarchy', `Selected item ${String(item.id)} has no parent after the move`);
    }
    const postParent = tree.nodesById.get(postParentId);
    if (!postParent || !isFolderNode(postParent)) {
      return failure('invalid-hierarchy', `Selected item ${String(item.id)} has a non-folder destination`);
    }
    if (isProtectedDestination(postParent)) {
      return failure('protected-destination', `Post-move parent ${String(postParentId)} is protected`);
    }
  }
  for (let i = 0; i < selectedIds.length; i++) {
    for (let j = i + 1; j < selectedIds.length; j++) {
      const first = selectedIds[i];
      const second = selectedIds[j];
      if (isAncestor(tree, first, second) || isAncestor(tree, second, first)) {
        return failure('nested-selection', `Selected items ${String(first)} and ${String(second)} became nested`);
      }
    }
  }
  for (const item of itemsById.values()) {
    const parentNode = tree.nodesById.get(item.sourceParentId);
    if (!parentNode) {
      return failure('missing-parent', `Original parent ${String(item.sourceParentId)} is missing`);
    }
    if (!isFolderNode(parentNode)) {
      return failure('invalid-parent', `Original parent ${String(item.sourceParentId)} is not a folder`);
    }
    if (isProtectedDestination(parentNode)) {
      return failure('protected-destination', `Original parent ${String(item.sourceParentId)} is protected`);
    }
    for (const selectedId of selectedIds) {
      if (item.sourceParentId === selectedId || isAncestor(tree, selectedId, item.sourceParentId)) {
        return failure('cyclic-destination', `Original parent ${String(item.sourceParentId)} is inside a selected item`);
      }
    }
  }
  for (const snapshot of plan.sourceParents) {
    const parentId = snapshot.parentId;
    const postChildIds = tree.childrenById.get(parentId) || [];
    const originalNonSelected = snapshot.childIds.filter((id) => !selectedSet.has(id));
    const postNonSelected = postChildIds.filter((id) => !selectedSet.has(id));
    if (!arraysEqual(originalNonSelected, postNonSelected)) {
      return failure('stale-order', `Non-selected children changed for parent ${String(parentId)}`);
    }
  }
  const affectedParentIds = [];
  const affectedSet = new Set();
  const addAffectedParent = (parentId) => {
    if (parentId === null || parentId === undefined) return;
    if (!affectedSet.has(parentId)) {
      affectedSet.add(parentId);
      affectedParentIds.push(parentId);
    }
  };
  for (const snapshot of plan.sourceParents) addAffectedParent(snapshot.parentId);
  for (const id of selectedIds) addAffectedParent(tree.parentById.get(id));
  for (const parentId of affectedParentIds) {
    const parentNode = tree.nodesById.get(parentId);
    if (!parentNode) return failure('missing-parent', `Affected parent ${String(parentId)} is missing`);
    if (!isFolderNode(parentNode)) return failure('invalid-parent', `Affected parent ${String(parentId)} is not a folder`);
    if (isProtectedDestination(parentNode)) {
      return failure('protected-destination', `Affected parent ${String(parentId)} is protected`);
    }
  }
  const expectedMap = new Map();
  const originalMap = new Map();
  for (const parentId of affectedParentIds) {
    const expectedChildIds = [...(tree.childrenById.get(parentId) || [])];
    expectedMap.set(parentId, expectedChildIds);
    if (planParentMap.has(parentId)) {
      originalMap.set(parentId, [...planParentMap.get(parentId)]);
    } else {
      originalMap.set(parentId, expectedChildIds.filter((id) => !selectedSet.has(id)));
    }
  }
  const movesResult = planRestoreMoves(
    selectedIds,
    selectedSet,
    tree.parentById,
    expectedMap,
    originalMap,
    affectedParentIds
  );
  if (!movesResult.ok) return movesResult;
  const items = plan.items.map((item) => {
    const postParentId = tree.parentById.get(item.id);
    const postChildIds = tree.childrenById.get(postParentId) || [];
    return {
      id: item.id,
      originalParentId: item.sourceParentId,
      originalIndex: item.sourceIndex,
      expectedParentId: postParentId,
      expectedIndex: postChildIds.indexOf(item.id),
      kind: item.kind,
      isFolder: item.isFolder
    };
  });
  return {
    ok: true,
    version: VERSION,
    type: JOURNAL_TYPE,
    selectedIds: [...selectedIds],
    items,
    originalParents: affectedParentIds.map((parentId) => ({ parentId, childIds: [...originalMap.get(parentId)] })),
    expectedParents: affectedParentIds.map((parentId) => ({ parentId, childIds: [...expectedMap.get(parentId)] })),
    moves: movesResult.moves.map((move) => ({ id: move.id, parentId: move.parentId, index: move.index }))
  };
}

function validateJournal(journal) {
  if (!journal || typeof journal !== 'object' || journal.ok !== true) {
    return failure('invalid-journal', 'Journal is missing or was not completed successfully');
  }
  if (journal.version !== VERSION || journal.type !== JOURNAL_TYPE) {
    return failure('invalid-journal', 'Unsupported journal format');
  }
  const selectedResult = validateSelectedIds(journal.selectedIds, 'invalid-journal');
  if (!selectedResult.ok) return selectedResult;
  const selectedIds = [...journal.selectedIds];
  const selectedSet = selectedResult.set;
  if (!Array.isArray(journal.items) || journal.items.length !== selectedIds.length) {
    return failure('invalid-journal', 'Journal items do not match selected ids');
  }
  const itemsById = new Map();
  for (const item of journal.items) {
    if (!item || typeof item !== 'object') return failure('invalid-journal', 'Journal item is invalid');
    if (!isValidId(item.id) || !selectedSet.has(item.id) || itemsById.has(item.id)) {
      return failure('invalid-journal', 'Journal item has an invalid or duplicate id');
    }
    if (!isValidId(item.originalParentId) || !isValidId(item.expectedParentId)) {
      return failure('invalid-journal', 'Journal item has an invalid parent reference');
    }
    if (PROTECTED_DESTINATION_IDS.has(item.originalParentId) || PROTECTED_DESTINATION_IDS.has(item.expectedParentId)) {
      return failure('protected-destination', `Item ${String(item.id)} references a protected parent`);
    }
    if (!Number.isInteger(item.originalIndex) || item.originalIndex < 0) {
      return failure('invalid-journal', 'Journal item has an invalid original index');
    }
    if (!Number.isInteger(item.expectedIndex) || item.expectedIndex < 0) {
      return failure('invalid-journal', 'Journal item has an invalid expected index');
    }
    if (typeof item.kind !== 'string' || item.kind.length === 0) {
      return failure('invalid-journal', 'Journal item has an invalid kind');
    }
    if (typeof item.isFolder !== 'boolean') return failure('invalid-journal', 'Journal item has an invalid folder flag');
    itemsById.set(item.id, item);
  }
  if (itemsById.size !== selectedSet.size) return failure('invalid-journal', 'Journal is missing selected items');
  const originalSnapshots = parseParentSnapshots(journal.originalParents, 'Original');
  if (!originalSnapshots.ok) return originalSnapshots;
  const expectedSnapshots = parseParentSnapshots(journal.expectedParents, 'Expected');
  if (!expectedSnapshots.ok) return expectedSnapshots;
  const originalMap = originalSnapshots.map;
  const expectedMap = expectedSnapshots.map;
  if (originalMap.size !== expectedMap.size) {
    return failure('invalid-journal', 'Original and expected snapshots cover different parents');
  }
  for (const parentId of originalMap.keys()) {
    if (!expectedMap.has(parentId)) {
      return failure('invalid-journal', 'Original and expected snapshots cover different parents');
    }
  }
  const affectedParentIds = Array.from(originalMap.keys());
  const itemParentIds = new Set();
  for (const item of itemsById.values()) {
    itemParentIds.add(item.originalParentId);
    itemParentIds.add(item.expectedParentId);
    const originalChildren = originalMap.get(item.originalParentId);
    if (!originalChildren || item.originalIndex >= originalChildren.length || originalChildren[item.originalIndex] !== item.id) {
      return failure('invalid-journal', 'Journal original index does not match original snapshot');
    }
    const expectedChildren = expectedMap.get(item.expectedParentId);
    if (!expectedChildren || item.expectedIndex >= expectedChildren.length || expectedChildren[item.expectedIndex] !== item.id) {
      return failure('invalid-journal', 'Journal expected index does not match expected snapshot');
    }
  }
  if (itemParentIds.size !== originalMap.size) {
    return failure('invalid-journal', 'Journal contains an unreferenced parent snapshot');
  }
  for (const parentId of itemParentIds) {
    if (!originalMap.has(parentId) || !expectedMap.has(parentId)) {
      return failure('invalid-journal', 'Journal item references an unknown parent snapshot');
    }
  }
  for (const parentId of affectedParentIds) {
    const originalChildren = originalMap.get(parentId);
    const expectedChildren = expectedMap.get(parentId);
    const originalNonSelected = originalChildren.filter((id) => !selectedSet.has(id));
    const expectedNonSelected = expectedChildren.filter((id) => !selectedSet.has(id));
    if (!arraysEqual(originalNonSelected, expectedNonSelected)) {
      return failure('invalid-journal', `Journal snapshots disagree on non-selected children for parent ${String(parentId)}`);
    }
  }
  if (!Array.isArray(journal.moves)) return failure('invalid-journal', 'Journal moves are missing');
  const moveIds = new Set();
  const moves = [];
  for (const move of journal.moves) {
    if (!move || typeof move !== 'object') return failure('invalid-journal', 'Journal move is invalid');
    if (!isValidId(move.id) || !selectedSet.has(move.id) || moveIds.has(move.id)) {
      return failure('invalid-journal', 'Journal move has an invalid or duplicate id');
    }
    const item = itemsById.get(move.id);
    if (move.parentId !== item.originalParentId) {
      return failure('invalid-journal', 'Journal move targets the wrong parent');
    }
    if (!Number.isInteger(move.index) || move.index < 0) {
      return failure('invalid-journal', 'Journal move has an invalid index');
    }
    moveIds.add(move.id);
    moves.push({ id: move.id, parentId: move.parentId, index: move.index });
  }
  const expectedParentByChild = new Map();
  for (const item of itemsById.values()) expectedParentByChild.set(item.id, item.expectedParentId);
  const computed = planRestoreMoves(
    selectedIds,
    selectedSet,
    expectedParentByChild,
    expectedMap,
    originalMap,
    affectedParentIds
  );
  if (!computed.ok) return computed;
  if (!movesEqual(moves, computed.moves)) {
    return failure('invalid-journal', 'Journal moves do not match its parent snapshots');
  }
  return {
    ok: true,
    selectedIds,
    selectedSet,
    itemsById,
    affectedParentIds,
    originalMap,
    expectedMap,
    moves: computed.moves
  };
}

function refusal(code, reason, tree) {
  return {
    ok: false,
    status: 'refused',
    code,
    reason,
    mutated: false,
    completedIds: [],
    failedId: null,
    remainingIds: [],
    error: null,
    tree: tree === undefined ? null : tree,
    verified: false
  };
}

function errorMessage(error) {
  if (error && typeof error.message === 'string' && error.message.length > 0) return error.message;
  return String(error);
}

async function safeGetTree(service) {
  try {
    return await service.getTree();
  } catch (error) {
    return null;
  }
}

export async function undoMove(service, journal) {
  if (!service || typeof service.getTree !== 'function' || typeof service.moveItems !== 'function') {
    return refusal('invalid-service', 'Service must provide getTree and moveItems');
  }
  const journalResult = validateJournal(journal);
  if (!journalResult.ok) return refusal(journalResult.code, journalResult.reason, null);
  let currentTree;
  try {
    currentTree = await service.getTree();
  } catch (error) {
    return refusal('tree-unavailable', errorMessage(error), null);
  }
  const treeResult = normalizeTree(currentTree);
  if (!treeResult.ok) return refusal(treeResult.code, treeResult.reason, currentTree);
  const tree = treeResult;
  const selectedIds = journalResult.selectedIds;
  const selectedSet = journalResult.selectedSet;
  const itemsById = journalResult.itemsById;
  for (const item of itemsById.values()) {
    const node = tree.nodesById.get(item.id);
    if (!node) return refusal('missing-item', `Selected item ${String(item.id)} no longer exists`, currentTree);
    if (isProtectedItem(node)) {
      return refusal('protected-item', `Selected item ${String(item.id)} is protected`, currentTree);
    }
    if (isFolderNode(node) !== item.isFolder || nodeKind(node) !== item.kind) {
      return refusal('changed-item', `Selected item ${String(item.id)} changed kind`, currentTree);
    }
    const parentId = tree.parentById.get(item.id);
    if (parentId === null || parentId === undefined) {
      return refusal('invalid-hierarchy', `Selected item ${String(item.id)} has no parent`, currentTree);
    }
  }
  for (const parentId of journalResult.affectedParentIds) {
    const parentNode = tree.nodesById.get(parentId);
    if (!parentNode) return refusal('missing-parent', `Affected parent ${String(parentId)} is missing`, currentTree);
    if (!isFolderNode(parentNode)) {
      return refusal('invalid-parent', `Affected parent ${String(parentId)} is not a folder`, currentTree);
    }
    if (isProtectedDestination(parentNode)) {
      return refusal('protected-destination', `Affected parent ${String(parentId)} is protected`, currentTree);
    }
    const actualChildren = tree.childrenById.get(parentId) || [];
    const expectedChildren = journalResult.expectedMap.get(parentId);
    if (!arraysEqual(actualChildren, expectedChildren)) {
      return refusal('stale-tree', `Children changed for parent ${String(parentId)}`, currentTree);
    }
  }
  for (const item of itemsById.values()) {
    if (tree.parentById.get(item.id) !== item.expectedParentId) {
      return refusal('stale-tree', `Selected item ${String(item.id)} changed parent`, currentTree);
    }
    const expectedChildren = tree.childrenById.get(item.expectedParentId) || [];
    if (expectedChildren[item.expectedIndex] !== item.id) {
      return refusal('stale-tree', `Selected item ${String(item.id)} changed position`, currentTree);
    }
  }
  for (let i = 0; i < selectedIds.length; i++) {
    for (let j = i + 1; j < selectedIds.length; j++) {
      const first = selectedIds[i];
      const second = selectedIds[j];
      if (isAncestor(tree, first, second) || isAncestor(tree, second, first)) {
        return refusal('nested-selection', `Selected items ${String(first)} and ${String(second)} are nested`, currentTree);
      }
    }
  }
  for (const item of itemsById.values()) {
    const targetParentId = item.originalParentId;
    const targetParent = tree.nodesById.get(targetParentId);
    if (!targetParent) {
      return refusal('missing-parent', `Original parent ${String(targetParentId)} is missing`, currentTree);
    }
    if (!isFolderNode(targetParent)) {
      return refusal('invalid-parent', `Original parent ${String(targetParentId)} is not a folder`, currentTree);
    }
    if (isProtectedDestination(targetParent)) {
      return refusal('protected-destination', `Original parent ${String(targetParentId)} is protected`, currentTree);
    }
    for (const selectedId of selectedIds) {
      if (targetParentId === selectedId || isAncestor(tree, selectedId, targetParentId)) {
        return refusal('cyclic-destination', `Original parent ${String(targetParentId)} is inside a selected item`, currentTree);
      }
    }
  }
  const movesResult = planRestoreMoves(
    selectedIds,
    selectedSet,
    tree.parentById,
    journalResult.expectedMap,
    journalResult.originalMap,
    journalResult.affectedParentIds
  );
  if (!movesResult.ok) return refusal(movesResult.code, movesResult.reason, currentTree);
  if (!movesEqual(journalResult.moves, movesResult.moves)) {
    return refusal('invalid-journal', 'Journal moves no longer match the current hierarchy', currentTree);
  }
  const moves = movesResult.moves;
  const completedIds = [];
  for (let i = 0; i < moves.length; i++) {
    const move = moves[i];
    try {
      const moveResult = await service.moveItems([move.id], { parentId: move.parentId, index: move.index });
      if (moveResult === false || (moveResult && typeof moveResult === 'object' && moveResult.ok === false)) {
        const detail = moveResult && typeof moveResult === 'object' && (moveResult.error || moveResult.reason);
        throw new Error(detail ? String(detail) : 'moveItems reported failure');
      }
    } catch (error) {
      const refreshedTree = await safeGetTree(service);
      return {
        ok: false,
        status: completedIds.length > 0 ? 'partial' : 'failed',
        code: 'move-failed',
        reason: `Failed to restore item ${String(move.id)}`,
        mutated: completedIds.length > 0,
        completedIds: [...completedIds],
        failedId: move.id,
        remainingIds: moves.slice(i).map((entry) => entry.id),
        error: errorMessage(error),
        tree: refreshedTree,
        verified: false
      };
    }
    completedIds.push(move.id);
  }
  const refreshedTree = await safeGetTree(service);
  if (refreshedTree === null) {
    return {
      ok: false,
      status: 'failed',
      code: 'refresh-failed',
      reason: 'Moves completed but the refreshed tree could not be read',
      mutated: completedIds.length > 0,
      completedIds: [...completedIds],
      failedId: null,
      remainingIds: [],
      error: 'Refreshed tree unavailable',
      tree: null,
      verified: false
    };
  }
  const afterResult = normalizeTree(refreshedTree);
  let verified = afterResult.ok;
  let mismatch = afterResult.ok ? null : afterResult.code;
  if (verified) {
    for (const parentId of journalResult.affectedParentIds) {
      const parentNode = afterResult.nodesById.get(parentId);
      const actualChildren = afterResult.childrenById.get(parentId);
      if (!parentNode || !isFolderNode(parentNode) || !actualChildren || !arraysEqual(actualChildren, journalResult.originalMap.get(parentId))) {
        verified = false;
        mismatch = parentId;
        break;
      }
    }
  }
  if (verified) {
    for (const item of itemsById.values()) {
      if (afterResult.parentById.get(item.id) !== item.originalParentId) {
        verified = false;
        mismatch = item.id;
        break;
      }
    }
  }
  if (!verified) {
    return {
      ok: false,
      status: 'failed',
      code: 'verification-failed',
      reason: `Refreshed tree did not match original snapshots at ${String(mismatch)}`,
      mutated: completedIds.length > 0,
      completedIds: [...completedIds],
      failedId: null,
      remainingIds: [],
      error: 'Restored tree verification failed',
      tree: refreshedTree,
      verified: false
    };
  }
  return {
    ok: true,
    status: 'undone',
    code: null,
    reason: null,
    mutated: completedIds.length > 0,
    completedIds: [...completedIds],
    failedId: null,
    remainingIds: [],
    error: null,
    tree: refreshedTree,
    verified: true
  };
}
