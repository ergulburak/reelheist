import test from 'node:test';
import assert from 'node:assert';
import { pageKey, historyNavigated, addCaptured, currentItems } from '../lib/page-scope.js';

test('pageKey drops the hash only', () => {
  assert.equal(pageKey('https://a.test/film-1/?x=1#t=20'), 'https://a.test/film-1/?x=1');
  assert.equal(pageKey('not a url'), 'not a url');
  assert.equal(pageKey(''), '');
});

test('a history change to another page starts a new page generation', () => {
  const st = { url: 'https://a.test/film-1/', gen: 0 };
  assert.equal(historyNavigated(st, 'https://a.test/film-2/'), true);
  assert.equal(st.gen, 1);
  assert.equal(st.url, 'https://a.test/film-2/');
});

test('a history change of the hash only, or to the same URL, keeps the generation', () => {
  const st = { url: 'https://a.test/film-1/', gen: 3 };
  assert.equal(historyNavigated(st, 'https://a.test/film-1/#comments'), false);
  assert.equal(historyNavigated(st, 'https://a.test/film-1/'), false);
  assert.equal(st.gen, 3);
});

test('a history change with no known page URL counts as a new page', () => {
  const st = { gen: 0 };
  assert.equal(historyNavigated(st, 'https://a.test/film-2/'), true);
  assert.equal(st.gen, 1);
});

test('addCaptured stamps the generation and the document of the request', () => {
  const st = { gen: 2, sources: [] };
  const added = addCaptured(st.sources, st, { url: 'https://cdn.test/a.m3u8', kind: 'hls' }, { documentId: 'D1', frameId: 5 });
  assert.equal(added, true);
  assert.deepEqual(
    { gen: st.sources[0].gen, documentId: st.sources[0].documentId, frameId: st.sources[0].frameId },
    { gen: 2, documentId: 'D1', frameId: 5 },
  );
});

test('addCaptured moves a known URL to the newest page instead of adding it twice', () => {
  const st = { gen: 0, sources: [] };
  addCaptured(st.sources, st, { url: 'https://cdn.test/a.m3u8', kind: 'hls', headers: { Referer: 'old' } }, { documentId: 'D1', frameId: 5 });
  st.gen = 1;
  const added = addCaptured(st.sources, st, { url: 'https://cdn.test/a.m3u8', kind: 'hls', headers: { Referer: 'new' } }, { documentId: 'D2', frameId: 7 });
  assert.equal(added, false);
  assert.equal(st.sources.length, 1);
  assert.equal(st.sources[0].gen, 1);
  assert.equal(st.sources[0].documentId, 'D2');
  assert.equal(st.sources[0].headers.Referer, 'new');
});

test('a source of a player frame that the page removed is not current', () => {
  const st = { gen: 1 };
  const items = [{ url: 'old', documentId: 'OLD', frameId: 4, gen: 0 }, { url: 'new', documentId: 'NEW', frameId: 9, gen: 1 }];
  const alive = new Map([['OLD', false], ['NEW', true]]);
  assert.deepEqual(currentItems(items, st, alive).map(s => s.url), ['new']);
});

test('a source of the top document from before the page change is not current', () => {
  const st = { gen: 1 };
  const items = [{ url: 'old', documentId: 'TOP', frameId: 0, gen: 0 }, { url: 'new', documentId: 'TOP', frameId: 0, gen: 1 }];
  const alive = new Map([['TOP', true]]);
  assert.deepEqual(currentItems(items, st, alive).map(s => s.url), ['new']);
});

test('a player frame that is still alive keeps its source after a history change', () => {
  // replaceState on the top page (tracking, tidy URL) must not hide the video of a live player frame.
  const st = { gen: 1 };
  const items = [{ url: 'player', documentId: 'IFR', frameId: 3, gen: 0 }];
  assert.deepEqual(currentItems(items, st, new Map([['IFR', true]])).map(s => s.url), ['player']);
});

test('without a document id only the generation decides', () => {
  const st = { gen: 1 };
  const items = [{ url: 'old', gen: 0 }, { url: 'new', gen: 1 }];
  assert.deepEqual(currentItems(items, st, new Map()).map(s => s.url), ['new']);
});

test('items saved before this change (no gen, no document) stay current', () => {
  assert.deepEqual(currentItems([{ url: 'legacy' }], {}, new Map()).map(s => s.url), ['legacy']);
});
