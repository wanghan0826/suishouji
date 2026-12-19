import {describePlay, byRank} from '../public/landlord-shapes.js';
export {rankOf, classify, beats, describePlay} from '../public/landlord-shapes.js';

// Build legal shapes by rank, using low spare cards for attachments. This also
// finds responses without enumerating every subset of a twenty-card hand.
export function legalMoves(hand, previous = null) {
  const groups = byRank(hand);
  const moves = [];
  const seen = new Set();
  function add(cards) {
    const key = [...cards].sort((a,b) => a-b).join(',');
    if (seen.has(key)) return;
    seen.add(key);
    const shape = describePlay(cards, previous);
    if (shape) moves.push({cards, shape});
  }
  function attach(core, excluded, count, pairs) {
    const spare = groups.map((cards, rank) => ({cards, rank}))
      .filter(({cards, rank}) => !excluded.includes(rank) && cards.length >= (pairs ? 2 : 1))
      .sort((a,b) => a.cards.length - b.cards.length || a.rank - b.rank);
    if (pairs) {
      if (spare.length >= count) add([...core, ...spare.slice(0,count).flatMap(({cards}) => cards.slice(0,2))]);
      return;
    }
    // If both jokers would be used, try each individually with other ranks.
    for (const omit of [null, 13, 14]) {
      const wings = spare.filter(({rank}) => rank !== omit).flatMap(({cards}) => cards).slice(0,count);
      if (wings.length === count) add([...core, ...wings]);
    }
  }
  for (const [rank, cards] of groups.entries()) {
    for (let n = 1; n <= cards.length; n++) add(cards.slice(0,n));
    if (cards.length >= 3) {
      attach(cards.slice(0,3), [rank], 1, false);
      attach(cards.slice(0,3), [rank], 1, true);
    }
    if (cards.length === 4) {
      attach(cards, [rank], 2, false);
      attach(cards, [rank], 2, true);
    }
  }
  if (groups[13].length && groups[14].length) add([52,53]);
  for (const [copies, minimum] of [[1,5],[2,3],[3,2]]) {
    for (let start = 0; start < 12; start++) {
      const ranks = [];
      const core = [];
      for (let rank = start; rank < 12 && groups[rank].length >= copies; rank++) {
        ranks.push(rank);
        core.push(...groups[rank].slice(0,copies));
        if (ranks.length < minimum) continue;
        add([...core]);
        if (copies === 3) {
          attach(core, ranks, ranks.length, false);
          attach(core, ranks, ranks.length, true);
        }
      }
    }
  }
  const explosive = move => Number(['bomb','rocket'].includes(move.shape.kind));
  return moves.sort((a,b) => Number(b.cards.length === hand.length) - Number(a.cards.length === hand.length) ||
    explosive(a) - explosive(b) || b.cards.length - a.cards.length || a.shape.high - b.shape.high);
}
