const INITIAL_RATING = 1500;
const K = 32;
const STABILITY_WINDOW = 25;

export function createRanking(items, storage, key) {
  if (items.length < 2) throw new Error('A ranking needs at least two entries.');
  const ids = new Set(items.map(item => item.id));
  const initial = {
    ratings: {}, votes: 0, pair: null, retired: [],
    comparisons: {}, pairCounts: {}, orderHistory: [], rankMovement: [],
  };
  let fallback = initial;
  let storageFailed = false;

  function validPair(pair, retired) {
    return Array.isArray(pair) && pair.length === 2 &&
      pair[0] !== pair[1] && pair.every(id => ids.has(id) && !retired.includes(id));
  }

  function read() {
    if (storageFailed) return fallback;
    try {
      const saved = JSON.parse(storage.getItem(key));
      if (saved && Number.isSafeInteger(saved.votes) && saved.votes >= 0 && saved.ratings) {
        return { ...initial, ...saved, retired: Array.isArray(saved.retired) ? saved.retired.filter(id => ids.has(id)) : [] };
      }
    } catch {
      // Keep the current session usable if browser storage is unavailable.
    }
    return fallback;
  }

  function save(state) {
    fallback = state;
    try {
      storage.setItem(key, JSON.stringify(state));
      storageFailed = false;
      return true;
    } catch {
      storageFailed = true;
      return false;
    }
  }

  function rating(state, id) {
    const value = state.ratings[id];
    return Number.isFinite(value) ? value : INITIAL_RATING;
  }

  function ordered(itemsToRank, ratings) {
    return [...itemsToRank].sort((a, b) =>
      rating({ ratings }, b.id) - rating({ ratings }, a.id) || a.title.localeCompare(b.title)
    );
  }

  function recordRankMovement(state, previousRatings) {
    const history = state.orderHistory.length ? state.orderHistory : [[state.votes - 1, previousRatings]];
    const [startVote, earlierRatings] = history[0];
    if (state.votes - startVote >= STABILITY_WINDOW) {
      const active = items.filter(item => !state.retired.includes(item.id));
      const earlierRanks = new Map(ordered(active, earlierRatings).map((item, index) => [item.id, index]));
      const movement = ordered(active, state.ratings).reduce((sum, item, index) =>
        sum + Math.abs(index - earlierRanks.get(item.id)), 0) / active.length;
      state.rankMovement = [...state.rankMovement, [state.votes, movement]];
    }
    state.orderHistory = [...history, [state.votes, state.ratings]].slice(-STABILITY_WINDOW);
  }

  function pairKey(a, b) {
    return JSON.stringify([a, b].sort());
  }

  function comparisonCount(state, id) {
    return state.comparisons[id] ?? 0;
  }

  function pickWeighted(candidates, weight) {
    const weights = candidates.map(weight);
    let ticket = Math.random() * weights.reduce((sum, value) => sum + value, 0);
    return candidates.find((_, index) => (ticket -= weights[index]) < 0) ?? candidates.at(-1);
  }

  function coverageWeight(state, id) {
    return 1 / (2 + comparisonCount(state, id)) ** 1.5;
  }

  function pickOpponent(state, anchor, candidates) {
    const explore = state.votes % 5 === 0;
    return pickWeighted(candidates, id => {
      const gap = Math.abs(rating(state, anchor) - rating(state, id));
      const proximity = explore ? 1 : 1 / (1 + (gap / 50) ** 2);
      const repeats = state.pairCounts[pairKey(anchor, id)] ?? 0;
      return coverageWeight(state, id) * proximity / (1 + repeats);
    });
  }

  function nextPair(state, previous = []) {
    const active = items.map(item => item.id).filter(id => !state.retired.includes(id));
    if (active.length < 2) return null;
    const fresh = active.filter(id => !previous.includes(id));
    const first = pickWeighted(fresh.length ? fresh : active, id => coverageWeight(state, id));
    const candidates = (fresh.length >= 2 ? fresh : active).filter(id => id !== first);
    const second = pickOpponent(state, first, candidates);
    return Math.random() < 0.5 ? [first, second] : [second, first];
  }

  function snapshot(state, persisted = true) {
    return {
      persisted,
      pair: (state.pair ?? []).map(id => items.find(item => item.id === id)),
      retired: new Set(state.retired),
      votes: state.votes,
      rankMovement: state.rankMovement,
      stabilityStart: state.rankMovement.length ? state.rankMovement[0][0] - STABILITY_WINDOW : state.orderHistory[0]?.[0] ?? state.votes,
      stabilityWindow: STABILITY_WINDOW,
      elo: new Map(items.map(item => [item.id, rating(state, item.id)])),
      comparisons: new Map(items.map(item => [item.id, comparisonCount(state, item.id)])),
      leaderboard: ordered(items, state.ratings),
    };
  }

  function current(openingPair) {
    const state = read();
    if (validPair(state.pair, state.retired)) return snapshot(state, !storageFailed);
    state.pair = validPair(openingPair, state.retired) ? openingPair : nextPair(state);
    return snapshot(state, save(state));
  }

  function isCurrent(state, pair) {
    return validPair(state.pair, state.retired) &&
      state.pair.every((id, index) => id === pair[index]);
  }

  function parseBackup(backup) {
    const data = backup?.state;
    const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
    const count = value => Number.isSafeInteger(value) && value >= 0;
    const table = (value, check) => record(value) && Object.values(value).every(check);
    const series = (value, check) => Array.isArray(value) && value.every(point =>
      Array.isArray(point) && point.length === 2 && count(point[0]) && point[0] <= data.votes && check(point[1])
    );
    if (backup?.format !== key || backup.version !== 1 || !record(data) ||
        !count(data.votes) || !table(data.ratings, Number.isFinite) ||
        !table(data.comparisons, count) || !table(data.pairCounts, count) ||
        !Array.isArray(data.retired) || !data.retired.every(id => typeof id === 'string') ||
        !series(data.orderHistory, value => table(value, Number.isFinite)) ||
        !series(data.rankMovement, value => Number.isFinite(value) && value >= 0)) {
      throw new Error('Choose a valid Marvel Ranker backup file.');
    }
    const state = Object.fromEntries(Object.keys(initial).map(field => [field, data[field]]));
    state.retired = [...new Set(data.retired.filter(id => ids.has(id)))];
    if (!validPair(state.pair, state.retired)) state.pair = nextPair(state);
    return state;
  }

  return {
    current,
    exportBackup() {
      const state = read();
      return { format: key, version: 1, state: Object.fromEntries(Object.keys(initial).map(field => [field, state[field]])) };
    },
    prepareImport(backup) {
      const state = parseBackup(backup);
      return () => snapshot(state, save(state));
    },
    reset(openingPair) {
      const state = { ...initial };
      state.pair = validPair(openingPair, []) ? openingPair : nextPair(state);
      return snapshot(state, save(state));
    },
    vote(pair, outcome) {
      const state = read();
      if (!isCurrent(state, pair)) return current();
      if (![0, 0.5, 1].includes(outcome)) throw new Error('Invalid vote.');
      const [a, b] = pair;
      const left = rating(state, a);
      const right = rating(state, b);
      const expected = 1 / (1 + 10 ** ((right - left) / 400));
      const change = K * (outcome - expected);
      const matchup = pairKey(a, b);
      const repeats = state.pairCounts[matchup] ?? 0;
      const previousRatings = state.ratings;
      state.ratings = { ...state.ratings, [a]: left + change, [b]: right - change };
      state.votes += 1;
      recordRankMovement(state, previousRatings);
      state.comparisons = { ...state.comparisons, [a]: comparisonCount(state, a) + 1, [b]: comparisonCount(state, b) + 1 };
      state.pairCounts = { ...state.pairCounts, [matchup]: repeats + 1 };
      state.pair = nextPair(state, pair);
      return snapshot(state, save(state));
    },
    retire(pair, id) {
      const state = read();
      if (!isCurrent(state, pair) || !pair.includes(id)) return current();
      state.retired = [...state.retired, id];
      const replacements = items.map(item => item.id).filter(candidate => !pair.includes(candidate) && !state.retired.includes(candidate));
      const remaining = pair.find(contender => contender !== id);
      const replacement = replacements.length ? pickOpponent(state, remaining, replacements) : null;
      state.pair = replacement === null ? null : pair.map(contender => contender === id ? replacement : contender);
      return snapshot(state, save(state));
    },
    restore(id) {
      const state = read();
      state.retired = state.retired.filter(retiredId => retiredId !== id);
      if (!validPair(state.pair, state.retired)) state.pair = nextPair(state);
      return snapshot(state, save(state));
    },
  };
}
