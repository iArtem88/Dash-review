import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { constants } from 'node:fs';
import { lstat, open, readdir, readFile, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';

const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': [
    "default-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
    "script-src 'unsafe-inline'", "style-src 'unsafe-inline'", "connect-src 'self'",
    "media-src data:", "img-src data:"
  ].join('; ')
};

export const allowedName = /^[\p{L}\p{N}_-][\p{L}\p{N}\p{M}_. ()-]*\.html$/u;
const regular = stat => stat.isFile() && stat.nlink === 1;

// Read only the small, non-executable header. Older files use their file name.
async function metadata(path,info) {
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const actual=await file.stat();
    if(!regular(actual)||actual.dev!==info.dev||actual.ino!==info.ino)return;
    const header=Buffer.alloc(Math.min(actual.size,8192));
    const {bytesRead}=await file.read(header,0,header.length,0);
    // The second name is the one files carried before the product was renamed.
    const encoded=/<meta name="(?:dash-review|devreplay)-index" content="([a-zA-Z0-9+/=]+)">/.exec(header.toString('latin1',0,bytesRead))?.[1];
    if(!encoded)return;
    const {id,project,title,task,brief,result,worktree}=JSON.parse(Buffer.from(encoded,'base64').toString('utf8'));
    if(typeof id!=='string'||!/^[0-9a-f]{64}$/.test(id) ||
        ![project,title,task].every(v=>typeof v==='string'&&v.length>0&&v.length<=300) ||
        ![brief,result].every(v=>Number.isInteger(v)&&v>=0&&v<=100) ||
        !brief&&!result || typeof worktree!=='boolean')return;
    return {id,project,title,task,brief,result,worktree};
  } finally {
    await file.close();
  }
}

async function catalog(dir,details) {
  const entries = [];
  for (const name of await readdir(dir)) {
    if (!allowedName.test(name)) continue;
    const stat = await lstat(join(dir, name)).catch(() => null);
    if (stat && regular(stat)) {
      const entry={name,updatedAt:stat.mtime.toISOString()};
      if(details)entry.summary=await metadata(join(dir,name),stat).catch(()=>undefined);
      entries.push(entry);
    }
  }
  return entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name));
}

function allowed(req, origin, speech) {
  const { host, origin: source, 'sec-fetch-site': site } = req.headersDistinct;
  const endpoint = (speech.enabled && req.url === origin.pathname+'dictate') ||
    (speech.questions && req.url===origin.pathname+'questions');
  const validMethod = endpoint ? req.method==='POST' && source?.[0]===origin.origin && site?.[0]==='same-origin'
    : req.method==='GET' && (req.headers['content-length'] ?? '0') === '0';
  return validMethod && host?.length === 1 && host[0] === origin.host
    && (!source || (source.length === 1 && source[0] === origin.origin))
    && (!site || (site.length === 1 && ['none', 'same-origin'].includes(site[0])))
    && !req.headers['transfer-encoding'];
}

function missing(res, message = '') {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(message);
}

const assets=new Map([
  ['library',['library.html','text/html']],
  ['library.css',['library.css','text/css']],
  ['library.js',['library.js','text/javascript']],
  ['history.js',['history.js','text/javascript']]
]);

async function libraryAsset(res,path) {
  const [name,type]=assets.get(path);
  const body=await readFile(new URL('../web/'+name,import.meta.url));
  res.writeHead(200,{
    'Content-Type':type+'; charset=utf-8',
    'Content-Security-Policy':"default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:"
  });
  res.end(body);
}

