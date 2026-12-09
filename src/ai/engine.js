/*
 * THE CHESS BRAIN - how the computer opponent chooses a move.
 *
 * It has no idea about chess "plans". It does two simple things, very fast:
 *
 * 1. SCORE a position (evaluate): count the material (a pawn is 100 points, a
 *    knight 320, ...) and add small bonuses for good squares - knights in the
 *    middle, pawns pushed forwards, the king tucked away (or, once the queens
 *    are gone, walking to the middle). The score is from the point of view of
 *    the side to move: + good for it, - bad.
 *
 * 2. LOOK AHEAD (search): try every move, then every answer to it, and so on,
 *    a few moves deep, scoring the positions at the end. It assumes both sides
 *    always pick their best move. This is NEGAMAX: "my score is minus my
 *    opponent's best score", so one function plays both sides.
 *
 * Looking at every move is far too slow (about 30 moves each turn: 30 x 30 x
 * 30 x 30 = 810,000 positions at only 4 moves deep), so it skips what can't
 * matter - ALPHA-BETA PRUNING. Alpha is the best score I am already sure of,
 * beta the best my opponent is sure of. As soon as one answer shows a move is
 * worse for me than something I already have (score >= beta, seen from the
 * other side), the rest of that move's answers are skipped: one refutation is
 * enough. Trying good moves first (captures of big pieces, the best move from
 * the last search) makes those cut-offs come early - MOVE ORDERING.
 *
 * Two more tricks:
 * - QUIESCENCE: when it runs out of depth in the middle of an exchange ("I
 *   take your queen" - but your answer, taking mine back, is past the horizon),
 *   it would think it has won a queen. So at the end it keeps trying captures,
 *   only captures, until the position is quiet.
 * - ITERATIVE DEEPENING: search 1 move deep, then 2, then 3... until the time
 *   is up, keeping the answer of the last search that finished. Each search
 *   also tries the moves in the order the last one ranked them - faster.
 *
 * The board here is its own, not chess.js: chess.js is built to be easy to
 * use, this to be fast to search. It is a "0x88 board": 128 squares in rows of
 * 16, of which only the left 8 of each row are real. square = rank * 16 + file
 * (a1 = 0, h1 = 7, a2 = 16 ...). The trick: a step off the board always lands
 * on a square with bit 0x08 or 0x80 set, so `(square & 0x88) !== 0` means
 * "off the board" - one quick test instead of four.
 */

// ------------------------------------------------------------------ pieces and the board

const WHITE = 0;
const BLACK = 8; // a piece is its type, plus 8 if black: black knight = 2 + 8 = 10
const PAWN = 1;
const KNIGHT = 2;
const BISHOP = 3;
const ROOK = 4;
const QUEEN = 5;
const KING = 6;
const LETTERS = ' pnbrqk';

const VALUE = [0, 100, 320, 330, 500, 900, 0];
const MATE = 100000; // a mate found `ply` moves from now scores MATE - ply (sooner is better)
const INF = 1000000;

const KNIGHT_STEPS = [-33, -31, -18, -14, 14, 18, 31, 33];
const BISHOP_STEPS = [-17, -15, 15, 17];
const ROOK_STEPS = [-16, -1, 1, 16];
const KING_STEPS = [-17, -16, -15, -1, 1, 15, 16, 17];

// Castling rights, one bit each: White king side, White queen side, Black king side, Black queen side.
const WK = 1;
const WQ = 2;
const BK = 4;
const BQ = 8;
// A move from or to one of these squares loses these rights (the king or that rook has moved, or the rook was taken).
const KEEPS_RIGHTS = new Array(128).fill(15);
KEEPS_RIGHTS[0x00] = 15 & ~WQ; // a1
KEEPS_RIGHTS[0x04] = 15 & ~(WK | WQ); // e1
KEEPS_RIGHTS[0x07] = 15 & ~WK; // h1
KEEPS_RIGHTS[0x70] = 15 & ~BQ; // a8
KEEPS_RIGHTS[0x74] = 15 & ~(BK | BQ); // e8
KEEPS_RIGHTS[0x77] = 15 & ~BK; // h8

