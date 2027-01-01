// Which categories the capture panel offers, and in what order. The list rules are the old chooser's (ui/money-ui.js
// categoryPickerRows and recentCategoryIds), kept here for Android only; tests/android-capture-logic.test.mjs holds
// the two together. Takes the ledger's own category objects.
const QUICK = ["dining", "groceries", "transport", "housing", "education", "health"];
const isLeaf = category => category && !category.archived && !category.isGroup;

// The chips under the amount: six everyday expense categories, or every income category.
export function quickCategories(categories, kind) {
  const leaves = categories.filter(category => isLeaf(category) && category.kind === kind);
  return kind === "income" ? leaves : QUICK.flatMap(slug => leaves.filter(category => category.defaultSlug === slug).slice(0, 1));
}

// Every one used, newest first: the list takes five of the side it shows (AC-19).
export function recentCategoryIds(ledger) {
  const ids = [];
  const entries = [...(ledger.transactions || [])].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || String(b.date).localeCompare(String(a.date)));
  for (const entry of entries) {
    if (ids.includes(entry.categoryId) || !isLeaf(ledger.categories.find(category => category.id === entry.categoryId))) continue;
    ids.push(entry.categoryId);
  }
  return ids;
}

// [{id: "recent" | a group's id | "top" | "income", group?, items}]. The search covers all three language names.
export function categorySections(categories, { query = "", kind = "", recentIds = [] } = {}) {
  const wanted = query.trim().toLowerCase();
  const leaves = categories.filter(category => isLeaf(category) && (!kind || category.kind === kind));
  const match = category => !wanted || `${category.name || ""} ${category.nameZh || ""} ${category.nameDe || ""}`.toLowerCase().includes(wanted);
  const shown = new Set();
  const sections = [];
  const add = (id, items, group) => {
    const fresh = items.filter(category => !shown.has(category.id));
    fresh.forEach(category => shown.add(category.id));
    if (fresh.length) sections.push(group ? { id, group, items: fresh } : { id, items: fresh });
  };
  // Used lately: only while nothing is being searched.
  if (!wanted) add("recent", recentIds.flatMap(id => leaves.filter(category => category.id === id)).slice(0, 5));
  for (const group of categories.filter(category => category.isGroup && !category.archived && (!kind || category.kind === kind))) {
    add(group.id, leaves.filter(category => category.parentId === group.id && match(category)), group);
  }
  add("top", leaves.filter(category => category.kind !== "income" && !category.parentId && match(category)));
  add("income", leaves.filter(category => category.kind === "income" && match(category)));
  return sections;
}
