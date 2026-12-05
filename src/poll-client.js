import { questions } from './poll.mjs';

const endpoint = import.meta.env.VITE_POLL_API_URL;
const key = 'lotsa-latkes-local-ballot-v3';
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
    const ballot = init?.method === 'POST' ? JSON.parse(init.body) : null;
    const saved = getLocalBallot();
    if (ballot?.replace && !saved) throw new Error('This ballot could not be found.');
    if (ballot && (!saved || ballot.replace)) {
      localBallot = ballot.answers;
      try {
        localStorage.setItem(key, JSON.stringify(localBallot));
      } catch {
        // Keep the ballot available in this tab when browser storage is blocked.
      }
    }
    const answers = getLocalBallot();
    return {
      voted: Boolean(answers),
      answers,
      total: Number(Boolean(answers)),
      counts: Object.fromEntries(questions.map(({ id, options }) => [
        id, options.map((_, index) => Number(answers?.[id] === index)),
      ])),
    };
  }

  const response = await fetch((endpoint || '/api/poll') + query, {
    cache: 'no-store',
    ...init,
    ...(endpoint ? { credentials: 'omit' } : {}),
  });
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(data.error || 'The poll is temporarily unavailable.');
  return data;
}

export const ballotContentType = endpoint ? 'text/plain;charset=UTF-8' : 'application/json';