const name = (sq) => 'abcdefgh'[sq & 7] + ((sq >> 4) + 1);
const parseSquare = (s) => (s.charCodeAt(1) - 49) * 16 + (s.charCodeAt(0) - 97);

class Position {
  constructor(fen) {
    const [placement, side, castling, ep] = fen.trim().split(/\s+/);
    this.board = new Int8Array(128);
    this.kings = [0, 0]; // [white, black]
    let rank = 7;
    let file = 0;
    for (const ch of placement) {
      if (ch === '/') {
        rank--;
        file = 0;
      } else if (ch >= '1' && ch <= '8') {
        file += Number(ch);
      } else {
        const type = LETTERS.indexOf(ch.toLowerCase());
        const color = ch === ch.toLowerCase() ? BLACK : WHITE;
        const sq = rank * 16 + file;
        this.board[sq] = type | color;
        if (type === KING) this.kings[color >> 3] = sq;
        file++;
      }
    }
    this.side = side === 'b' ? BLACK : WHITE;
    this.rights = (castling.includes('K') ? WK : 0) | (castling.includes('Q') ? WQ : 0) | (castling.includes('k') ? BK : 0) | (castling.includes('q') ? BQ : 0);
    this.ep = ep && ep !== '-' ? parseSquare(ep) : -1; // the square a pawn just skipped over
    this.undoStack = [];
  }

  /** Is `sq` attacked by any piece of colour `by`? */
  attacked(sq, by) {
    const b = this.board;
    // Pawns attack diagonally forwards: a white pawn attacks sq from one row below.
    const pawn = by | PAWN;
    if (by === WHITE) {
      if (!((sq - 15) & 0x88) && b[sq - 15] === pawn) return true;
      if (!((sq - 17) & 0x88) && b[sq - 17] === pawn) return true;
    } else {
      if (!((sq + 15) & 0x88) && b[sq + 15] === pawn) return true;
      if (!((sq + 17) & 0x88) && b[sq + 17] === pawn) return true;
    }
    for (const d of KNIGHT_STEPS) {
      const t = sq + d;
      if (!(t & 0x88) && b[t] === (by | KNIGHT)) return true;
    }
    for (const d of KING_STEPS) {
      const t = sq + d;
      if (!(t & 0x88) && b[t] === (by | KING)) return true;
    }
    // Sliders: walk out from sq until something is in the way.
    for (const d of BISHOP_STEPS) {
      for (let t = sq + d; !(t & 0x88); t += d) {
        const p = b[t];
        if (!p) continue;
        if (p === (by | BISHOP) || p === (by | QUEEN)) return true;
        break;
      }
    }
    for (const d of ROOK_STEPS) {
      for (let t = sq + d; !(t & 0x88); t += d) {
        const p = b[t];
        if (!p) continue;
        if (p === (by | ROOK) || p === (by | QUEEN)) return true;
        break;
      }
    }
    return false;
  }

  inCheck(side = this.side) {
    return this.attacked(this.kings[side >> 3], side ^ BLACK);
  }

