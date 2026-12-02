(() => {
  'use strict';

  const WIDTH = 14;
  const HEIGHT = 21;
  const shapes = {
    I: ['....', 'IIII', '....', '....'],
    O: ['OO', 'OO'],
    T: ['.T.', 'TTT', '...'],
    J: ['J..', 'JJJ', '...'],
    L: ['..L', 'LLL', '...'],
    S: ['.SS', 'SS.', '...'],
    Z: ['ZZ.', '.ZZ', '...'],
  };
  const types = Object.keys(shapes);
  const rotations = {};
  for (const [type, rows] of Object.entries(shapes)) {
    let points = rows.flatMap((row, y) => [...row].flatMap((cell, x) =>
      cell === type ? [{x, y}] : []));
    rotations[type] = [];
    for (let turn = 0; turn < 4; turn++) {
      rotations[type].push(points);
      if (type !== 'O') points = points.map(({x, y}) => ({x: rows.length - 1 - y, y: x}));
    }
  }

  // Offsets for each clockwise transition, in board coordinates (y increases down).
  // Reversing a transition negates its offsets in the same priority order.
  const kicks = [
    [[0,0],[-1,0],[-1,-1],[0,2],[-1,2]],
    [[0,0],[1,0],[1,1],[0,-2],[1,-2]],
    [[0,0],[1,0],[1,-1],[0,2],[1,2]],
    [[0,0],[-1,0],[-1,1],[0,-2],[-1,-2]],
  ];
  const longKicks = [
    [[0,0],[-2,0],[1,0],[-2,1],[1,-2]],
    [[0,0],[-1,0],[2,0],[-1,-2],[2,1]],
    [[0,0],[2,0],[-1,0],[2,-1],[-1,2]],
    [[0,0],[1,0],[-2,0],[1,2],[-2,-1]],
  ];
  const emptyRow = () => Array(WIDTH).fill(null);
  const isType = value => types.includes(value);
  const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

  class BlockGame {
    constructor() {
      this.board = Array.from({length: HEIGHT}, emptyRow);
      this.score = 0;
      this.lines = 0;
      this.queue = [];
      this.held = null;
      this.canHold = true;
      this.over = false;
      this.spawn(this.takeNext());
    }

    static get columns() { return WIDTH; }
    static get rows() { return HEIGHT; }
    get level() { return 1 + Math.floor(this.lines / 10); }
    get intervalMs() { return Math.max(90, Math.round(850 * 0.84 ** (this.level - 1))); }

    static shape(type) {
      if (!isType(type)) return [];
      const points = rotations[type][0];
      const top = Math.min(...points.map(p => p.y));
      return points.map(({x, y}) => ({x, y: y - top}));
    }

    takeNext() {
      if (this.queue.length < 8) {
        const bag = [...types];
        for (let i = bag.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [bag[i], bag[j]] = [bag[j], bag[i]];
        }
        this.queue.push(...bag);
      }
      return this.queue.shift();
    }

    next(count = 3) { return this.queue.slice(0, count); }

    spawn(type) {
      const x = Math.floor((WIDTH - shapes[type][0].length) / 2);
      this.active = {type, x, y: type === 'I' ? -1 : 0, rotation: 0};
      this.over = !this.fits(this.active);
    }

    cells(piece = this.active) {
      return rotations[piece.type][piece.rotation].map(({x, y}) => ({x: x + piece.x, y: y + piece.y}));
    }

    fits(piece) {
      return this.cells(piece).every(({x, y}) =>
        x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT && this.board[y][x] === null);
    }

    shift(dx, dy) {
      const piece = {...this.active, x: this.active.x + dx, y: this.active.y + dy};
      if (this.over || !this.fits(piece)) return false;
      this.active = piece;
      return true;
    }

    move(direction) {
      return (direction === -1 || direction === 1) && this.shift(direction, 0);
    }

    rotate(direction = 1) {
      if (this.over || (direction !== -1 && direction !== 1)) return false;
      const current = this.active;
      if (current.type === 'O') return true;
      const rotation = (current.rotation + direction + 4) % 4;
      const table = current.type === 'I' ? longKicks : kicks;
      for (const [dx, dy] of table[direction === 1 ? current.rotation : rotation]) {
        const piece = {...current, rotation, x: current.x + direction * dx, y: current.y + direction * dy};
        if (this.fits(piece)) {
          this.active = piece;
          return true;
        }
      }
      return false;
    }

    landingPiece() {
      const piece = {...this.active};
      while (this.fits({...piece, y: piece.y + 1})) piece.y++;
      return piece;
    }

    lock() {
      for (const {x, y} of this.cells()) this.board[y][x] = this.active.type;
      const remaining = this.board.filter(row => row.includes(null));
      const cleared = HEIGHT - remaining.length;
      if (cleared) {
        this.board = Array.from({length: cleared}, emptyRow).concat(remaining);
        this.score += [0, 100, 300, 500, 800][cleared] * this.level;
        this.lines += cleared;
      }
      this.canHold = true;
      this.spawn(this.takeNext());
    }

    descend(points) {
      if (this.over) return false;
      if (this.shift(0, 1)) this.score += points;
      else this.lock();
      return true;
    }

    tick() { return this.descend(0); }
    softDrop() { return this.descend(1); }

    hardDrop() {
      if (this.over) return false;
      const landing = this.landingPiece();
      this.score += 2 * (landing.y - this.active.y);
      this.active = landing;
      this.lock();
      return true;
    }

    hold() {
      if (this.over || !this.canHold) return false;
      const next = this.held || this.takeNext();
      this.held = this.active.type;
      this.canHold = false;
      this.spawn(next);
      return true;
    }

    snapshot() {
      return {
        version: 2, board: this.board.map(row => row.slice()), active: {...this.active},
        queue: [...this.queue], held: this.held, canHold: this.canHold,
        score: this.score, lines: this.lines, over: this.over,
      };
    }

    static restore(data) {
      const invalid = () => { throw new Error('无效的方块存档'); };
      if (!data || ![1, 2].includes(data.version) ||
          !integer(data.score, 0, 1e12) || !integer(data.lines, 0, 1e8) ||
          typeof data.over !== 'boolean' || typeof data.canHold !== 'boolean' ||
          !(data.held === null || isType(data.held)) || (!data.canHold && !data.held)) invalid();
      const width = data.version === 1 ? 10 : WIDTH;
      const height = data.version === 1 ? 20 : HEIGHT;
      if (!Array.isArray(data.board) || data.board.length !== height ||
          !Array.from(data.board).every(row => Array.isArray(row) && row.length === width &&
            row.includes(null) && Array.from(row).every(value => value === null || isType(value)))) invalid();
      const piece = data.active;
      if (!piece || !isType(piece.type) || !integer(piece.rotation, 0, 3) ||
          !integer(piece.x, -3, width - 1) || !integer(piece.y, -3, height - 1)) invalid();
      if (!Array.isArray(data.queue) || !integer(data.queue.length, 6, 13) ||
          !Array.from(data.queue).every(isType)) invalid();

      const game = Object.create(BlockGame.prototype);
      game.queue = [...data.queue];
      game.active = {x: piece.x, y: piece.y, type: piece.type, rotation: piece.rotation};
      if (!game.cells().every(({x,y}) => integer(x,0,width-1) && integer(y,0,height-1))) invalid();
      const left = Math.floor((WIDTH - width) / 2);
      const top = HEIGHT - height;
      game.board = Array.from({length: HEIGHT}, emptyRow);
      data.board.forEach((row, y) => game.board[y + top].splice(left, width, ...row));
      game.active.x += left;
      game.active.y += top;
      for (const key of ['held', 'canHold', 'score', 'lines', 'over']) game[key] = data[key];
      if (game.over === game.fits(game.active)) invalid();
      return game;
    }
  }

  if (typeof module === 'object' && module.exports) module.exports = BlockGame;
  else globalThis.BlockGame = BlockGame;
})();
