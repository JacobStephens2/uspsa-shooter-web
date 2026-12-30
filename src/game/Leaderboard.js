/*
  Client for the leaderboard in public/api/scores.php. Both calls resolve to
  { scores: [{ id, name, hitFactor, time }], total }; posting adds { id, rank }.
  They reject with an Error whose message can be shown to the player.
*/

const UNAVAILABLE = 'The leaderboard is unavailable right now.';

async function request(options) {
  let res;
  let body;
  try {
    res = await fetch('api/scores.php', { ...options, signal: AbortSignal.timeout(8000) });
    body = await res.json(); // fails when a static host serves the PHP source
  } catch {
    throw new Error(UNAVAILABLE);
  }
  if (!res.ok) throw new Error(body.error || UNAVAILABLE);
  return body;
}

export const fetchBoard = () => request();

/** @param {string} name three letters  @param {Object[]} stages StageScore summaries, in order */
export const postMatch = (name, stages) =>
  request({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, stages }),
  });