  /**
   * Every move the side to move could make, before checking whether it leaves
   * its own king in check (make() then tells - see legal()). capturesOnly: just
   * captures and promotions (quiescence).
   * A move: { from, to, piece, captured, promotion, kind } - kind 0 plain,
   * 1 a pawn's double step, 2 en passant, 3 castling.
   */
  moves(capturesOnly = false) {
    const b = this.board;
    const us = this.side;
    const them = us ^ BLACK;
    const out = [];
    for (let sq = 0; sq < 128; sq++) {
      if (sq & 0x88) {
        sq += 7; // (skip the 8 pretend squares at the end of the row)
        continue;
      }
      const piece = b[sq];
      if (!piece || (piece & BLACK) !== us) continue;
      const type = piece & 7;

      if (type === PAWN) {
        const up = us === WHITE ? 16 : -16;
        const home = us === WHITE ? 1 : 6;
        const last = us === WHITE ? 7 : 0;
        const ahead = sq + up;
        if (!(ahead & 0x88) && !b[ahead]) {
          if (ahead >> 4 === last) addPromotions(out, sq, ahead, piece, 0);
          else if (!capturesOnly) {
            out.push({ from: sq, to: ahead, piece, captured: 0, promotion: 0, kind: 0 });
            if (sq >> 4 === home && !b[ahead + up]) out.push({ from: sq, to: ahead + up, piece, captured: 0, promotion: 0, kind: 1 });
          }
        }
        for (const side of [-1, 1]) {
          const t = ahead + side;
          if (t & 0x88) continue;
          if (b[t] && (b[t] & BLACK) === them) {
            if (t >> 4 === last) addPromotions(out, sq, t, piece, b[t]);
            else out.push({ from: sq, to: t, piece, captured: b[t], promotion: 0, kind: 0 });
          } else if (t === this.ep) {
            out.push({ from: sq, to: t, piece, captured: them | PAWN, promotion: 0, kind: 2 });
          }
        }
        continue;
      }

      const steps = type === KNIGHT ? KNIGHT_STEPS : type === BISHOP ? BISHOP_STEPS : type === ROOK ? ROOK_STEPS : KING_STEPS;
      const slides = type === BISHOP || type === ROOK || type === QUEEN;
      for (const d of steps) {
        for (let t = sq + d; !(t & 0x88); t += d) {
          const target = b[t];
          if (target) {
            if ((target & BLACK) === them) out.push({ from: sq, to: t, piece, captured: target, promotion: 0, kind: 0 });
            break;
          }
          if (!capturesOnly) out.push({ from: sq, to: t, piece, captured: 0, promotion: 0, kind: 0 });
          if (!slides) break;
        }
      }
    }

    // Castling: the rights, empty squares between, and the king not in, through or into check.
    if (!capturesOnly) {
      const king = us === WHITE ? 0x04 : 0x74;
      const short = us === WHITE ? WK : BK;
      const long = us === WHITE ? WQ : BQ;
      if (this.rights & (short | long) && b[king] === (us | KING) && !this.attacked(king, them)) {
        if (this.rights & short && !b[king + 1] && !b[king + 2] && !this.attacked(king + 1, them) && !this.attacked(king + 2, them)) {
          out.push({ from: king, to: king + 2, piece: us | KING, captured: 0, promotion: 0, kind: 3 });
        }
        if (this.rights & long && !b[king - 1] && !b[king - 2] && !b[king - 3] && !this.attacked(king - 1, them) && !this.attacked(king - 2, them)) {
          out.push({ from: king, to: king - 2, piece: us | KING, captured: 0, promotion: 0, kind: 3 });
        }
      }
    }
    return out;
  }

  /** Play a move on the board. Returns false (and takes it back) if it left our own king in check. */
  make(m) {
    const b = this.board;
    const us = this.side;
    this.undoStack.push({ rights: this.rights, ep: this.ep, kings: [this.kings[0], this.kings[1]] });
    b[m.to] = m.promotion ? us | m.promotion : m.piece;
    b[m.from] = 0;
    if (m.kind === 2) b[m.to + (us === WHITE ? -16 : 16)] = 0; // en passant: the pawn taken is beside us, not on `to`
    if (m.kind === 3) {
      // Castling: the rook jumps to the other side of the king.
      if (m.to > m.from) {
        b[m.from + 1] = b[m.from + 3];
        b[m.from + 3] = 0;
      } else {
        b[m.from - 1] = b[m.from - 4];
        b[m.from - 4] = 0;
      }
    }
    if ((m.piece & 7) === KING) this.kings[us >> 3] = m.to;
    this.rights &= KEEPS_RIGHTS[m.from] & KEEPS_RIGHTS[m.to];
    this.ep = m.kind === 1 ? (m.from + m.to) >> 1 : -1;
    this.side ^= BLACK;
    if (this.inCheck(us)) {
      this.unmake(m);
      return false;
    }
    return true;
  }

