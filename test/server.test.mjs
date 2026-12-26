import assert from 'node:assert/strict';
import { once } from 'node:events';
import { link, mkdir, mkdtemp, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { serve } from '../src/server.mjs';

async function fixture(t) {
  const parent = await mkdtemp(join(tmpdir(), 'dash-review-server-'));
  const dir = join(parent, 'library');
  let viewer;
  t.after(async () => {
    if (viewer) await new Promise(resolve => viewer.server.close(resolve));
    await rm(parent, { recursive: true, force: true });
  });
  await mkdir(dir, { mode: 0o700 });
  viewer = await serve({ dir });
  const { url } = viewer;
  const { origin, pathname } = new URL(url);
  // Pass the raw target to HTTP so the client won't normalize traversal cases.
  async function get(name = '', options = {}) {
    const req = request(origin, { path: pathname + name, ...options });
    req.end();
    const [res] = await once(req, 'response');
    let body = '';
    res.setEncoding('utf8');
    for await (const chunk of res) body += chunk;
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['referrer-policy'], 'no-referrer');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['access-control-allow-origin'], undefined);
    return { status: res.statusCode, headers: res.headers, body };
  }
  return { dir, parent, url, get };
}

test('private root tracks the latest demo and exposes a live, dated index', async t => {
  const { dir, url, get } = await fixture(t);
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/[a-f\d]{48}\/$/);
  const empty=await get();
  assert.equal(empty.status, 200);
  assert.match(empty.body,/library\.js/);
  assert(!empty.headers['content-security-policy'].includes('unsafe-inline'));
  assert.deepEqual(JSON.parse((await get('index.json')).body), []);
  const expected = [
    { name: 'Сборка 2.html', updatedAt: '2026-01-02T00:00:00.000Z' },
    { name: 'example.html', updatedAt: '2026-01-01T00:00:00.000Z' }
  ];
  for (const { name, updatedAt } of expected) {
    const file = join(dir, name);
    await writeFile(file, '<p>' + name + '</p>', { mode: 0o600 });
    await utimes(file, new Date(updatedAt), new Date(updatedAt));
  }
  const index = await get('index.json', { headers: { 'Sec-Fetch-Site': 'same-origin', Origin: new URL(url).origin } });
  assert.equal(index.status, 200);
  assert.match(index.headers['content-type'], /^application\/json/);
  assert.deepEqual(JSON.parse(index.body), expected);
  assert.equal(index.headers['x-dashreview-library'],'1');
  assert.equal((await get('library')).body,empty.body);
  assert.equal((await get('library.js')).status,200);
  assert.equal((await get('history.js')).status,200);
  assert.equal((await get('library.css')).status,200);
  assert.equal((await get('player.js')).status,404);
  const root = await get('', { headers: { 'Sec-Fetch-Site': 'none' } });
  assert.equal(root.status, 302);
  assert.equal(root.headers.location, encodeURIComponent(expected[0].name));
  const html = await get(root.headers.location);
  assert.equal(html.status, 200);
  assert.match(html.headers['content-type'], /^text\/html/);
  assert.match(html.headers['content-security-policy'], /default-src 'none'/);
  assert.match(html.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.equal(html.body, '<p>Сборка 2.html</p>');
  assert.equal((await get('example.html')).body, '<p>example.html</p>');
});

test('rejects foreign hosts, origins, metadata, methods and expired paths', async t => {
  const { get } = await fixture(t);
  const other = await fixture(t);
  for (const options of [
    { headers: { Host: 'example.test' } },
    { headers: { Origin: 'null' } },
    { headers: { Origin: 'http://127.0.0.1:1' } },
    { headers: { 'Sec-Fetch-Site': 'same-site' } },
    { headers: { 'Sec-Fetch-Site': 'cross-site' } },
    { method: 'POST' }, { method: 'OPTIONS' }, { method: 'HEAD' },
    { path: '/' }, { path: '/index.json' }, { path: new URL(other.url).pathname + 'index.json' }
  ]) {
    const res = await get('index.json', options);
    assert.equal(res.status, 404);
    assert.equal(res.body, '');
  }
});

