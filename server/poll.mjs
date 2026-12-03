import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { questions } from '../src/poll.mjs';

const ballotIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

async function readBallot(request) {
  let raw = '';
  for await (const chunk of request) {
    raw += chunk;
    if (raw.length > 2048) {
      request.resume();
      return null;
    }
  }
  const ballot = JSON.parse(raw);
  if (!ballot || typeof ballot.id !== 'string' || !ballotIdPattern.test(ballot.id) ||
      !questions.every(({ id }) => ballot.answers?.[id] === 0 || ballot.answers?.[id] === 1)) {
    return null;
  }
  return { id: ballot.id.toLowerCase(), answers: questions.map(({ id }) => ballot.answers[id]) };
}

export function createPollHandler(databasePath = process.env.LATKES_DB || resolve('data/poll.sqlite')) {
  mkdirSync(dirname(databasePath), { recursive: true });
  const database = new DatabaseSync(databasePath);
  database.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS ballots (
      id TEXT PRIMARY KEY,
      oil INTEGER NOT NULL CHECK (oil IN (0, 1)),
      texture INTEGER NOT NULL CHECK (texture IN (0, 1)),
      topping INTEGER NOT NULL CHECK (topping IN (0, 1)),
      onion INTEGER NOT NULL CHECK (onion IN (0, 1))
    );
  `);
  const insert = database.prepare('INSERT INTO ballots VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING');
  const find = database.prepare('SELECT 1 FROM ballots WHERE id = ?');
  const aggregate = database.prepare(`SELECT COUNT(*) AS total, ${questions.map(({ id }) => `COALESCE(SUM(${id}), 0) AS ${id}`).join(', ')} FROM ballots`);

  function results(voted) {
    const tally = aggregate.get();
    return {
      total: tally.total,
      voted,
      counts: Object.fromEntries(questions.map(({ id }) => [id, [tally.total - tally[id], tally[id]]])),
    };
  }

  return async function handlePoll(request, response, next) {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname !== '/api/poll') return next();

    const allowedOrigin = process.env.LATKES_POLL_ORIGIN;
    if (allowedOrigin) {
      response.setHeader('Vary', 'Origin');
      if (request.headers.origin === allowedOrigin) {
        response.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      }
    }
    try {
      if (request.method === 'GET') {
        const id = url.searchParams.get('ballot') || '';
        return json(response, 200, results(ballotIdPattern.test(id) && Boolean(find.get(id.toLowerCase()))));
      }
      if (request.method === 'POST') {
        const ballot = await readBallot(request).catch(() => null);
        if (!ballot) return json(response, 400, { error: 'Choose one answer for all four questions.' });
        insert.run(ballot.id, ...ballot.answers);
        return json(response, 200, results(true));
      }
      response.setHeader('Allow', 'GET, POST');
      return json(response, 405, { error: 'Unsupported request method.' });
    } catch (error) {
      console.error('Poll request failed', error);
      return json(response, 503, { error: 'The poll is temporarily unavailable. Please try again.' });
    }
  };
}