  unmake(m) {
    const b = this.board;
    this.side ^= BLACK;
    const us = this.side;
    const saved = this.undoStack.pop();
    this.rights = saved.rights;
    this.ep = saved.ep;
    this.kings[0] = saved.kings[0];
    this.kings[1] = saved.kings[1];
    b[m.from] = m.piece;
    b[m.to] = m.kind === 2 ? 0 : m.captured;
    if (m.kind === 2) b[m.to + (us === WHITE ? -16 : 16)] = m.captured;
    if (m.kind === 3) {
      if (m.to > m.from) {
        b[m.from + 3] = b[m.from + 1];
        b[m.from + 1] = 0;
      } else {
        b[m.from - 4] = b[m.from - 1];
        b[m.from - 1] = 0;
      }
    }
  }

  /** The position as the first four fields of a FEN (pieces, side, castling, en passant): what makes two positions "the same". */
  key() {
    let rows = '';
    for (let rank = 7; rank >= 0; rank--) {
      let empty = 0;
      for (let file = 0; file < 8; file++) {
        const p = this.board[rank * 16 + file];
        if (!p) {
          empty++;
          continue;
        }
        if (empty) rows += empty;
        empty = 0;
        const letter = LETTERS[p & 7];
        rows += p & BLACK ? letter : letter.toUpperCase();
      }
      if (empty) rows += empty;
      if (rank) rows += '/';
    }
    const r = this.rights;
    const castling = (r & WK ? 'K' : '') + (r & WQ ? 'Q' : '') + (r & BK ? 'k' : '') + (r & BQ ? 'q' : '') || '-';
    return `${rows} ${this.side === WHITE ? 'w' : 'b'} ${castling} ${this.ep < 0 ? '-' : name(this.ep)}`;
  }

  /** The legal moves (those that don't leave our king in check). */
  legal() {
    return this.moves().filter((m) => {
      if (!this.make(m)) return false;
      this.unmake(m);
      return true;
    });
  }
}

function addPromotions(out, from, to, piece, captured) {
  for (const promotion of [QUEEN, KNIGHT, ROOK, BISHOP]) out.push({ from, to, piece, captured, promotion, kind: 0 });
}

/** Count every sequence of legal moves `depth` deep (the standard test that move generation is exactly right). */
export function perft(fen, depth) {
  const pos = new Position(fen);
  const count = (d) => {
    if (d === 0) return 1;
    let n = 0;
    for (const m of pos.moves()) {
      if (!pos.make(m)) continue;
      n += count(d - 1);
      pos.unmake(m);
    }
    return n;
  };
  return count(depth);
}

// ------------------------------------------------------------------ scoring a position

/*
 * Bonuses for where each piece stands, in points (100 = a pawn), seen from
 * White's side: the first row of each table is rank 8, the last rank 1. These
 * are the well-known "simplified evaluation" tables by Tomasz Michniewski -
 * good, simple chess sense: knights love the centre and hate the edge, rooks
 * like the 7th rank, the king hides behind its pawns... until the endgame,
 * when it should come out and fight (KING_END).
 */
