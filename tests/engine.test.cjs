const test = require('node:test');
const assert = require('node:assert/strict');
const BlockGame = require('../web/engine.js');

test('seven-piece bags, preview and preview coordinates', () => {
  const game = new BlockGame();
  const sequence = [game.active.type];
  while (sequence.length < 70) {
    const [expected] = game.next(1);
    const next = game.takeNext();
    assert.equal(expected, next);
    sequence.push(next);
  }
  for (let i = 0; i < sequence.length; i += 7) {
    assert.equal(new Set(sequence.slice(i, i + 7)).size, 7);
  }
  for (const type of sequence.slice(0, 7)) {
    const shape = BlockGame.shape(type);
    assert.equal(shape.length, 4);
    assert.equal(Math.min(...shape.map(p => p.y)), 0);
  }
});

test('hard drop locks exactly at the landing position; gravity and soft drop score differently', () => {
  const game = new BlockGame();
  const type = game.active.type;
  game.tick();
  assert.equal(game.score, 0);
  game.softDrop();
  assert.equal(game.score, 1);
  const landing = game.cells(game.landingPiece());
  const distance = landing[0].y - game.cells()[0].y;
  game.hardDrop();
  assert.equal(game.score, 1 + 2 * distance);
  for (const {x, y} of landing) assert.equal(game.board[y][x], type);
});

test('wall, floor, stack and four consecutive rotations', () => {
  const game = new BlockGame();
  for (const type of 'IJLOSTZ') {
    game.active = {type, x: 3, y: 6, rotation: 0};
    const cells = game.cells();
    for (let turn = 0; turn < 4; turn++) assert.ok(game.rotate(1));
    assert.deepEqual(game.cells(), cells);
    while (game.move(-1)) {}
    assert.ok(!game.move(-1));
    assert.ok(game.rotate(-1));
    assert.ok(game.fits(game.active));
  }
  game.active = {type: 'I', x: -2, y: 6, rotation: 1};
  assert.ok(game.rotate(-1));
  assert.equal(game.active.x, 0);
  game.active = {type: 'T', x: 3, y: BlockGame.rows - 2, rotation: 0};
  assert.ok(game.rotate());
  assert.ok(game.fits(game.active));
  game.active = {type: 'O', x: 3, y: 11, rotation: 0};
  game.board[11][5] = 'T';
  assert.equal(game.move(1), false);
});

test('hold once per piece; swapped piece returns to spawn orientation', () => {
  const game = new BlockGame();
  const first = game.active.type;
  const [second] = game.next();
  assert.ok(game.hold());
  assert.equal(game.held, first);
  assert.equal(game.active.type, second);
  assert.equal(game.hold(), false);
  game.hardDrop();
  const before = game.next();
  assert.ok(game.hold());
  assert.equal(game.active.type, first);
  assert.equal(game.active.rotation, 0);
  assert.deepEqual(game.next(), before);
});

test('one through four lines score at the previous level and advance gravity', () => {
  for (let lines = 1; lines <= 4; lines++) {
    const game = new BlockGame();
    game.lines = 9;
    const speed = game.intervalMs;
    for (const row of game.board.slice(-lines)) {
      row.fill('Z');
      row[4] = null;
    }
    game.active = {type: 'I', x: 2, y: BlockGame.rows - 4, rotation: 1};
    game.tick();
    assert.equal(game.lines, 9 + lines);
    assert.equal(game.score, [0,100,300,500,800][lines]);
    assert.equal(game.level, 2);
    assert.ok(game.intervalMs < speed);
    assert.equal(game.board.flat().filter(Boolean).length, 4 - lines);
  }
});

test('saves, including terminal states, survive a JSON round trip; bad data rejected', () => {
  const game = new BlockGame();
  game.hold();
  while (!game.over) {
    game.hardDrop();
    const clone = BlockGame.restore(JSON.parse(JSON.stringify(game.snapshot())));
    assert.deepEqual(clone.snapshot(), game.snapshot());
  }
  const end = game.snapshot();
  for (const action of [() => game.hardDrop(), () => game.hold(), () => game.tick(),
    () => game.softDrop(), () => game.move(1), () => game.rotate()]) {
    assert.equal(action(), false);
  }
  assert.deepEqual(game.snapshot(), end);
  for (const bad of [null, {...end, version: 3}, {...end, score: Infinity},
    {...end, board: Array(20)}, {...end, queue: ['X']}, {...end, over: false},
    {...end, active: {...end.active, y: 1000}}]) {
    assert.throws(() => BlockGame.restore(bad));
  }
});

test('previous 10-column saves preserve every cell, the current piece and the queue', () => {
  const old = new BlockGame().snapshot();
  old.version = 1;
  old.board = Array.from({length:20}, () => Array(10).fill(null));
  old.board[0][0] = 'I';
  old.board[19][9] = 'J';
  old.active = {type:'O', x:4, y:0, rotation:0};
  old.score = 38;
  const restored = BlockGame.restore(old);
  assert.equal(restored.board.length,21);
  assert.ok(restored.board.every(row => row.length === 14));
  assert.deepEqual(restored.board.flat().filter(Boolean), ['I','J']);
  assert.equal(restored.board[1][2], 'I');
  assert.equal(restored.board[20][11], 'J');
  assert.deepEqual(restored.active, {...old.active,x:6,y:1});
  assert.deepEqual(restored.queue,old.queue);
  assert.equal(restored.score,38);
  assert.deepEqual(BlockGame.restore(restored.snapshot()).snapshot(),restored.snapshot());
});
