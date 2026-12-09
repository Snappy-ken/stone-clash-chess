import { PIECE_NAMES, COLOR_NAMES } from '../game/GameController.js';

/*
 * The command parser: turns what you typed or said into ONE of the legal moves.
 *
 * It never decides what is legal - chess.js has already done that. The parser
 * only has to work out which of the legal moves you meant. That is what makes
 * it forgiving: it may guess freely at what the words mean, because every
 * guess is checked against the real list of legal moves.
 *
 * Four steps, one function each:
 *
 *   1. tokenize      "Night 2 F3!"  ->  night | 2 | f3
 *                    (punctuation out, O-O -> "castle kingside", ...)
 *   2. meaningsOf    each word -> what it could mean:
 *                    night -> a knight,  f3 -> a square,  2 -> "to" (here).
 *                    Some words could mean two things - "be" is the letter b
 *                    right before a number, otherwise just "be" - so a word
 *                    gets a LIST of possible meanings.
 *   3. interpret     one meaning per word (a "reading") -> a pattern such as
 *                    { piece: 'n', to: 'f3' }, or null if the reading makes no sense.
 *                    Every combination of meanings is one reading; we try them all.
 *   4. fits          which legal moves match a pattern?
 *
 * Then parseCommand() decides: exactly one move fits -> that's the move.
 * Several fit -> ask which one. None -> explain why not, in plain English.
 *
 * It is a PURE function: text + the game's legal moves in, an answer out. No
 * DOM, no game state of its own - which is why it is easy to test.
 */

const FILES = 'abcdefgh';
const SQUARE = /^[a-h][1-8]$/;
const DIGIT = /^[1-8]$/;
const PROMOTION_ORDER = 'qrbn'; // how promotion choices are listed: Queen, Rook, Bishop, Knight

const NOT_UNDERSTOOD = 'Sorry, I didn\'t understand that. Try "knight to f3", "Nf3" or "castle kingside".';
const TOO_MANY = 'Lots of moves fit that. Say which piece and where, like "knight to f3".';
const MAX_OPTIONS = 8; // more choices than this would not fit as buttons
const MAX_READINGS = 256; // a safety limit: a normal command has fewer than 20

// ---------------------------------------------------------------- the words we know

/** Piece names - and what speech recognition tends to make of them. */
const PIECE_WORDS = new Map([
  ...['pawn', 'pawns', 'pon', 'pond', 'porn', 'palm', 'prawn'].map((w) => [w, 'p']),
  ...['knight', 'knights', 'night', 'nights', 'nite', 'horse', 'horsey'].map((w) => [w, 'n']),
  ...['bishop', 'bishops'].map((w) => [w, 'b']),
  ...['rook', 'rooks', 'rock', 'rocks', 'ruck', 'brook'].map((w) => [w, 'r']),
  ...['queen', 'queens'].map((w) => [w, 'q']),
  ...['king', 'kings'].map((w) => [w, 'k']),
]);

/** Numbers said as words (rank numbers), including sound-alikes: "for" -> 4. */
const RANK_WORDS = new Map([
  ...['one', 'won'].map((w) => [w, '1']),
  ...['three', 'tree', 'free'].map((w) => [w, '3']),
  ...['four', 'for', 'fore'].map((w) => [w, '4']),
  ['five', '5'],
  ...['six', 'sex', 'sicks'].map((w) => [w, '6']),
  ['seven', '7'],
  ...['eight', 'ate'].map((w) => [w, '8']),
]);
// "to", "two", "too" and "2" sound the same - see meaningsOf().
const TWO_WORDS = new Set(['to', 'two', 'too', '2']);

/** Letters said as words: "see" -> c, "be" -> b. Only a letter right before a number ("see four" = c4). */
const FILE_SOUNDS = new Map([
  ['ay', 'a'], ['eh', 'a'], ['be', 'b'], ['bee', 'b'], ['see', 'c'], ['sea', 'c'], ['cee', 'c'],
  ['dee', 'd'], ['the', 'd'], ['ee', 'e'], ['ef', 'f'], ['eff', 'f'], ['gee', 'g'], ['jee', 'g'],
  ['aitch', 'h'], ['haitch', 'h'], ['age', 'h'],
]);

