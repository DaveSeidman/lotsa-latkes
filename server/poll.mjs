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
      !questions.every(({ id, options }) => Number.isInteger(ballot.answers?.[id])
        && ballot.answers[id] >= 0 && ballot.answers[id] < options.length)) {
    return null;
  }
  return { id: ballot.id.toLowerCase(), answers: questions.map(({ id }) => ballot.answers[id]) };
}

function prepareDatabase(database) {
  const expectedColumns = ['id', ...questions.map(({ id }) => id)];
  const currentColumns = database.prepare('PRAGMA table_info(ballots)').all().map(({ name }) => name);
  if (currentColumns.length && !expectedColumns.every((column) => currentColumns.includes(column))) {
    let archive = 'ballots_legacy';
    let suffix = 1;
    while (database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(archive)) {
      archive = `ballots_legacy_${suffix++}`;
    }
    database.exec(`ALTER TABLE ballots RENAME TO ${archive}`);
  }

  const fields = questions.map(({ id, options }) =>
    `${id} INTEGER NOT NULL CHECK (${id} BETWEEN 0 AND ${options.length - 1})`).join(',');
  database.exec(`CREATE TABLE IF NOT EXISTS ballots (id TEXT PRIMARY KEY, ${fields});`);

  const columns = questions.map(({ id }) => id);
  const placeholders = columns.map(() => '?').join(', ');
  const insert = database.prepare(
    `INSERT INTO ballots (id, ${columns.join(', ')}) VALUES (?, ${placeholders}) ON CONFLICT(id) DO NOTHING`,
  );
  const find = database.prepare('SELECT 1 FROM ballots WHERE id = ?');
  const totals = questions.flatMap(({ id, options }) => options.map((_, index) =>
    `COALESCE(SUM(CASE WHEN ${id} = ${index} THEN 1 ELSE 0 END), 0) AS ${id}_${index}`));
  const aggregate = database.prepare(`SELECT COUNT(*) AS total, ${totals.join(', ')} FROM ballots`);

  function results(voted) {
    const tally = aggregate.get();
    return {
      total: tally.total,
      voted,
      counts: Object.fromEntries(questions.map(({ id, options }) => [
        id, options.map((_, index) => tally[`${id}_${index}`]),
      ])),
    };
  }

  return { find, insert, results };
}

export function createPollHandler(databasePath = process.env.LATKES_DB || resolve('data/poll.sqlite')) {
  mkdirSync(dirname(databasePath), { recursive: true });
  const database = new DatabaseSync(databasePath);
  database.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
  const { find, insert, results } = prepareDatabase(database);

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
        if (!ballot) return json(response, 400, { error: 'Choose one answer for every question.' });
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
