'use strict';
// End-to-end check: a single-page site changes the film with history.pushState (no page load).
// The popup must not see the stream of the previous film.
// Usage: node tools/e2e-spa.js <browser.exe> <profileDir>
//
// A local server plays the site: /film/<id>/ is the page, /player/<id>/ the player frame, and
// both request an HLS playlist (/hls/<id>-frame.m3u8 from the frame, /hls/<id>-top.m3u8 from
// the top page). A link click swaps the player frame like a router does and calls pushState.

const http = require('http');
const path = require('path');
const { Browser } = require('./cdp');

const [exe, profile] = process.argv.slice(2);
if (!exe || !profile) {
  console.error('usage: node tools/e2e-spa.js <browser.exe> <profileDir>');
  process.exit(2);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

const PLAYLIST = '#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\nseg0.ts\n#EXT-X-ENDLIST\n';

function shell(id) {
  return `<!doctype html><meta charset="utf-8"><title>Film ${id}</title>
<nav><a id="next" href="/film/b/" style="display:inline-block;padding:20px;font-size:20px">Film b</a></nav>
<div id="router"><h1>Film ${id}</h1><iframe id="player" src="/player/${id}/" width="480" height="270"></iframe></div>
<script>
  const load = id => fetch('/hls/' + id + '-top.m3u8');
  load(${JSON.stringify(id)});
  document.addEventListener('click', e => {
    const a = e.target.closest('a');
    if (!a) return;
    e.preventDefault();
    const id = a.pathname.split('/')[2];
    history.pushState({}, '', a.href);
    // The router answers a moment later and replaces the page body (and the player frame).
    setTimeout(() => {
      document.getElementById('router').innerHTML =
        '<h1>Film ' + id + '</h1><iframe id="player" src="/player/' + id + '/" width="480" height="270"></iframe>';
      document.title = 'Film ' + id;
      load(id);
    }, 300);
  });
</script>`;
}

function player(id) {
  return `<!doctype html><meta charset="utf-8"><p>player ${id}</p>
<script>fetch('/hls/${id}-frame.m3u8');</script>`;
}

function serve() {
  const server = http.createServer((req, res) => {
    const m = /^\/(film|player)\/([a-z])\/$/.exec(req.url.split('?')[0]);
    if (m) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(m[1] === 'film' ? shell(m[2]) : player(m[2]));
    }
    if (/^\/hls\/[a-z]-(top|frame)\.m3u8$/.test(req.url)) {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' });
      return res.end(PLAYLIST);
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

(async () => {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const b = new Browser(exe, [`--user-data-dir=${profile}`, '--enable-unsafe-extension-debugging', '--no-first-run',
    '--no-default-browser-check', '--window-size=1100,800']);
  let failed = 0;
  const check = (name, ok, detail) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `  -> ${detail}`}`);
    if (!ok) failed++;
  };
  try {
    const { id: extId } = await b.send('Extensions.loadUnpacked', { path: path.join(__dirname, '..', 'extension') });
    await sleep(1000);
    const { targetId } = await b.send('Target.createTarget', { url: `${base}/film/a/` });
    const page = await b.attach(targetId);
    await b.send('Page.enable', {}, page);
    // An extension document (not the popup: it would talk to the helper) asks the background.
    const { targetId: extTarget } = await b.send('Target.createTarget', { url: `chrome-extension://${extId}/manifest.json`, background: true });
    const ext = await b.attach(extTarget);
    await sleep(2500);
    const tabId = await b.evaluate(ext, `chrome.tabs.query({}).then(t => t.find(x => (x.url || '').includes('/film/'))?.id)`);
    const sources = async () => {
      const st = await b.evaluate(ext, `chrome.runtime.sendMessage({ type: 'get-tab', tabId: ${tabId} })`);
      return (st.sources || []).map(s => new URL(s.url).pathname).sort();
    };

    let list = await sources();
    check('film a: both streams captured', list.join() === '/hls/a-frame.m3u8,/hls/a-top.m3u8', list.join());

    // The overlay panel (closed shadow root) is shown by hand through DevTools: opening it with
    // its button would load the popup, and the popup talks to the real helper.
    await b.send('DOM.enable', {}, page);
    const panelNode = async () => {
      const { root } = await b.send('DOM.getDocument', { depth: -1, pierce: true }, page);
      const find = n => {
        const i = (n.attributes || []).indexOf('class');
        if (n.nodeName === 'IFRAME' && i >= 0 && n.attributes[i + 1] === 'panel') return n;
        for (const c of [...(n.children || []), ...(n.shadowRoots || [])]) {
          const f = find(c);
          if (f) return f;
        }
        return null;
      };
      return find(root);
    };
    const panelStyle = async () => {
      const n = await panelNode();
      if (!n) return null;
      const { attributes } = await b.send('DOM.getAttributes', { nodeId: n.nodeId }, page);
      const i = attributes.indexOf('style');
      return i >= 0 ? attributes[i + 1] : '';
    };
    const panel = await panelNode();
    check('overlay panel exists on film a', !!panel, 'no overlay');
    if (panel) await b.send('DOM.setAttributeValue', { nodeId: panel.nodeId, name: 'style', value: 'display: block;' }, page);

    const pos = await b.evaluate(page, `(() => { const r = document.getElementById('next').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pos }, page);
    await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...pos, button: 'left', clickCount: 1 }, page);
    await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...pos, button: 'left', clickCount: 1 }, page);
    await sleep(100);
    check('the click changed the URL without a page load', (await b.evaluate(page, 'location.pathname')) === '/film/b/', 'no pushState');
    await sleep(400);
    const style = await panelStyle();
    check('the open panel of film a closed on the page change', /display:\s*none/.test(style || ''), style);

    await sleep(1500);
    list = await sources();
    check('film b: no stream of film a is left', !list.some(p => p.startsWith('/hls/a-')), list.join());
    check('film b: both streams captured', list.join() === '/hls/b-frame.m3u8,/hls/b-top.m3u8', list.join());

    // A tidy-URL replaceState must not hide the stream of the player frame that is still there.
    await b.evaluate(page, `history.replaceState({}, '', '/film/b/?ref=x')`);
    await sleep(500);
    list = await sources();
    check('replaceState keeps the live player frame stream', list.includes('/hls/b-frame.m3u8'), list.join());

    // A real reload starts from an empty list.
    await b.send('Page.reload', {}, page);
    await sleep(2500);
    list = await sources();
    check('reload: only the streams of the reloaded page', list.join() === '/hls/b-frame.m3u8,/hls/b-top.m3u8', list.join());
  } catch (e) {
    console.error('ERR', e);
    failed++;
  } finally {
    b.close();
    server.close();
  }
  console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
  process.exit(failed ? 1 : 0);
})();