async function respond(req, res, dir, root, speech) {
  if (!allowed(req, root, speech) || !req.url.startsWith(root.pathname)) return missing(res);
  const path = req.url.slice(root.pathname.length);
  if(assets.has(path))return libraryAsset(res,path);
  if (speech.questions && (path === 'questions' || /^questions\/[a-f0-9-]{36}$/.test(path))) {
    let result;
    if (path==='questions') {
      const length=Number(req.headers['content-length']);
      if (!Number.isInteger(length) || length<2 || length>40000 ||
          req.headers['content-type']!=='application/json')return missing(res);
      const parts=[];
      for await(const part of req) parts.push(part);
      try {
        result=speech.questions.submit(JSON.parse(Buffer.concat(parts).toString('utf8')));
      } catch {
        res.writeHead(400);
        return res.end();
      }
    } else result=speech.questions.status(path.slice('questions/'.length));
    if (!result)return missing(res);
    res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});
    return res.end(JSON.stringify(result));
  }
  if (path === 'dictate') {
    const length=Number(req.headers['content-length']);
    if (!speech.enabled || speech.busy || !Number.isInteger(length) || length<=0 || length%2 || length>800000 ||
        req.headers['content-type']!=='audio/pcm; rate=16000; channels=1; format=s16le') return missing(res);
    speech.busy=true;
    req.setTimeout(8000,()=>req.destroy());
    try {
      const chunks=[];
      for await (const chunk of req) chunks.push(chunk);
      req.setTimeout(30000);
      const text=await speech.transcribe(Buffer.concat(chunks,length));
      if(typeof text!=='string')return missing(res);
      res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});
      return res.end(JSON.stringify({text}));
    } finally { speech.busy=false; }
  }
  if (path === '' || path === 'index.json') {
    const entries = await catalog(dir,path==='index.json');
    if (path === 'index.json') {
      res.setHeader('X-DashReview-Library','1');
      if(speech.enabled)res.setHeader('X-DashReview-Dictation','vosk');
      if(speech.questions)res.setHeader('X-DashReview-Agent','mcp');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify(entries));
    }
    if (!entries.length) return libraryAsset(res,'library');
    res.writeHead(302, { Location: encodeURIComponent(entries[0].name) });
    return res.end();
  }

  const name = decodeURIComponent(path);
  if (!allowedName.test(name) || encodeURIComponent(name) !== path) return missing(res);
  const file = join(dir, name);
  if (!regular(await lstat(file))) return missing(res);
  // Recheck the opened descriptor in case the publisher replaced the file.
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!regular(await handle.stat())) return missing(res);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    await pipeline(handle.createReadStream(), res);
  } finally {
    await handle.close();
  }
}

export async function serve({ dir, port = 0, host = '127.0.0.1', transcribe, questions }) {
  if (host !== '127.0.0.1' && !(host === '0.0.0.0' && process.env.DASH_REVIEW_CONTAINER === '1')) {
    throw new Error('Для локального запуска укажите HOST=127.0.0.1');
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Недопустимый порт');
  if (!dir || !constants.O_NOFOLLOW || !constants.O_DIRECTORY) throw new Error('Нужен локальный каталог POSIX');
  const path = resolve(dir);
  if (await realpath(path) !== path) throw new Error('Укажите каталог без символических ссылок');
  const folder = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  // Pin the library on Linux even when the original path is renamed.
  const library = process.platform === 'linux' ? `/proc/self/fd/${folder.fd}` : path;
  let root;
  const speech={enabled:host==='127.0.0.1' && typeof transcribe==='function',busy:false,transcribe,
    questions:host==='127.0.0.1'||process.env.DASH_REVIEW_CONTAINER==='1'?questions:undefined};
  const server = createServer({ requestTimeout: 10000, headersTimeout: 5000 }, (req, res) => {
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
    respond(req, res, library, root, speech).catch(() => {
      if (res.headersSent) res.destroy();
      else missing(res);
    });
  });
  try {
    await readdir(library);
    await once(server.listen(port, host), 'listening');
  } catch (error) {
    await folder.close();
    throw error;
  }
  server.once('close', () => folder.close());
  root = new URL(`http://127.0.0.1:${server.address().port}/${randomBytes(24).toString('hex')}/`);
  return { server, url: root.href };
}

if (import.meta.filename === process.argv[1]) {
  try {
    const { url } = await serve({ dir: process.argv[2], port: Number(process.env.PORT ?? 0), host: process.env.HOST });
    console.log(url);
  } catch (error) {
    console.error('Не удалось открыть библиотеку. Проверьте путь, права, HOST и PORT.', error.code ?? '');
    process.exitCode = 1;
  }
}