const TO = { t: 'to' };
const CAPTURE = { t: 'capture' };
const PROMOTE = { t: 'promote' };
const KEYWORDS = new Map([
  ...['take', 'takes', 'took', 'taking', 'capture', 'captures', 'captured', 'capturing', 'x', 'eat', 'eats', 'kill', 'kills'].map((w) => [w, CAPTURE]),
  ...['castle', 'castles', 'castled', 'castling'].map((w) => [w, { t: 'castle' }]),
  ...['kingside', 'short'].map((w) => [w, { t: 'side', side: 'k' }]),
  ...['queenside', 'long'].map((w) => [w, { t: 'side', side: 'q' }]),
  ...['promote', 'promotes', 'promoted', 'promoting', 'promotion', 'become', 'becomes', 'equals'].map((w) => [w, PROMOTE]),
  ['from', { t: 'from' }],
  ...['onto', 'into', 'toward', 'towards'].map((w) => [w, TO]),
  ...['with', 'using'].map((w) => [w, { t: 'with' }]),
  ...['white', 'whites'].map((w) => [w, { t: 'color', color: 'w' }]),
  ...['black', 'blacks'].map((w) => [w, { t: 'color', color: 'b' }]),
]);

const piece = (p) => ({ t: 'piece', piece: p });
const file = (f, sound = false) => ({ t: 'file', file: f, sound });
const rank = (r) => ({ t: 'rank', rank: r });
const isFileWord = (word) => (word.length === 1 && FILES.includes(word)) || FILE_SOUNDS.has(word);

// ---------------------------------------------------------------- 1. tokenize