test('only plain, single-link HTML files can be listed and served', async t => {
  const { parent, dir, get } = await fixture(t);
  const secret = join(parent, 'private.html');
  await writeFile(secret, 'private');
  await symlink(secret, join(dir, 'symbolic.html'));
  await writeFile(join(parent, 'different.html'), 'private');
  await link(join(parent, 'different.html'), join(dir, 'hard.html'));
  await mkdir(join(dir, 'folder.html'));
  await writeFile(join(dir, 'folder.html', 'nested.html'), 'private');
  for (const name of ['.hidden.html', '<img>.html', 'x\n.html', 'private.txt']) {
    await writeFile(join(dir, name), 'private');
  }
  assert.deepEqual(JSON.parse((await get('index.json')).body), []);
  for (const path of [
    'symbolic.html', 'hard.html', 'folder.html', 'folder.html/nested.html',
    '.hidden.html', '%3Cimg%3E.html', 'x%0A.html', 'private.txt', 'index.json?query',
    '../private.html', '%2e%2e%2fprivate.html', '%252e%252e%252fprivate.html',
    '..%5Cprivate.html', '%00.html', '%zz.html', '/private.html'
  ]) {
    const res = await get(path);
    assert.equal(res.status, 404, path);
    assert.equal(res.body, '');
  }
  await symlink(dir, join(parent, 'linked'));
  await assert.rejects(serve({ dir: join(parent, 'linked') }), /символических ссылок/);
  await assert.rejects(serve({ dir, host: '192.0.2.1' }), /127\.0\.0\.1/);
});

test('a replaced Linux library cannot redirect existing links', { skip: process.platform !== 'linux' }, async t => {
  const { parent, dir, get } = await fixture(t);
  await rename(dir, join(parent, 'original'));
  await writeFile(join(parent, 'private.html'), 'private');
  await symlink(parent, dir);
  assert.equal((await get('private.html')).status, 404);
  assert.deepEqual(JSON.parse((await get('index.json')).body), []);
});

test('local transcription requires a same-origin POST, exact PCM format and explicit adapter',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'dash-review-voice-'));
  let count=0;
  const {server,url}=await serve({dir,transcribe:async pcm=>{count++;return String(pcm.length)}});
  t.after(async()=>{server.close();await rm(dir,{recursive:true,force:true})});
  const headers={'Content-Type':'audio/pcm; rate=16000; channels=1; format=s16le',
    Origin:new URL(url).origin,'Sec-Fetch-Site':'same-origin'};
  const post=(size,override={})=>fetch(url+'dictate',{method:'POST',body:Buffer.alloc(size),headers:{...headers,...override}});
  assert.equal((await post(2,{Origin:'http://example.invalid'})).status,404);
  assert.equal((await post(2,{'Content-Type':'text/plain'})).status,404);
  assert.equal((await post(3)).status,404);
  assert.equal((await post(800002)).status,404);
  assert.deepEqual(await (await post(320)).json(),{text:'320'});
  assert.equal(count,1);
});

test('the project folder is told only to a same-origin request of a session that knows it',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'dash-review-project-'));
  const servers=[];
  t.after(async()=>{for(const server of servers)server.close();await rm(dir,{recursive:true,force:true})});
  const start=async project=>{const hosted=await serve({dir,project});servers.push(hosted.server);return hosted.url};
  const project='/srv/Олена/My Shop #1';
  const url=await start(project),origin=new URL(url).origin;
  const header=async(target,headers)=>{
    const response=await fetch(target+'index.json',{headers});
    return [response.status,response.headers.get('x-dashreview-project')];
  };
  // What the browser sends for a fetch from a page of this origin.
  const own=await header(url,{'Sec-Fetch-Site':'same-origin'});
  assert.equal(own[0],200);
  assert.equal(own[1],encodeURIComponent(project));
  assert.equal(decodeURIComponent(own[1]),project);
  assert.deepEqual(await header(url,{'Sec-Fetch-Site':'same-origin',Origin:origin}),[200,encodeURIComponent(project)]);
  // An address typed by hand, a tool without browser headers: the list is served as before, the path is not.
  assert.deepEqual(await header(url,{}),[200,null]);
  assert.deepEqual(await header(url,{'Sec-Fetch-Site':'none'}),[200,null]);
  // Another site, another origin and a wrong address get nothing at all.
  for(const headers of [{'Sec-Fetch-Site':'cross-site'},{'Sec-Fetch-Site':'same-site'},
      {'Sec-Fetch-Site':'same-origin',Origin:'http://127.0.0.1:1'},{'Sec-Fetch-Site':'same-origin',Origin:'null'}])
    assert.deepEqual(await header(url,headers),[404,null],JSON.stringify(headers));
  assert.deepEqual(await header(origin+'/'+'0'.repeat(48)+'/',{'Sec-Fetch-Site':'same-origin'}),[404,null]);
  // No other address of the server carries it, and no reply opens itself to other origins.
  for(const name of ['library','library.js','']){
    const response=await fetch(url+name,{headers:{'Sec-Fetch-Site':'same-origin'},redirect:'manual'});
    assert.equal(response.headers.get('x-dashreview-project'),null,name);
    assert.equal(response.headers.get('access-control-allow-origin'),null,name);
    assert.equal(response.headers.get('access-control-expose-headers'),null,name);
  }
  // A library knows no project. A path that is not absolute or carries control characters is not passed on.
  assert.deepEqual(await header(await start(undefined),{'Sec-Fetch-Site':'same-origin'}),[200,null]);
  for(const wrong of ['shop','../shop','','/srv/a\nb','/'+'x'.repeat(1000),42,null])
    assert.deepEqual(await header(await start(wrong),{'Sec-Fetch-Site':'same-origin'}),[200,null],String(wrong).slice(0,20));
  // Windows paths of the host of a container are passed as they are.
  for(const windows of ['C:\\Users\\me\\shop','\\\\server\\share\\shop'])
    assert.equal(decodeURIComponent((await header(await start(windows),{'Sec-Fetch-Site':'same-origin'}))[1]),windows);
});

