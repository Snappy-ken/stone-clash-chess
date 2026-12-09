/*
 * The brain's own thread (a Web Worker). Searching for a move keeps the
 * computer busy for up to a couple of seconds; on the page's own thread that
 * would freeze the 3D view, the buttons and everything else. In a worker it
 * runs alongside, and the page just gets a message when the move is ready.
 *
 *   page -> worker: { id, fen, level, history }
 *   worker -> page: { id, move }     (move: { from, to, promotion, ... } or null)
 */
import { chooseMove } from './engine.js';

self.onmessage = ({ data: { id, fen, level, history } }) => {
  const move = chooseMove(fen, { level, history });
  self.postMessage({ id, move });
};
