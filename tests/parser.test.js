import { describe, it, expect } from 'vitest';
import { Chess } from 'chess.js';
import { parseCommand, pickOption } from '../src/voice/parser.js';

// Positions (FEN). White is to move in all of them.
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const QUEEN_D3 = '7k/8/8/8/8/3Q4/8/K7 w - - 0 1'; // a queen that can reach e4
const QUEEN_TAKES = '7k/8/8/8/4p3/3Q4/8/K7 w - - 0 1'; // ...and a pawn on e4 to take
const TWO_QUEENS = '7k/8/8/8/8/3Q4/4Q3/K7 w - - 0 1'; // queens on d3 and e2 can both reach e4
const ROOKS = 'k6r/8/8/8/8/8/8/K6R w - - 0 1'; // Rh1 can take the rook on h8
const ROOK_A1 = 'k7/8/8/8/8/8/8/R3K3 w - - 0 1';
const TWO_ROOKS = 'k7/8/8/8/8/8/8/R4RK1 w - - 0 1'; // Ra1 and Rf1 can both reach d1
const KNIGHT_D4 = 'k7/8/2p5/8/3N4/8/8/K7 w - - 0 1'; // Nd4 can take on c6
const TWO_KNIGHTS = 'rnbqkbnr/pppppppp/8/8/8/5N2/PPP1PPPP/RNBQKB1R w KQkq - 0 1'; // Nb1 and Nf3 can both reach d2
const CASTLING = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1'; // both castles allowed
const PROMOTION = '7k/4P3/8/8/8/8/8/4K3 w - - 0 1'; // the e7 pawn can promote on e8
const EN_PASSANT = 'k7/8/8/3pP3/8/8/8/K7 w - d6 0 1'; // exd6 en passant
const BISHOP_OR_PAWN = 'k7/8/8/8/2p5/1P6/8/K4B2 w - - 0 1'; // Bf1 and the b3 pawn can both take on c4

/** What the parser gets from the game: the legal moves, whose turn it is, and the board. */
function context(fen) {
  const chess = new Chess(fen);
  return {
    moves: chess.moves({ verbose: true }),
    turn: chess.turn(),
    pieceAt: (square) => chess.get(square) ?? null,
    inCheck: chess.inCheck(),
  };
}
const parse = (text, fen) => parseCommand(text, context(fen));
/** The SAN of the move the parser picked (or the result type, if it didn't pick one). */
const sanOf = (text, fen) => {
  const result = parse(text, fen);
  return result.type === 'move' ? result.move.san : result.type;
};
const labels = (result) => result.options.map((o) => o.label);

describe('parser: the commands from the spec', () => {
  it.each([
    ['queen to e4', QUEEN_D3, 'Qe4'],
    ['queen 2 e4', QUEEN_D3, 'Qe4'],
    ['night to f3', START, 'Nf3'],
    ['knight b1 to c3', START, 'Nc3'],
    ['rook takes h8', ROOKS, 'Rxh8+'],
    ['e4', START, 'e4'],
    ['castle kingside', CASTLING, 'O-O'],
    ['e8 queen', PROMOTION, 'e8=Q+'],
    ['Qe4', QUEEN_D3, 'Qe4'],
    ['knight takes c6', KNIGHT_D4, 'Nxc6'],
  ])('"%s"', (text, fen, san) => {
    expect(sanOf(text, fen)).toBe(san);
  });
});

describe('parser: chess notation typed in the box', () => {
  it.each([
    ['Nf3', START, 'Nf3'],
    ['nf3', START, 'Nf3'], // lower case is fine
    ['Ng1f3', START, 'Nf3'],
    ['g1f3', START, 'Nf3'],
    ['e2e4', START, 'e4'],
    ['e2-e4', START, 'e4'],
    ['e2 to e4', START, 'e4'],
    ['from g1 to f3', START, 'Nf3'],
    ['O-O', CASTLING, 'O-O'],
    ['0-0-0', CASTLING, 'O-O-O'],
    ['e8=Q', PROMOTION, 'e8=Q+'],
    ['e8Q', PROMOTION, 'e8=Q+'],
    ['e7e8n', PROMOTION, 'e8=N'],
    ['exd6', EN_PASSANT, 'exd6'],
    ['Bc4', BISHOP_OR_PAWN, 'Bxc4'], // capital B = bishop
    ['Rxh8+', ROOKS, 'Rxh8+'],
  ])('"%s"', (text, fen, san) => {
    expect(sanOf(text, fen)).toBe(san);
  });
});

describe('parser: plain English and speech mistakes', () => {
  it.each([
    ['Night 2 F3.', START, 'Nf3'],
    ['knight too f3', START, 'Nf3'],
    ['knight two f3', START, 'Nf3'],
    ['knight to eff three', START, 'Nf3'],
    ['horse to f3', START, 'Nf3'],
    ['pawn to see four', START, 'c4'],
    ['see for', START, 'c4'],
    ['be three', START, 'b3'],
    ['e for', START, 'e4'],
    ['pawn e two to e four', START, 'e4'],
    ['rock to d1', ROOK_A1, 'Rd1'],
    ['rook takes age 8', ROOKS, 'Rxh8+'],
    ['move the queen to e4 please', QUEEN_D3, 'Qe4'],
    ['white queen to e4', QUEEN_D3, 'Qe4'],
    ['queen takes pawn on e4', QUEEN_TAKES, 'Qxe4'],
    ['queen takes pawn', QUEEN_TAKES, 'Qxe4'],
    ['take the pawn with the queen', QUEEN_TAKES, 'Qxe4'],
    ['e takes d6', EN_PASSANT, 'exd6'],
    ['pawn takes pawn', EN_PASSANT, 'exd6'],
    ['pawn to e8 queen', PROMOTION, 'e8=Q+'],
    ['e8 becomes a knight', PROMOTION, 'e8=N'],
    ['promote to queen', PROMOTION, 'e8=Q+'],
    ['castle queen side', CASTLING, 'O-O-O'],
    ['short castle', CASTLING, 'O-O'],
    ['castles long', CASTLING, 'O-O-O'],
    ['king to g1', CASTLING, 'O-O'],
    ['rook a to d1', TWO_ROOKS, 'Rad1'], // the a-file rook
  ])('"%s"', (text, fen, san) => {
    expect(sanOf(text, fen)).toBe(san);
  });
});

