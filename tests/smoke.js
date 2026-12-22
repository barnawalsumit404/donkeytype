'use strict';
// Starts the server and plays one race with two fake players. Run with: npm test
const { spawn } = require('child_process');
const path = require('path');
const { io } = require('socket.io-client');

const PORT = 3999;
const proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'inherit' });
const url = 'http://localhost:' + PORT;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const emit = (s, ev, d) => new Promise(r => s.emit(ev, d, r));
function assert(c, m) { if (!c) { console.error('FAIL: ' + m); proc.kill(); process.exit(1); } console.log('ok  - ' + m); }

(async () => {
  await sleep(800);
  const a = io(url), b = io(url);
  const snaps = { a: null, b: null };
  let words = null;
  a.on('room', d => { snaps.a = d; });
  b.on('room', d => { snaps.b = d; });
  a.on('start', d => { words = d.words; });
  await sleep(300);

  const bad = await emit(b, 'join', { code: 'zzzz', name: 'Bob' });
  assert(bad.error, 'joining a missing room is refused');

  const made = await emit(a, 'create', { name: 'Alice' });
  assert(made.code && made.host, 'room created with code ' + made.code);
  const joined = await emit(b, 'join', { code: made.code.toUpperCase(), name: 'Bob' });
  assert(joined.code === made.code && !joined.host, 'second player joined (code is case-insensitive)');
  await sleep(250);
  assert(snaps.a.players.length === 2, 'both players are in the room snapshot');

  const nope = await emit(b, 'start', {});
  assert(nope.error, 'only the host can start');
  const go = await emit(a, 'start', {});
  assert(go.ok, 'host started the race');
  await sleep(300);
  assert(words && words.length === 30, 'both clients got 30 words');
  const total = words.reduce((x, w) => x + w.length, 0) + words.length - 1;

  await sleep(3500);
  assert(snaps.a.state === 'run', 'race is running after the countdown');

  // cheating attempt: claim to be finished right away
  b.emit('progress', { c: total, done: true });
  await sleep(300);
  const bob = snaps.a.players.find(p => p.name === 'Bob');
  assert(bob.f == null, 'an impossibly fast finish is rejected');

  // honest play: Alice types at about 120 wpm (10 chars per second)
  const t0 = Date.now();
  while (Date.now() - t0 < total / 10 * 1000 + 300) {
    a.emit('progress', { c: Math.floor((Date.now() - t0) / 1000 * 10) });
    await sleep(100);
  }
  a.emit('progress', { c: total, done: true });
  await sleep(300);
  const alice = snaps.a.players.find(p => p.name === 'Alice');
  assert(alice.f != null && alice.p === 1, 'Alice finished and the server recorded her time');
  assert(alice.w > 60 && alice.w < 200, 'server worked out a believable wpm (' + alice.w + ')');

  const left = new Promise(r => b.once('room', r));
  a.disconnect();
  const after = await left;
  assert(after.hostId === b.id && after.players.length === 1, 'host left, Bob became the host');
  b.disconnect();
  console.log('\nAll checks passed.');
  proc.kill();
  process.exit(0);
})().catch(e => { console.error(e); proc.kill(); process.exit(1); });
