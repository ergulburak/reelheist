'use strict';
// JSON request bodies of the local API.

// Probe and job requests carry the playlists the browser already read. Several media
// playlists of a long film with signed segment URLs reach many megabytes; the API listens
// on 127.0.0.1 and needs the token, so the limit only stops a runaway body.
const MAX_BODY = 64 * 1024 * 1024;

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const s = Buffer.concat(chunks).toString('utf8');
      try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

module.exports = { readBody, MAX_BODY };