describe('parser: when more than one move fits, it asks', () => {
  it('two knights can go to d2: which knight?', () => {
    const result = parse('knight to d2', TWO_KNIGHTS);
    expect(result.type).toBe('choose');
    expect(result.question).toMatch(/knight/i);
    expect(labels(result)).toEqual(['Knight on b1', 'Knight on f3']);
    expect(result.options.map((o) => o.moves.map((m) => m.san))).toEqual([['Nbd2'], ['Nfd2']]);
  });

  it('"2" between a piece and a square is always "to" - so it asks, instead of picking the queen on rank 2', () => {
    const result = parse('queen 2 e4', TWO_QUEENS);
    expect(result.type).toBe('choose');
    expect(labels(result)).toEqual(['Queen on d3', 'Queen on e2']);
  });

  it('"a rook" is just "a rook" - it asks which one', () => {
    const result = parse('a rook to d1', TWO_ROOKS);
    expect(result.type).toBe('choose');
    expect(labels(result)).toEqual(['Rook on a1', 'Rook on f1']);
  });

  it('a pawn reaching the last row without a piece named: which piece should it become?', () => {
    const result = parse('e8', PROMOTION);
    expect(result.type).toBe('choose');
    expect(labels(result)).toEqual(['Queen', 'Rook', 'Bishop', 'Knight']);
    expect(result.options[3].moves.map((m) => m.san)).toEqual(['e8=N']);
  });

  it('"castle" when both sides are possible: which side?', () => {
    const result = parse('castle', CASTLING);
    expect(result.type).toBe('choose');
    expect(labels(result)).toEqual(['Kingside', 'Queenside']);
  });

  it('lower-case "bc4" could be the bishop or the b-pawn: it asks', () => {
    const result = parse('bc4', BISHOP_OR_PAWN);
    expect(result.type).toBe('choose');
    expect(labels(result)).toEqual(['Pawn on b3', 'Bishop on f1']);
  });
});

describe('parser: answering its question', () => {
  it('a square, or "the one on ..." picks the piece', () => {
    const { options } = parse('knight to d2', TWO_KNIGHTS);
    expect(pickOption('b1', options).moves[0].san).toBe('Nbd2');
    expect(pickOption('the one on f3', options).moves[0].san).toBe('Nfd2');
  });

  it('a piece name picks the promotion; a side picks the castle', () => {
    const promotion = parse('e8', PROMOTION).options;
    expect(pickOption('queen', promotion).moves[0].san).toBe('e8=Q+');
    expect(pickOption('a knight', promotion).moves[0].san).toBe('e8=N');
    const castles = parse('castle', CASTLING).options;
    expect(pickOption('kingside', castles).moves[0].san).toBe('O-O');
    expect(pickOption('short', castles).moves[0].san).toBe('O-O');
    expect(pickOption('O-O-O', castles).moves[0].san).toBe('O-O-O');
  });

  it('an answer that fits both choices, or neither, picks nothing', () => {
    const { options } = parse('knight to d2', TWO_KNIGHTS);
    expect(pickOption('knight', options)).toBeNull();
    expect(pickOption('hello', options)).toBeNull();
    expect(pickOption('h8', options)).toBeNull();
  });
});

describe('parser: friendly "can\'t do that"', () => {
  it.each([
    ['queen to e4', START, [/queen/, /e4/]],
    ['e5', START, [/pawn/, /e5/]],
    ['knight b1 to b3', START, [/knight/, /b1/, /b3/]],
    ['knight e4 to f6', START, [/e4/]],
    ['takes e5', START, [/nothing to take/i, /e5/]],
    ['castle kingside', START, [/castle/]],
    ['queen to e4', ROOK_A1, [/no queen/i]],
    ['black knight to f6', START, [/White's turn/]],
  ])('"%s"', (text, fen, patterns) => {
    const result = parse(text, fen);
    expect(result.type).toBe('cant');
    for (const pattern of patterns) expect(result.message).toMatch(pattern);
  });

  it('mentions the check when the king is in check', () => {
    const inCheck = 'k7/8/8/8/8/8/r7/K7 w - - 0 1'; // the rook on a2 checks the king on a1
    const result = parse('king to b2', inCheck); // b2 is attacked by the rook too
    expect(result.type).toBe('cant');
    expect(result.message).toMatch(/check/i);
  });
});

describe('parser: things that are not moves', () => {
  it.each(['', '   ', 'hello there', 'make me a sandwich', 'queen', 'undo'])('"%s"', (text) => {
    const result = parse(text, START);
    expect(result.type).toBe('unknown');
    expect(result.message).toMatch(/knight to f3/); // with an example to copy
  });
});
