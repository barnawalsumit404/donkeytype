'use strict';
/**
 * donkeytype server
 * - serves the website from /public
 * - runs the live race rooms over Socket.IO (WebSockets)
 *
 * The server is the referee: it picks the words, decides when the race starts,
 * limits how fast progress can grow, and works out the wpm and the finishing order.
 */
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const WORDS = require('./words');

const PORT = Number(process.env.PORT) || 3000;
const RACE_WORDS = Number(process.env.RACE_WORDS) || 30;     // words per race
const MAX_PLAYERS = Number(process.env.MAX_PLAYERS) || 8;    // players per room
const MAX_ROOMS = Number(process.env.MAX_ROOMS) || 2000;     // rooms at the same time
const MAX_CPS = Number(process.env.MAX_CPS) || 35;           // max believable characters per second (~420 wpm)
const COUNTDOWN_MS = 3500;
const MAX_RACE_MS = 5 * 60 * 1000;                           // a race ends after 5 minutes at most
const ORIGINS = (process.env.CORS_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean);

const rooms = new Map();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'SAMEORIGIN'
  });
  next();
});
app.get('/health', (req, res) => res.json({ ok: true, rooms: rooms.size }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));

const server = http.createServer(app);
const io = new Server(server, {
  cors: ORIGINS.length ? { origin: ORIGINS } : undefined,
  maxHttpBufferSize: 4096,
  pingInterval: 10000,
  pingTimeout: 8000
});

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // no look-alike letters (i, l, o, 0, 1)
function newCode() {
  for (let tries = 0; tries < 50; tries++) {
    let c = '';
    for (let i = 0; i < 4; i++) c += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    if (!rooms.has(c)) return c;
  }
  return null;
}
function cleanName(n) {
  const s = String(n == null ? '' : n).replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 16);
  return s || 'Donkey' + Math.floor(100 + Math.random() * 900);
}
function pickWords(n) {
  const out = [];
  let prev = '';
  while (out.length < n) {
    const w = WORDS[Math.floor(Math.random() * WORDS.length)];
    if (w !== prev) { out.push(w); prev = w; }
  }
  return out;
}
// characters in the race text: letters plus the spaces between words
const totalChars = words => words.reduce((a, w) => a + w.length, 0) + words.length - 1;
const fn = f => (typeof f === 'function' ? f : () => {});

function snapshot(r) {
  return {
    code: r.code,
    state: r.state,
    hostId: r.hostId,
    round: r.round,
    players: [...r.players.values()].map(p => ({ id: p.id, name: p.name, p: p.p, w: p.w, f: p.f, col: p.col }))
  };
}
const mark = r => { r.dirty = true; };

// send room updates at most 10 times a second
setInterval(() => {
  for (const r of rooms.values()) {
    if (r.dirty) { r.dirty = false; io.to(r.code).emit('room', snapshot(r)); }
  }
}, 100);

function checkDone(r) {
  if (r.state === 'run' && [...r.players.values()].every(p => p.f != null)) {
    r.state = 'done';
    clearTimeout(r.tEnd);
  }
}
function roomOf(socket) {
  return socket.data.code ? rooms.get(socket.data.code) : null;
}
function leaveRoom(socket) {
  const code = socket.data.code;
  if (!code) return;
  socket.leave(code);
  socket.data.code = null;
  const r = rooms.get(code);
  if (!r) return;
  r.players.delete(socket.id);
  if (!r.players.size) {
    clearTimeout(r.tGo); clearTimeout(r.tEnd);
    rooms.delete(code);
    return;
  }
  if (r.hostId === socket.id) r.hostId = r.players.keys().next().value; // next player becomes host
  checkDone(r);
  mark(r);
}
function addPlayer(socket, r, name) {
  socket.join(r.code);
  socket.data.code = r.code;
  r.players.set(socket.id, { id: socket.id, name: cleanName(name), col: r.nextCol++ % 8, c: 0, p: 0, w: 0, f: null });
}

