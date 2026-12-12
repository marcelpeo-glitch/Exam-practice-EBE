// POST /api/score — records one anonymous exam score and returns how it compares with the others.
// Body: { exam: string, attempt: string, pct: number }. Nothing personal is stored: per exam a histogram of score
// percentages (0–100, rounded) and the ids of recent attempts, so re-opening a result does not count it twice.
// Storage: one private Vercel Blob file per exam, updated with an ETag check so two submissions cannot overwrite
// each other. Needs the BLOB_READ_WRITE_TOKEN environment variable (a Blob store connected to the project).
import { get, put, BlobPreconditionFailedError } from '@vercel/blob';

const MIN_OTHERS = 5; // below this, no percentile is shown
const KEEP_IDS = 5000; // recent attempt ids remembered for de-duplication
const hits = new Map(); // best-effort rate limit per IP, per function instance

const json = (res, status, body) => {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
};

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 2000) throw new Error('too large');
  }
  return JSON.parse(raw || '{}');
}

function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) ?? []).filter((t) => now - t < 10 * 60_000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 30;
}

async function load(path) {
  const r = await get(path, { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200) return { data: { counts: new Array(101).fill(0), ids: {} }, etag: undefined };
  const data = JSON.parse(await new Response(r.stream).text());
  return { data, etag: r.blob.etag };
}

function compare(counts, pct, self) {
  const c = [...counts];
  if (self !== undefined) c[self]--; // leave this attempt out of the comparison
  const others = c.reduce((a, b) => a + b, 0);
  if (others < MIN_OTHERS) return { others, percentile: null };
  let below = 0;
  for (let i = 0; i < pct; i++) below += c[i];
  const percentile = Math.round((100 * (below + c[pct] / 2)) / others);
  return { others, percentile };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
  if (!process.env.BLOB_READ_WRITE_TOKEN && !process.env.BLOB_STORE_ID) return json(res, 503, { error: 'not configured' });
  const ip = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || 'unknown';
  if (limited(ip)) return json(res, 429, { error: 'too many requests' });

  let body;
  try {
    body = await readBody(req);
  } catch {
    return json(res, 400, { error: 'bad body' });
  }
  const exam = String(body.exam ?? '');
  const attempt = String(body.attempt ?? '');
  const pct = Math.round(Number(body.pct));
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(exam) || !/^[a-z0-9-]{6,40}$/i.test(attempt) || !(pct >= 0 && pct <= 100)) {
    return json(res, 400, { error: 'bad input' });
  }

  const path = `scores/${exam.toLowerCase()}.json`;
  for (let tries = 0; tries < 6; tries++) {
    const { data, etag } = await load(path);
    const known = data.ids[attempt];
    if (known !== undefined) return json(res, 200, compare(data.counts, known, known));
    data.counts[pct]++;
    data.ids[attempt] = pct;
    const ids = Object.keys(data.ids);
    for (const old of ids.slice(0, Math.max(0, ids.length - KEEP_IDS))) delete data.ids[old];
    try {
      await put(path, JSON.stringify(data), {
        access: 'private',
        contentType: 'application/json',
        addRandomSuffix: false,
        ...(etag ? { ifMatch: etag } : { allowOverwrite: false }),
      });
      return json(res, 200, compare(data.counts, pct, pct));
    } catch (e) {
      // Someone else wrote first: read again and retry.
      if (e instanceof BlobPreconditionFailedError || /already exists/i.test(String(e?.message))) {
        await new Promise((r) => setTimeout(r, 50 + Math.random() * 150));
        continue;
      }
      console.error('score write failed', e);
      return json(res, 500, { error: 'storage error' });
    }
  }
  return json(res, 503, { error: 'busy, try again' });
}
