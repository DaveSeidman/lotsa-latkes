import { questions } from './poll.mjs';

const endpoint = import.meta.env.VITE_POLL_API_URL;
const key = 'lotsa-latkes-local-ballot-v2';
export const deviceOnly = import.meta.env.MODE === 'pages' && !endpoint;
let localBallot;

function getLocalBallot() {
  if (localBallot !== undefined) return localBallot;
  try {
    localBallot = JSON.parse(localStorage.getItem(key)) ?? null;
  } catch {
    localBallot = null;
  }
  return localBallot;
}

export async function requestPoll(query, init) {
  if (deviceOnly) {
    if (init?.method === 'POST' && !getLocalBallot()) {
      localBallot = JSON.parse(init.body).answers;
      try {
        localStorage.setItem(key, JSON.stringify(localBallot));
      } catch {
        // Keep the ballot available in this tab when browser storage is blocked.
      }
    }
    const answers = getLocalBallot();
    return {
      voted: Boolean(answers),
      total: Number(Boolean(answers)),
      counts: Object.fromEntries(questions.map(({ id, options }) => [
        id, options.map((_, index) => Number(answers?.[id] === index)),
      ])),
    };
  }

  const response = await fetch((endpoint || '/api/poll') + query, {
    ...init,
    ...(endpoint ? { credentials: 'omit' } : {}),
  });
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(data.error || 'The poll is temporarily unavailable.');
  return data;
}

export const ballotContentType = endpoint ? 'text/plain;charset=UTF-8' : 'application/json';
