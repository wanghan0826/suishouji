// Cards 0–51 are ranks 3 through 2 (four suits each). 52 and 53 are jokers.
export const rankOf = card => Math.floor(card / 4) + (card === 53 ? 1 : 0);
const validCard = card => Number.isInteger(card) && card >= 0 && card <= 53;

export function byRank(cards) {
  const ranks = Array.from({length: 15}, () => []);
  for (const card of cards) ranks[rankOf(card)].push(card);
  return ranks;
}

export function classify(cards) {
  if (!Array.isArray(cards) || !cards.length || cards.length > 20 ||
      !cards.every(validCard) || new Set(cards).size !== cards.length) return [];
  const ranks = byRank(cards);
  const used = ranks.map((group, rank) => group.length ? rank : -1).filter(rank => rank >= 0);
  const size = cards.length;
  const shapes = [];
  const add = (kind, high, length = 1) => shapes.push({kind, high, length, size});
  const high = used.at(-1);
  if (used.length === 1) {
    add(['','single','pair','triple','bomb'][size], high);
    return shapes;
  }
  if (size === 2 && high === 14 && used[0] === 13) {
    add('rocket', high);
    return shapes;
  }
  const consecutive = high < 12 && high - used[0] + 1 === used.length;
  if (consecutive && used.length >= 5 && used.length === size) add('straight', high, size);
  if (consecutive && used.length >= 3 && used.every(r => ranks[r].length === 2)) add('pairs', high, used.length);

  const triple = used.find(r => ranks[r].length === 3);
  if (used.length === 2 && triple !== undefined) {
    if (size === 4) add('tripleSingle', triple);
    if (size === 5) add('triplePair', triple);
  }
  const quad = used.find(r => ranks[r].length === 4);
  if (quad !== undefined) {
    const wings = used.filter(r => r !== quad);
    if (size === 6) add('fourSingles', quad);
    if (size === 8 && wings.length === 2 && wings.every(r => ranks[r].length === 2)) add('fourPairs', quad);
  }

  for (const [kind, divisor] of [['plane',3],['planeSingles',4],['planePairs',5]]) {
    const length = size / divisor;
    if (!Number.isInteger(length) || length < 2) continue;
    for (let end = 11; end >= length - 1; end--) {
      const start = end - length + 1;
      const core = used.filter(r => r >= start && r <= end && ranks[r].length === 3);
      if (core.length !== length) continue;
      const wings = used.filter(r => !core.includes(r));
      if (kind === 'planePairs' && (wings.length !== length || wings.some(r => ranks[r].length !== 2))) continue;
      // The two jokers together remain a rocket, including when picking wings.
      if (kind === 'planeSingles' && wings.includes(13) && wings.includes(14)) continue;
      add(kind, end, length);
    }
  }
  return shapes;
}

export function beats(play, previous) {
  if (!previous) return true;
  if (previous.kind === 'rocket') return false;
  if (play.kind === 'rocket') return true;
  if (play.kind === 'bomb' && previous.kind !== 'bomb') return true;
  return play.kind === previous.kind && play.size === previous.size &&
    play.length === previous.length && play.high > previous.high;
}

export function describePlay(cards, previous) {
  return classify(cards).find(shape => beats(shape, previous));
}