const T = {
  [PAWN]: [
    0, 0, 0, 0, 0, 0, 0, 0,
    50, 50, 50, 50, 50, 50, 50, 50,
    10, 10, 20, 30, 30, 20, 10, 10,
    5, 5, 10, 25, 25, 10, 5, 5,
    0, 0, 0, 20, 20, 0, 0, 0,
    5, -5, -10, 0, 0, -10, -5, 5,
    5, 10, 10, -20, -20, 10, 10, 5,
    0, 0, 0, 0, 0, 0, 0, 0,
  ],
  [KNIGHT]: [
    -50, -40, -30, -30, -30, -30, -40, -50,
    -40, -20, 0, 0, 0, 0, -20, -40,
    -30, 0, 10, 15, 15, 10, 0, -30,
    -30, 5, 15, 20, 20, 15, 5, -30,
    -30, 0, 15, 20, 20, 15, 0, -30,
    -30, 5, 10, 15, 15, 10, 5, -30,
    -40, -20, 0, 5, 5, 0, -20, -40,
    -50, -40, -30, -30, -30, -30, -40, -50,
  ],
  [BISHOP]: [
    -20, -10, -10, -10, -10, -10, -10, -20,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 5, 10, 10, 5, 0, -10,
    -10, 5, 5, 10, 10, 5, 5, -10,
    -10, 0, 10, 10, 10, 10, 0, -10,
    -10, 10, 10, 10, 10, 10, 10, -10,
    -10, 5, 0, 0, 0, 0, 5, -10,
    -20, -10, -10, -10, -10, -10, -10, -20,
  ],
  [ROOK]: [
    0, 0, 0, 0, 0, 0, 0, 0,
    5, 10, 10, 10, 10, 10, 10, 5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    0, 0, 0, 5, 5, 0, 0, 0,
  ],
  [QUEEN]: [
    -20, -10, -10, -5, -5, -10, -10, -20,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 5, 5, 5, 5, 0, -10,
    -5, 0, 5, 5, 5, 5, 0, -5,
    0, 0, 5, 5, 5, 5, 0, -5,
    -10, 5, 5, 5, 5, 5, 0, -10,
    -10, 0, 5, 0, 0, 0, 0, -10,
    -20, -10, -10, -5, -5, -10, -10, -20,
  ],
  [KING]: [
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -20, -30, -30, -40, -40, -30, -30, -20,
    -10, -20, -20, -20, -20, -20, -20, -10,
    20, 20, 0, 0, 0, 0, 20, 20,
    20, 30, 10, 0, 0, 10, 30, 20,
  ],
};
const KING_END = [
  -50, -40, -30, -20, -20, -30, -40, -50,
  -30, -20, -10, 0, 0, -10, -20, -30,
  -30, -10, 20, 30, 30, 20, -10, -30,
  -30, -10, 30, 40, 40, 30, -10, -30,
  -30, -10, 30, 40, 40, 30, -10, -30,
  -30, -10, 20, 30, 30, 20, -10, -30,
  -30, -30, 0, 0, 0, 0, -30, -30,
  -50, -30, -30, -30, -30, -30, -30, -50,
];
const START_PIECES = 2 * (2 * 320 + 2 * 330 + 2 * 500 + 900); // knights, bishops, rooks and queens of both sides

/** The position's score for the side to move (+ good for it). */
function evaluate(pos) {
  const b = pos.board;
  let score = 0; // White's view first; flipped at the end
  let pieces = 0; // material without pawns and kings: how far into the endgame we are
  let whiteBishops = 0;
  let blackBishops = 0;
  const kings = [0, 0];
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88) {
      sq += 7;
      continue;
    }
    const p = b[sq];
    if (!p) continue;
    const type = p & 7;
    const white = (p & BLACK) === WHITE;
    // The table index: White reads the table upside down (its rank 1 is the table's last row).
    const index = white ? (7 - (sq >> 4)) * 8 + (sq & 7) : (sq >> 4) * 8 + (sq & 7);
    if (type === KING) {
      kings[white ? 0 : 1] = index;
      continue;
    }
    if (type !== PAWN) pieces += VALUE[type];
    if (type === BISHOP) white ? whiteBishops++ : blackBishops++;
    const s = VALUE[type] + T[type][index];
    score += white ? s : -s;
  }
  // The king: hide in the middlegame, come out in the endgame - blended by how much is left.
  const endgame = 1 - Math.min(1, pieces / START_PIECES);
  const kingScore = (i) => (1 - endgame) * T[KING][i] + endgame * KING_END[i];
  score += kingScore(kings[0]) - kingScore(kings[1]);
  if (whiteBishops >= 2) score += 30; // the bishop pair
  if (blackBishops >= 2) score -= 30;
  return pos.side === WHITE ? score : -score;
}