test('catalog exposes only whitelisted summary fields, falls back for invalid headers and refreshes on replacement',async t=>{
    const {dir,get}=await fixture(t);
    const file=join(dir,'one.html'),summary={id:'a'.repeat(64),title:'Правка',project:'Каталог',task:'A-1',
        brief:1,result:3,worktree:false};
    const prefix=value=>'<meta name="dash-review-index" content="'+Buffer.from(JSON.stringify(value)).toString('base64')+'">';
    await writeFile(file,prefix({...summary,log:'ignored'})+'private source');
    const index=async()=>JSON.parse((await get('index.json')).body)[0];
    assert.deepEqual((await index()).summary,summary);
    assert(!JSON.stringify(await index()).includes('ignored'));
    await writeFile(file,prefix({...summary,title:'Новый заголовок'}));
    assert.equal((await index()).summary.title,'Новый заголовок');
    await writeFile(file,prefix({...summary,id:'x'}));
    assert.equal((await index()).summary,undefined);
    await writeFile(file,' '.repeat(8192)+prefix(summary));
    assert.equal((await index()).summary,undefined);
});

test('catalog passes on the three outcome counters of a walkthrough, and only whole numbers',async t=>{
    const {dir,get}=await fixture(t);
    const summary={id:'a'.repeat(64),title:'T',project:'P',task:'A-1',brief:1,result:3,worktree:false};
    const write=outcome=>writeFile(join(dir,'one.html'),'<meta name="dash-review-index" content="'+
        Buffer.from(JSON.stringify({...summary,outcome})).toString('base64')+'">');
    const read=async()=>JSON.parse((await get('index.json')).body)[0].summary;
    await write({confirmed:1,problems:2,unverified:0,text:'<script>',criteria:9});
    assert.deepEqual(await read(),{...summary,outcome:{confirmed:1,problems:2,unverified:0}});
    // A file built before the Summary, or one with odd counters, is listed as before, without an outcome.
    for(const odd of [undefined,null,7,'1',[1,2,3],{confirmed:1,problems:2},{confirmed:'1',problems:2,unverified:0},
        {confirmed:-1,problems:2,unverified:0},{confirmed:1.5,problems:2,unverified:0},{confirmed:1,problems:2,unverified:1001}]){
        await write(odd);
        assert.deepEqual(await read(),summary,JSON.stringify(odd));
    }
    const {historyItem}=await import('../web/history.js');
    const item={name:'one.html',updatedAt:'2026-12-25T10:00:00Z',summary:{...summary,outcome:{confirmed:1,problems:2,unverified:0}}};
    assert.deepEqual(historyItem(item,undefined,'en').outcome,[{kind:'confirmed',count:1,label:'Confirmed by a test · 1'},
        {kind:'problems',count:2,label:'Needs attention · 2'}]);
    assert.deepEqual(historyItem(item,undefined,'uk').outcome.map(part=>part.label),['Підтверджено тестом · 1','Потребує уваги · 2']);
    assert.deepEqual(historyItem({...item,summary},undefined,'ru').outcome,[]);
    assert.deepEqual(historyItem({...item,summary:{...summary,outcome:{confirmed:'x'}}},undefined,'ru').outcome,[]);
});

test('history combines current tab progress and thread counters without exposing message contents',async()=>{
    const {historyItem}=await import('../web/history.js');
    const item={name:'one.html',updatedAt:'2026-12-25T10:00:00Z',
        summary:{id:'id',title:'Правка',project:'Каталог',task:'A-1',worktree:true,brief:1,result:4}};
    const state=new Map([['dash-review.position.id',{phase:'result',index:2,p:0.1}],
        ['dash-review.branches.id',[{unread:true,title:'private'}]]]);
    const view=historyItem(item,{getItem:k=>JSON.stringify(state.get(k))},'ru');
    assert.match(view.context,/Рабочая копия/);
    assert.equal(view.progress,'Результат · 3 / 4 · Новый ответ');
    assert(!JSON.stringify(view).includes('private'));
    assert.equal(historyItem(item,undefined,'ru').progress,'Задача и результат');
    assert.equal(historyItem({...item,summary:undefined}).title,'one');
});