/** Text -> words: [{ raw: 'Nf3', low: 'nf3' }, ...]. (raw keeps the capital B of a bishop in "Bc4".) */
function tokenize(text) {
  let s = String(text ?? '')
    .replace(/[‘’ʼ]/g, "'") // curly apostrophes
    .replace(/[‐-―−]/g, '-') // every kind of dash
    .replace(/×/g, 'x') // "e×d5"
    .replace(/\be\.p\.?/gi, ' '); // "e.p." (en passant) - the move says it already
  // Castling in chess notation, with the letter O or the number 0. Before the dashes go.
  s = s
    .replace(/(^|[^a-z0-9])[o0]-?[o0]-?[o0](?![a-z0-9])/gi, '$1 castle queenside ')
    .replace(/(^|[^a-z0-9])[o0]-?[o0](?![a-z0-9])/gi, '$1 castle kingside ');
  s = s
    .replace(/=/g, ' promote ') // e8=Q
    .replace(/'s\b/gi, '') // "king's side" -> "king side"
    .replace(/\b(king|queen)\s*-?\s*side\b/gi, '$1side') // "king side" -> "kingside"
    .replace(/[^a-z0-9\s-]/gi, ' ') // the rest of the punctuation: + # ! ? , .
    .replace(/-/g, ' '); // "e2-e4" -> "e2 e4"
  return s
    .split(/\s+/)
    .filter(Boolean)
    .map((raw) => ({ raw, low: raw.toLowerCase() }));
}

// ---------------------------------------------------------------- 2. meanings

/**
 * Everything word i could mean. Returns a list of alternatives; each
 * alternative is a list of meanings (usually one - but "Nf3" is two: a knight,
 * then a square). An empty alternative [] means "ignore this word".
 */
function meaningsOf(tokens, i) {
  const { raw, low } = tokens[i];
  const next = tokens[i + 1]?.low ?? '';

  if (SQUARE.test(low)) return [[{ t: 'square', square: low }]];

  if (TWO_WORDS.has(low)) {
    // The spec's rule: two / too / 2 between a piece and a square means "to"
    // ("queen 2 e4"). Right after a letter it is the number of a square ("e two" = e2).
    if (startsSquare(tokens, i + 1)) return [[TO]];
    if (i > 0 && isFileWord(tokens[i - 1].low)) return [[rank('2')], [TO]];
    return low === 'to' ? [[TO]] : [[rank('2')]];
  }
  if (DIGIT.test(low)) return [[rank(low)]];
  if (RANK_WORDS.has(low)) return [[rank(RANK_WORDS.get(low))]];
  if (PIECE_WORDS.has(low)) return [[piece(PIECE_WORDS.get(low))]];
  if (KEYWORDS.has(low)) return [[KEYWORDS.get(low)]];

  if (low.length === 1) {
    if (low === 'a') return PIECE_WORDS.has(next) ? [[]] : [[file('a')], []]; // "a knight": just the word "a"
    if (low === 'b') return [[file('b')], [piece('b')]]; // the b-file, or B for bishop
    if (FILES.includes(low)) return [[file(low)]];
    if ('nrqkp'.includes(low)) return [[piece(low)]]; // N R Q K P, as in chess notation
    return [[]];
  }
  if (FILE_SOUNDS.has(low)) return [[file(FILE_SOUNDS.get(low), true)], []];

  return gluedMeanings(raw) ?? [[]]; // a word we don't know is ignored ("please", "move", "my"...)
}

/** Does a square start at word j? ("f3", or a letter followed by a number: "f three", "eff 3") */
function startsSquare(tokens, j) {
  const word = tokens[j]?.low;
  if (!word) return false;
  if (SQUARE.test(word)) return true;
  const after = tokens[j + 1]?.low ?? '';
  return isFileWord(word) && (DIGIT.test(after) || RANK_WORDS.has(after) || after === 'two' || after === 'too');
}

// Chess notation written as one word: Nf3, Ng1f3, Nbd2, exd5, e2e4, e8q, Qh4xe1.
const WITH_PIECE = /^([kqrbnp])([a-h])?([1-8])?(x)?([a-h][1-8])([qrbn])?$/;
const WITHOUT_PIECE = /^([a-h])?([1-8])?(x)?([a-h][1-8])([qrbn])?$/;

function gluedMeanings(raw) {
  const low = raw.toLowerCase();
  const alternatives = [];
  const withPiece = WITH_PIECE.exec(low);
  if (withPiece) alternatives.push(spellOut(withPiece[1], withPiece.slice(2)));
  // A capital B is a bishop. A small b might be the b-file instead ("bxc4": the b-pawn takes).
  const withoutPiece = raw[0] === 'B' ? null : WITHOUT_PIECE.exec(low);
  if (withoutPiece) alternatives.push(spellOut(null, withoutPiece.slice(1)));
  return alternatives.length ? alternatives : null;
}

/** The parts of one chess-notation word, as separate meanings: Nbd2 -> knight, b-file, d2. */
function spellOut(pieceLetter, [fromFile, fromRank, takes, square, promotion]) {
  const meanings = [];
  if (pieceLetter) meanings.push(piece(pieceLetter));
  if (fromFile) meanings.push(file(fromFile));
  if (fromRank) meanings.push(rank(fromRank));
  if (takes) meanings.push(CAPTURE);
  meanings.push({ t: 'square', square });
  if (promotion) meanings.push(PROMOTE, piece(promotion));
  return meanings;
}

/** Every combination of the words' meanings ("readings"), the likeliest first. */
function readingsOf(tokens) {
  let readings = [[]];
  tokens.forEach((_, i) => {
    const alternatives = meaningsOf(tokens, i);
    const longer = [];
    for (const reading of readings) {
      for (const alternative of alternatives) {
        if (longer.length < MAX_READINGS) longer.push(reading.concat(alternative));
      }
    }
    readings = longer;
  });
  return readings;
}

// ---------------------------------------------------------------- 3. interpret

/**
 * One reading (a meaning per word, in order) -> a pattern describing the move:
 *   { color, piece, from, fromFile, fromRank, to, capture, target, promotion }
 *   or { castle: 'k' | 'q' | 'either', color }
 * Returns null when the reading doesn't make sense (two destinations, a
 * promotion to a king...): another reading of the same words may do better.
 */
function interpret(reading) {
  // Glue a letter and a number standing side by side into a square: "e" + "4" -> e4.
  const items = [];
  for (let i = 0; i < reading.length; i++) {
    const m = reading[i];
    if (m.t === 'file' && reading[i + 1]?.t === 'rank') {
      items.push({ t: 'square', square: m.file + reading[i + 1].rank });
      i++;
    } else if (m.t === 'file' && m.sound) {
      return null; // "see", "the", "be"... are only letters right before a number
    } else {
      items.push(m);
    }
  }

  const c = {
    color: null, piece: null, from: null, fromFile: null, fromRank: null,
    to: null, capture: false, target: null, promotion: null, castle: false, side: null,
  };
  let waiting = null; // a word waiting for what comes after it: 'from', 'promote' or 'with'

  for (const m of items) {
    switch (m.t) {
      case 'square':
        if (waiting === 'from') {
          if (c.from || c.fromFile || c.fromRank) return null;
          c.from = m.square;
          waiting = null;
        } else if (!c.to) {
          c.to = m.square;
        } else if (!c.from && !c.fromFile && !c.fromRank) {
          // A second square: so the first one was where the piece starts ("b1 to c3").
          c.from = c.to;
          c.to = m.square;
        } else {
          return null;
        }
        break;
      case 'file': // a letter on its own: the file the piece comes from ("knight b to d2", "e takes d5")
        if (c.to || c.from || c.fromFile) return null;
        c.fromFile = m.file;
        if (waiting === 'from') waiting = null;
        break;
      case 'rank': // a number on its own: the rank it comes from ("rook 1 to a3")
        if (c.to || c.from || c.fromRank) return null;
        c.fromRank = m.rank;
        if (waiting === 'from') waiting = null;
        break;
      case 'piece':
        if (waiting === 'with') {
          // "take the pawn with THE QUEEN"
          if (c.piece) return null;
          c.piece = m.piece;
          waiting = null;
        } else if (waiting === 'promote' || c.to) {
          // "e8 QUEEN", "promote to QUEEN"
          if (c.promotion || !PROMOTION_ORDER.includes(m.piece)) return null;
          c.promotion = m.piece;
          waiting = null;
        } else if (c.capture) {
          // "queen takes PAWN"
          if (c.target) return null;
          c.target = m.piece;
        } else {
          // "KNIGHT to f3"
          if (c.piece) return null;
          c.piece = m.piece;
        }
        break;
      case 'capture':
        c.capture = true;
        break;
      case 'castle':
        c.castle = true;
        break;
      case 'side':
        if (c.side && c.side !== m.side) return null;
        c.side = m.side;
        break;
      case 'color':
        if (c.color && c.color !== m.color) return null;
        c.color = m.color;
        break;
      case 'from':
      case 'promote':
      case 'with':
        waiting = m.t;
        break;
      default:
        break; // 'to' just joins the other words: nothing to remember
    }
  }

  if (c.castle || c.side) {
    // Castling: nothing else may be mixed in, except the king itself ("king castles kingside").
    if (c.to || c.from || c.fromFile || c.fromRank || c.capture || c.target || c.promotion) return null;
    if (c.piece && c.piece !== 'k') return null;
    return { castle: c.side ?? 'either', color: c.color };
  }
  if (!c.to && !c.capture && !c.target && !c.promotion) return null; // no idea where: "queen" on its own

  if (!c.piece && !c.from) {
    // As in chess notation, a move with no piece named is a pawn move ("e4", "exd5").
    // Except "takes d5" on its own: that could be any piece.
    const anyPiece = c.capture && !c.fromFile && !c.fromRank && !c.promotion;
    c.piece = anyPiece ? null : 'p';
  }
  delete c.castle;
  delete c.side;
  return c;
}

// ---------------------------------------------------------------- 4. matching

/** Does this legal move (a chess.js verbose move) match the pattern? */
function fits(move, p) {
  if (p.castle) {
    // chess.js marks castling with the flag 'k' (kingside) or 'q' (queenside).
    return p.castle === 'either' ? /[kq]/.test(move.flags) : move.flags.includes(p.castle);
  }
  if (p.piece && move.piece !== p.piece) return false;
  if (p.from && move.from !== p.from) return false;
  if (p.fromFile && move.from[0] !== p.fromFile) return false;
  if (p.fromRank && move.from[1] !== p.fromRank) return false;
  if (p.to && move.to !== p.to) return false;
  if ((p.capture || p.target) && !move.captured) return false;
  if (p.target && move.captured !== p.target) return false;
  if (p.promotion && move.promotion !== p.promotion) return false;
  return true;
}

const keyOf = (move) => move.lan ?? `${move.from}${move.to}${move.promotion ?? ''}`;
function distinct(moves) {
  const seen = new Map();
  for (const move of moves) if (!seen.has(keyOf(move))) seen.set(keyOf(move), move);
  return [...seen.values()];
}

// ---------------------------------------------------------------- the answer

/**
 * @param {string} text  what was typed or said
 * @param {object} context
 * @param {object[]} context.moves   the legal moves (chess.js verbose moves: controller.legalMoves())
 * @param {'w'|'b'} [context.turn]   whose turn it is
 * @param {(square: string) => ({ type, color } | null)} [context.pieceAt]  the board (for "why not" messages)
 * @param {boolean} [context.inCheck]
 * @returns {{ type: 'move', move }
 *   | { type: 'choose', question: string, options: { label: string, moves: object[] }[] }
 *   | { type: 'cant', message: string }      understood, but no legal move fits
 *   | { type: 'unknown', message: string }}  not a move at all
 */
export function parseCommand(text, context = {}) {
  const moves = context.moves ?? [];
  const turn = context.turn ?? moves[0]?.color ?? 'w';

  // Every sensible reading of the words, each one once.
  const patterns = [];
  const seen = new Set();
  for (const reading of readingsOf(tokenize(text))) {
    const pattern = interpret(reading);
    const key = JSON.stringify(pattern);
    if (pattern && !seen.has(key)) {
      seen.add(key);
      patterns.push(pattern);
    }
  }
  if (!patterns.length) return { type: 'unknown', message: NOT_UNDERSTOOD };

  const matches = patterns.map((p) => (p.color && p.color !== turn ? [] : moves.filter((m) => fits(m, p))));

  // A reading that fits exactly ONE move wins ("rook a to d1": the a-file rook).
  // If different readings point at different single moves, ask which.
  const singles = distinct(matches.filter((list) => list.length === 1).flat());
  if (singles.length === 1) return { type: 'move', move: singles[0] };
  if (singles.length > 1) return questionFor(singles);

  const several = distinct(matches.filter((list) => list.length > 1).flat());
  if (several.length) return questionFor(several);

  return { type: 'cant', message: explain(patterns[0], { ...context, turn }) };
}

/**
 * Several moves fit: what should we ask? The first thing that differs between
 * them: which side to castle, which piece, which square, or which promotion.
 * Each option keeps all of its moves - a pawn chosen here may still need its
 * promotion piece, which is the next question.
 */
export function questionFor(moves) {
  const nameOf = (type) => PIECE_NAMES[type];
  const Name = (type) => nameOf(type)[0].toUpperCase() + nameOf(type).slice(1);
  const differ = (key) => new Set(moves.map(key)).size > 1;
  const sorted = [...moves].sort(
    (a, b) =>
      a.from.localeCompare(b.from) ||
      a.to.localeCompare(b.to) ||
      PROMOTION_ORDER.indexOf(a.promotion) - PROMOTION_ORDER.indexOf(b.promotion),
  );

  let question;
  let groupKey;
  let label;
  if (moves.every((m) => /[kq]/.test(m.flags))) {
    question = 'Castle on which side?';
    sorted.sort((a, b) => (a.flags.includes('k') ? -1 : 0) - (b.flags.includes('k') ? -1 : 0)); // kingside first
    groupKey = (m) => m.flags;
    label = (m) => (m.flags.includes('k') ? 'Kingside' : 'Queenside');
  } else if (differ((m) => m.from)) {
    question = differ((m) => m.piece) ? 'Which piece?' : `Which ${nameOf(moves[0].piece)}?`;
    const sameTarget = !differ((m) => m.to);
    groupKey = (m) => (sameTarget ? m.from : m.from + m.to);
    label = (m) => (sameTarget ? `${Name(m.piece)} on ${m.from}` : `${Name(m.piece)} ${m.from} ${m.captured ? 'takes' : 'to'} ${m.to}`);
  } else if (differ((m) => m.to)) {
    question = `Where should the ${nameOf(moves[0].piece)} on ${moves[0].from} go?`;
    groupKey = (m) => m.to;
    label = (m) => (m.captured ? `Take the ${nameOf(m.captured)} on ${m.to}` : `To ${m.to}`);
  } else {
    question = 'Which piece should the pawn become?';
    groupKey = (m) => m.promotion;
    label = (m) => Name(m.promotion);
  }

  const groups = new Map();
  for (const move of sorted) {
    const key = groupKey(move);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(move);
  }
  if (groups.size > MAX_OPTIONS) return { type: 'cant', message: TOO_MANY };
  return {
    type: 'choose',
    question,
    options: [...groups.values()].map((group) => ({ label: label(group[0]), moves: group })),
  };
}

/**
 * The answer to a question from questionFor(): "b1", "the one on f3",
 * "queen", "kingside". Returns the option it picks - or null if it fits none
 * or more than one (then it is probably a new command instead).
 */
export function pickOption(text, options) {
  const wanted = { squares: [], files: [], pieces: [], sides: [] };
  const tokens = tokenize(text);
  for (let i = 0; i < tokens.length; i++) {
    const word = tokens[i].low;
    const next = tokens[i + 1]?.low ?? '';
    if (SQUARE.test(word)) wanted.squares.push(word);
    else if (word.length === 1 && FILES.includes(word) && DIGIT.test(next)) {
      wanted.squares.push(word + next);
      i++;
    } else if (word.length === 1 && FILES.includes(word) && word !== 'a') wanted.files.push(word); // ("a" is just "a")
    else if (PIECE_WORDS.has(word)) wanted.pieces.push(PIECE_WORDS.get(word));
    else if (KEYWORDS.get(word)?.t === 'side') wanted.sides.push(KEYWORDS.get(word).side);
  }
  if (!Object.values(wanted).some((list) => list.length)) return null;

  const fitting = options.filter(({ moves }) => {
    const some = (test) => moves.some(test);
    return (
      wanted.squares.every((sq) => some((m) => m.from === sq || m.to === sq)) &&
      wanted.files.every((f) => some((m) => m.from[0] === f)) &&
      wanted.pieces.every((p) => some((m) => m.piece === p || m.promotion === p)) &&
      wanted.sides.every((s) => some((m) => m.flags.includes(s)))
    );
  });
  return fitting.length === 1 ? fitting[0] : null;
}

// ---------------------------------------------------------------- "can't do that"

const ALL_SQUARES = [...FILES].flatMap((f) => [1, 2, 3, 4, 5, 6, 7, 8].map((r) => f + r));

/** Why no legal move fits the pattern - in plain English. */
function explain(p, { turn, pieceAt = () => null, inCheck = false }) {
  const side = COLOR_NAMES[turn];
  const name = (type) => PIECE_NAMES[type];
  const check = inCheck ? ' Your king is in check!' : '';

  if (p.color && p.color !== turn) return `It's ${side}'s turn.`;
  if (p.castle) {
    const which = { k: ' kingside', q: ' queenside', either: '' }[p.castle];
    return `${side} can't castle${which} right now.${check}`;
  }
  if (p.from) {
    const there = pieceAt(p.from);
    if (!there || there.color !== turn) return `There's no ${side.toLowerCase()} piece on ${p.from}.`;
    return `The ${name(there.type)} on ${p.from} can't ${p.to ? `go to ${p.to}` : 'do that'} right now.${check}`;
  }
  if (p.to && (p.capture || p.target)) {
    const victim = pieceAt(p.to);
    if (!victim) return `There's nothing to take on ${p.to}.`;
    if (victim.color === turn) return `You can't take your own ${name(victim.type)} on ${p.to}.`;
    if (p.target && victim.type !== p.target) return `That's a ${name(victim.type)} on ${p.to}, not a ${name(p.target)}.`;
  }
  if (p.piece && !ALL_SQUARES.some((sq) => pieceAt(sq)?.type === p.piece && pieceAt(sq)?.color === turn)) {
    return `${side} has no ${name(p.piece)} left.`;
  }

  let action = 'do that';
  if (p.to) action = p.capture || p.target ? `take on ${p.to}` : `go to ${p.to}`;
  else if (p.target) action = `take a ${name(p.target)}`;
  else if (p.capture) action = 'take anything';
  else if (p.promotion) action = 'promote';
  const who = p.piece === 'k' ? "The king can't" : `No ${p.piece ? name(p.piece) : 'piece'} can`;
  return `${who} ${action} right now.${check}`;
}