io.on('connection', socket => {
  socket.data.code = null;
  let windowStart = Date.now(), count = 0;
  socket.use((pkt, next) => {            // simple flood protection: 40 messages per second
    const now = Date.now();
    if (now - windowStart > 1000) { windowStart = now; count = 0; }
    if (++count > 40) return next(new Error('rate limit'));
    next();
  });

  socket.on('create', (d, ack) => {
    ack = fn(ack);
    leaveRoom(socket);
    if (rooms.size >= MAX_ROOMS) return ack({ error: 'The server is busy, try again in a moment.' });
    const code = newCode();
    if (!code) return ack({ error: 'Could not create a room, try again.' });
    const r = { code, hostId: socket.id, players: new Map(), state: 'lobby', words: [], total: 0, goAt: 0, round: 0, nextCol: 0, dirty: true };
    rooms.set(code, r);
    addPlayer(socket, r, d && d.name);
    ack({ code, host: true });
  });

  socket.on('join', (d, ack) => {
    ack = fn(ack);
    const code = String((d && d.code) || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
    const r = rooms.get(code);
    if (!r) return ack({ error: 'Room not found. Check the code.' });
    if (r.state === 'count' || r.state === 'run') return ack({ error: 'That race already started. Join the next one.' });
    if (r.players.size >= MAX_PLAYERS && !r.players.has(socket.id)) return ack({ error: 'That room is full.' });
    leaveRoom(socket);
    addPlayer(socket, r, d && d.name);
    mark(r);
    ack({ code: r.code, host: false });
  });

  socket.on('start', (_, ack) => {
    ack = fn(ack);
    const r = roomOf(socket);
    if (!r) return ack({ error: 'You are not in a race.' });
    if (r.hostId !== socket.id) return ack({ error: 'Only the host can start the race.' });
    if (r.state === 'count' || r.state === 'run') return ack({ error: 'A race is already running.' });
    r.round++;
    r.words = pickWords(RACE_WORDS);
    r.total = totalChars(r.words);
    r.state = 'count';
    for (const p of r.players.values()) { p.c = 0; p.p = 0; p.w = 0; p.f = null; }
    r.goAt = Date.now() + COUNTDOWN_MS;
    io.to(r.code).emit('start', { words: r.words, inMs: COUNTDOWN_MS, round: r.round });
    clearTimeout(r.tGo); clearTimeout(r.tEnd);
    r.tGo = setTimeout(() => { if (r.state === 'count') { r.state = 'run'; mark(r); } }, COUNTDOWN_MS);
    r.tEnd = setTimeout(() => { if (r.state === 'run') { r.state = 'done'; mark(r); } }, COUNTDOWN_MS + MAX_RACE_MS);
    mark(r);
    ack({ ok: true });
  });

  socket.on('progress', d => {
    const r = roomOf(socket);
    if (!r || r.state !== 'run' || !d || typeof d !== 'object') return;
    const p = r.players.get(socket.id);
    if (!p || p.f != null) return;
    const elapsed = Date.now() - r.goAt;
    if (elapsed <= 0) return;
    let c = Math.floor(Number(d.c));
    if (!Number.isFinite(c) || c < 0) return;
    // nobody can have typed more than the text, or faster than a believable speed
    c = Math.min(c, r.total, Math.floor(elapsed / 1000 * MAX_CPS) + 8);
    if (c > p.c) p.c = c;
    p.p = Math.round(p.c / r.total * 1000) / 1000;
    p.w = Math.round(p.c / 5 / (Math.max(elapsed, 500) / 60000));
    if (d.done === true && elapsed >= r.total / MAX_CPS * 1000) {
      p.f = elapsed;       // finishing time in milliseconds, measured by the server
      p.p = 1;
      p.w = Math.round(p.c / 5 / (elapsed / 60000));
      checkDone(r);
    }
    mark(r);
  });

  socket.on('leave', () => leaveRoom(socket));
  socket.on('disconnect', () => leaveRoom(socket));
});

server.listen(PORT, () => console.log('donkeytype running on http://localhost:' + PORT));

function shutdown() {
  console.log('shutting down...');
  io.close(() => server.close(() => process.exit(0)));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

module.exports = { server, io };
