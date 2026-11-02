// Which captured streams belong to the page that the tab shows now.
//
// A real page load clears the tab state (main_frame request). Single-page sites change the
// page with history.pushState instead: no request, so the streams of the previous film stay.
// Two marks keep them apart:
//   gen        the page generation; a history change to another URL starts a new one.
//   documentId the document that made the request; a player frame that the site removed
//              (or a page in the back/forward cache) is no longer an active document.

// The URL without its hash: a hash change does not change the page.
export function pageKey(url) {
  try {
    const u = new URL(url);
    u.hash = '';
    return u.href;
  } catch {
    return url || '';
  }
}

// The top frame's URL changed through the history API. Returns true when a new page starts.
export function historyNavigated(st, url) {
  const changed = !st.url || pageKey(st.url) !== pageKey(url);
  st.url = url;
  if (changed) st.gen = (st.gen || 0) + 1;
  return changed;
}

// Adds a captured item (source or subtitle) to list, stamped with the current page generation
// and the document of the request. A URL that is already in the list moves to the newest page.
// Empty fields of the new item (a subtitle label the network does not know) keep the old value.
// Returns true when the item is new.
export function addCaptured(list, st, item, { documentId, frameId } = {}) {
  const old = list.find(x => x.url === item.url);
  if (!old) {
    list.push({ ...item, documentId, frameId, gen: st.gen || 0 });
    return true;
  }
  for (const [k, v] of Object.entries(item)) if (v !== undefined && v !== '') old[k] = v;
  Object.assign(old, { documentId, frameId, gen: st.gen || 0 });
  return false;
}

// alive: documentId -> true/false (active document or not).
// A player frame decides by its document: alive or gone. The top document stays the same
// across history changes, so its requests also need the current page generation.
// Without a document id (older saved state, some worker requests) the generation decides.
export function currentItems(items, st, alive) {
  const gen = st.gen || 0;
  return items.filter(it => {
    const sameGen = (it.gen || 0) === gen;
    if (!it.documentId) return sameGen;
    if (alive.get(it.documentId) === false) return false;
    return it.frameId !== 0 || sameGen;
  });
}