// ------------------------------------------------------------------ looking ahead

class Stop extends Error {} // thrown out of the search when the time is up

/**
 * Order moves so the most promising come first (more alpha-beta cut-offs):
 * captures first - the most valuable victim taken by the least valuable
 * attacker ("MVV-LVA": pawn takes queen before queen takes pawn) - then
 * promotions, then "killer" moves that caused a cut-off at the same depth before.
 */
function order(moves, killers) {
  for (const m of moves) {
    let s = 0;
    if (m.captured) s = 10000 + VALUE[m.captured & 7] * 10 - VALUE[m.piece & 7] / 10;
    if (m.promotion) s += 9000 + VALUE[m.promotion];
    else if (killers && (same(m, killers[0]) || same(m, killers[1]))) s += 5000;
    m.order = s;
  }
  return moves.sort((a, b) => b.order - a.order);
}
const same = (a, b) => b && a.from === b.from && a.to === b.to && a.promotion === b.promotion;

class Searcher {
  constructor(pos, deadline, now) {
    this.pos = pos;
    this.deadline = deadline;
    this.now = now;
    this.nodes = 0;
    this.killers = []; // per ply: the last two quiet moves that caused a cut-off
  }

  tick() {
    // Checking the clock costs time too: only every 1024 positions.
    if ((++this.nodes & 1023) === 0 && this.now() > this.deadline) throw new Stop();
  }

  /** Negamax with alpha-beta: the score of the position for the side to move, `depth` moves deep. */
  search(depth, alpha, beta, ply) {
    this.tick();
    const pos = this.pos;
    const inCheck = pos.inCheck();
    if (depth <= 0 && !inCheck) return this.quiesce(alpha, beta, ply);
    if (depth <= 0) depth = 1; // in check at the horizon: look one more move (it might be mate)
    if (ply > 60) return evaluate(pos);

    const killers = (this.killers[ply] ??= []);
    let legal = 0;
    let best = -INF;
    for (const m of order(pos.moves(), killers)) {
      if (!pos.make(m)) continue;
      legal++;
      const score = -this.search(depth - 1, -beta, -alpha, ply + 1);
      pos.unmake(m);
      if (score > best) best = score;
      if (score > alpha) alpha = score;
      if (alpha >= beta) {
        if (!m.captured && !same(m, killers[0])) {
          killers[1] = killers[0];
          killers[0] = m;
        }
        break; // a refutation: the rest can't change anything
      }
    }
    // No legal move: checkmate (the sooner, the worse) or stalemate (a draw).
    if (legal === 0) return inCheck ? -MATE + ply : 0;
    return best;
  }

  /** Captures only, until the position is quiet ("stand pat": a side may also choose not to capture). */
  quiesce(alpha, beta, ply) {
    this.tick();
    const pos = this.pos;
    const standPat = evaluate(pos);
    if (standPat >= beta) return standPat;
    if (standPat > alpha) alpha = standPat;
    if (ply > 60) return standPat;
    for (const m of order(pos.moves(true))) {
      if (!pos.make(m)) continue;
      const score = -this.quiesce(-beta, -alpha, ply + 1);
      pos.unmake(m);
      if (score >= beta) return score;
      if (score > alpha) alpha = score;
    }
    return alpha;
  }

  /**
   * Score every move at the root, `depth` deep. To choose fairly among
   * near-equal moves we need the real score of each one that might be within
   * `margin` of the best - but not of the clearly worse ones. So each move is
   * searched with alpha = (best so far - margin): a move that can't beat that
   * fails low fast, and its score is only "at most this" (exact: false).
   */
  root(moves, depth, margin) {
    let best = -INF;
    const results = [];
    for (const m of moves) {
      const floor = best === -INF ? -INF : best - margin;
      let score = 0; // a position the game has had before: a draw is in sight
      if (!m.repeats) {
        this.pos.make(m);
        score = -this.search(depth - 1, -INF, -floor, 1);
        this.pos.unmake(m);
      }
      results.push({ move: m, score, exact: m.repeats || score > floor });
      if (score > best) best = score;
    }
    return results;
  }
}

// ------------------------------------------------------------------ choosing a move

/**
 * How each level plays. depth: how many moves ahead at most; margin: it picks
 * at random among the moves within this many points of its best (a little
 * variety, or - for Easy - a little carelessness); timeMs: thinking time at most.
 */
export const LEVELS = {
  easy: { depth: 2, margin: 150, timeMs: 1000 },
  medium: { depth: 3, margin: 15, timeMs: 2500 },
  hard: { depth: 64, margin: 15, timeMs: 1500 },
};

/**
 * The computer's move for the position `fen`.
 *
 * @param {string} fen
 * @param {object} [o]
 * @param {'easy'|'medium'|'hard'} [o.level]
 * @param {() => number} [o.random]  0 <= x < 1 (tests pass a seeded one)
 * @param {number} [o.timeLimitMs]   overrides the level's thinking time
 * @param {() => number} [o.now]     a clock in ms
 * @param {string[]} [o.history]     FENs of the game's earlier positions. The search can't see the
 *   game's past, so on its own it might go round in circles while winning - and a position
 *   seen three times is a draw. So a move back into one of these counts as a draw (score 0).
 * @returns {{ from: string, to: string, promotion: string|null, score: number, depth: number, nodes: number } | null}
 *   null if there is no move (the game is over)
 */
export function chooseMove(fen, { level = 'medium', random = Math.random, timeLimitMs, now = () => Date.now(), history = [] } = {}) {
  const settings = LEVELS[level] ?? LEVELS.medium;
  const pos = new Position(fen);
  let moves = order(pos.legal());
  if (moves.length === 0) return null;
  const seen = new Set(history.map((f) => f.trim().split(/\s+/).slice(0, 4).join(' ')));
  for (const m of moves) {
    pos.make(m);
    m.repeats = seen.has(pos.key());
    pos.unmake(m);
  }

  const searcher = new Searcher(pos, now() + (timeLimitMs ?? settings.timeMs), now);
  let done = null; // the results of the deepest search that finished
  let depth = 0;
  try {
    for (let d = 1; d <= settings.depth; d++) {
      const results = searcher.root(moves, d, settings.margin);
      done = results;
      depth = d;
      // Next time, try the best moves first.
      moves = results.slice().sort((a, b) => b.score - a.score).map((r) => r.move);
      if (results.some((r) => r.score > MATE - 100)) break; // a mate is found: no need to look deeper
    }
  } catch (err) {
    if (!(err instanceof Stop)) throw err;
    // Time is up: keep the last search that finished. (Depth 1 nearly always does;
    // if not even that, take the first move in order - a capture if there is one.)
    // (The board is left in the middle of a line: fine, it is thrown away.)
  }
  if (!done) {
    const m = moves[0];
    return { from: name(m.from), to: name(m.to), promotion: m.promotion ? LETTERS[m.promotion] : null, score: 0, depth: 0, nodes: searcher.nodes };
  }

  const best = Math.max(...done.map((r) => r.score));
  const candidates = done.filter((r) => r.exact && r.score >= best - settings.margin);
  const pick = candidates[Math.min(candidates.length - 1, Math.floor(random() * candidates.length))] ?? done[0];
  const m = pick.move;
  return {
    from: name(m.from),
    to: name(m.to),
    promotion: m.promotion ? LETTERS[m.promotion] : null,
    score: pick.score,
    depth,
    nodes: searcher.nodes,
  };
}
