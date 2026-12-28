import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseStory} from '../src/story.mjs';
import {buildStory} from '../src/build.mjs';
import {readSpec} from '../src/render.mjs';
import {summaryText} from '../src/summary.mjs';
import {buildDemo} from '../src/demo.mjs';
import {createBridge} from '../src/bridge.mjs';
import {compareCriteria,completeStory,criteriaOf,forgetTask,limits,listTasks,taskMemory,tasksDir,wordNotes} from '../src/tasks.mjs';
import {sampleRepo} from '../examples/dashboard/demo.mjs';

const cli=fileURLToPath(new URL('../src/cli.mjs',import.meta.url));
const unix=process.platform!=='win32';
// Every test gets its own project and its own directory for the memory: nothing leaks between them.
function sandbox(t) {
    const repo=sampleRepo(),home=mkdtempSync(join(tmpdir(),'dash-review-tasks-'));
    t.after(()=>{for(const path of [repo,home])rmSync(path,{recursive:true,force:true})});
    const rev=name=>execFileSync('/usr/bin/git',['-C',repo,'rev-parse',name],{encoding:'utf8'}).trim();
    return {repo,home,dir:join(home,'tasks'),first:rev('HEAD~1'),second:rev('HEAD')};
}
const only=dir=>{
    const files=readdirSync(dir);
    assert.equal(files.length,1,files.join(' '));
    return join(dir,files[0]);
};
const record=dir=>JSON.parse(readFileSync(only(dir),'utf8'));

const brief=[
    {title:'Отмена только до отправки',text:'Заказ можно отменить, пока он создан или собирается.',path:'src/orders.js',line:2},
    {title:'Неизвестный статус',text:'Новый статус не должен разрешать отмену.',path:'src/orders.js',line:1}
];
const result=[
    {criterion:1,title:'Разрешённые статусы',text:'Отмена доступна до передачи курьеру.',path:'src/orders.js',line:2,view:'diff'},
    {criterion:2,title:'Примеры',text:'Тест проверяет неизвестный статус.',path:'test/orders.test.js',line:6}
];
const fields={version:1,lang:'ru',project:'Parcel',task:'WEB-42',title:'Отмена заказа'};
const taskOnly=(extra={})=>({...fields,base:'HEAD~1',head:'HEAD~1',files:['src/orders.js'],brief,...extra});
const outcomeOf=(extra={})=>({...fields,base:'HEAD~1',head:'HEAD',files:['src/orders.js','test/orders.test.js'],result,...extra});

// The same steps as the command line and the bridge take, with a clock of the test's own.
function build(input,{repo,dir,at='2026-12-26T10:00:00.000Z',evidence,off}) {
    const story=parseStory(Buffer.from(JSON.stringify(input)));
    const memory=taskMemory({project:story.project,task:story.task,dir,off,now:()=>new Date(at)});
    const {data}=memory.build(Boolean(story.result&&!story.brief),chapters=>{
        const completed=completeStory(story,chapters);
        return {story:completed,data:buildStory(completed,{repo,evidence})};
    });
    memory.settle(data);
    memory.save();
    return {data,notes:memory.notes};
}

test('criteria are compared by title and text, exactly but for whitespace, and every difference is named',()=>{
    const item=(title,text='Текст '+title)=>({title,text,path:'a.js',line:1});
    const compare=(shown,current)=>compareCriteria(criteriaOf(shown),criteriaOf(current));
    const a=item('А'),b=item('Б'),c=item('В');
    assert.deepEqual(compare([a,b],[a,b]),{state:'same'});
    // Runs of whitespace are one space, background chapters are not criteria, and the order alone is not a change.
    assert.deepEqual(compare([a,b],[{...item('  А '),text:'Текст\n\t А  '},{...item('Фон'),context:true},b]),{state:'same'});
    assert.deepEqual(compare([a,b,c],[c,a,b]),{state:'same'});
    assert.deepEqual(compare([],[]),{state:'same'});
    // The same title with another text: `was` is the text shown before. Case and punctuation count.
    assert.deepEqual(compare([a,b],[a,item('Б','Текст б')]),{state:'changed',changes:[{kind:'reworded',title:'Б',was:'Текст Б'}]});
    assert.deepEqual(compare([a],[item('А','Текст А.')]),{state:'changed',changes:[{kind:'reworded',title:'А',was:'Текст А'}]});
    // Another title in a list of the same length: paired in order, `was` is the title shown before.
    assert.deepEqual(compare([a,b,c],[a,item('Г'),c]),{state:'changed',changes:[{kind:'reworded',title:'Г',was:'Б'}]});
    assert.deepEqual(compare([a,b,c],[item('Д'),b,item('Е','Другое')]),
        {state:'changed',changes:[{kind:'reworded',title:'Д',was:'А'},{kind:'reworded',title:'Е',was:'В'}]});
    // Lists of different length: no guessing, what is new is added and what is gone is removed.
    assert.deepEqual(compare([a,b],[a,b,c]),{state:'changed',changes:[{kind:'added',title:'В'}]});
    assert.deepEqual(compare([a,b,c],[a]),{state:'changed',changes:[{kind:'removed',title:'Б'},{kind:'removed',title:'В'}]});
    assert.deepEqual(compare([a,b],[item('А','Иначе'),item('Г'),item('Д')]),{state:'changed',changes:[
        {kind:'reworded',title:'А',was:'Текст А'},{kind:'added',title:'Г'},{kind:'added',title:'Д'},{kind:'removed',title:'Б'}]});
    assert.deepEqual(compare([a,b],[]),{state:'changed',changes:[{kind:'removed',title:'А'},{kind:'removed',title:'Б'}]});
    // Two criteria with one title are taken in their order.
    assert.deepEqual(compare([item('А','раз'),item('А','два')],[item('А','раз'),item('А','три')]),
        {state:'changed',changes:[{kind:'reworded',title:'А',was:'два'}]});
    // A long text is kept as its beginning and compared as a whole; the list of changes is capped.
    const long='слово '.repeat(480);
    const kept=criteriaOf([item('А',long)])[0];
    assert.equal(Array.from(kept.text).length,limits.text);
    const tail=compare([item('А',long)],[item('А',long+'!')]);
    assert.equal(tail.state,'changed');
    assert.equal(Array.from(tail.changes[0].was).length,limits.was);
    const many=Array.from({length:70},(_,i)=>item('К'+i));
    assert.equal(compare([],many).changes.length,limits.changes);
});

test('a task shown on its own is remembered in a private file named by a hash, bounded in size',{skip:!unix},t=>{
    const {repo,dir,home,first}=sandbox(t);
    const hostile={project:'../../etc',task:'../x/..\\y'};
    build(taskOnly(hostile),{repo,dir});
    const path=only(dir);
    assert.match(path.slice(dir.length+1),/^[0-9a-f]{32}\.json$/);
    assert.deepEqual(readdirSync(home),['tasks']);
    assert.equal(statSync(dir).mode&0o777,0o700);
    assert.equal(statSync(path).mode&0o777,0o600);
    const text=readFileSync(path,'utf8');
    // The base is pinned to the commit, and nothing says where the project or the data live on this machine.
    assert(!text.includes(repo)&&!text.includes(home)&&!text.includes('HEAD'));
    const saved=JSON.parse(text);
    assert.deepEqual(Object.keys(saved),['format','project','task','showings','results']);
    assert.deepEqual([saved.format,saved.project,saved.task,saved.results],['dash-review-task-v1',hostile.project,hostile.task,[]]);
    assert.deepEqual(saved.showings,[{at:'2026-12-26T10:00:00.000Z',base:first,lang:'ru',
        criteria:criteriaOf(brief),brief}]);
    assert.deepEqual(Object.keys(saved.showings[0].criteria[0]),['title','text','digest']);

    // The very same showing again changes nothing. Another one is added; only the latest ten are kept.
    build(taskOnly(hostile),{repo,dir,at:'2026-12-26T11:00:00.000Z'});
    assert.equal(readFileSync(path,'utf8'),text);
    for(let i=0;i<12;i++)build(taskOnly({...hostile,brief:[{...brief[0],text:'Вариант '+i}]}),{repo,dir,at:'2026-12-27T00:00:'+String(i).padStart(2,'0')+'.000Z'});
    const later=record(dir);
    assert.equal(later.showings.length,limits.showings);
    assert.equal(later.showings.at(-1).brief[0].text,'Вариант 11');
    assert.equal(later.showings[0].brief[0].text,'Вариант 2');
    // A task too large to keep in full is remembered as criteria only.
    const large=Array.from({length:30},(_,i)=>({...brief[0],title:'Критерий '+i,text:'я'.repeat(1500),seconds:3}));
    build(taskOnly({...hostile,brief:large}),{repo,dir});
    const big=record(dir).showings.at(-1);
    assert.equal(big.brief,null);
    assert.equal(big.criteria.length,30);
    assert.equal(Array.from(big.criteria[0].text).length,limits.text);
    assert(statSync(path).size<limits.fileBytes);
    // Such a task cannot stand in for a missing one. A result that links its chapters to criteria is refused with
    // the reason; one that links nothing is built without criteria and says so.
    assert.throws(()=>build(outcomeOf(hostile),{repo,dir}),/Главы сценария ссылаются на критерии.*слишком велика.*добавьте brief/);
    const unlinked=result.map(({criterion,...chapter})=>chapter);
    const without=build(outcomeOf({...hostile,result:unlinked}),{repo,dir});
    assert.deepEqual(without.notes,[['tasks.tooLarge',{}]]);
    assert.deepEqual([without.data.steps.brief.length,without.data.outcome.agreement.state,without.data.outcome.agreement.reused],[0,'changed',undefined]);
    assert.equal(without.data.outcome.agreement.changes.length,30);
    // No temporary file is left behind, and a story without a task leaves no trace at all.
    assert.deepEqual(readdirSync(dir).filter(name=>!/^[0-9a-f]{32}\.json$/.test(name)),[]);
    const {task,...unnamed}=taskOnly();
    const other=join(home,'other');
    assert.deepEqual(build(unnamed,{repo,dir:other}).notes,[]);
    assert.equal(existsSync(other),false);
});

test('a damaged or foreign file is no memory: the build goes on, the file stays as it is',{skip:!unix},t=>{
    const {repo,dir}=sandbox(t);
    build(taskOnly(),{repo,dir});
    const path=only(dir),good=readFileSync(path,'utf8');
    const foreign=[
        '{"format":"dash-review-task-v1","project":"Parcel"',
        '{}','[]','null','"text"',
        JSON.stringify({...JSON.parse(good),format:'dash-review-task-v9'}),
        // A valid record of another task under this name.
        JSON.stringify({...JSON.parse(good),task:'WEB-43'}),
        JSON.stringify({...JSON.parse(good),showings:'many'}),
        JSON.stringify({...JSON.parse(good),results:[{at:1}]}),
        ' '.repeat(limits.fileBytes+1)
    ];
    for(const bytes of foreign){
        writeFileSync(path,bytes);
        const done=build(outcomeOf({brief}),{repo,dir});
        // Not `none`: the engine does not know whether the task was shown, so it says nothing about it.
        assert.equal(done.data.outcome.agreement,undefined,bytes.slice(0,40));
        assert.deepEqual(done.notes.map(([key])=>key),['tasks.unreadable']);
        assert.equal(readFileSync(path,'utf8'),bytes);
        assert.deepEqual(listTasks(dir),[{file:path.slice(dir.length+1),unreadable:true}]);
    }
    assert.match(wordNotes(build(taskOnly(),{repo,dir}).notes,'en')[0],/cannot be read.*[0-9a-f]{32}\.json.*left as it is.*task forget/);
    // A story that counts on the memory fails as it would without one.
    assert.throws(()=>build(outcomeOf(),{repo,dir}),/criterion/);
    // A directory or a link in its place is not read either.
    rmSync(path);
    mkdirSync(path);
    assert.deepEqual(build(outcomeOf({brief}),{repo,dir}).notes.map(([key])=>key),['tasks.unreadable']);
    rmSync(path,{recursive:true});
    // The operator's command removes an unreadable record like any other.
    writeFileSync(path,'{');
    assert.equal(forgetTask('Parcel','WEB-42',dir),true);
    assert.equal(forgetTask('Parcel','WEB-42',dir),false);
    assert.deepEqual(readdirSync(dir),[]);
    // A place that cannot be read or written keeps the build going and says so.
    const blocked=join(dir,'file');
    writeFileSync(blocked,'');
    const refused=build(taskOnly(),{repo,dir:blocked});
    assert.deepEqual(refused.notes.map(([key])=>key),['tasks.unreadable']);
    assert.equal(refused.data.steps.brief.length,2);
    if(process.getuid()!==0){
        const locked=join(dir,'locked');
        mkdirSync(locked,{mode:0o500});
        const unsaved=build(taskOnly(),{repo,dir:locked});
        assert.deepEqual(unsaved.notes,[['tasks.notSaved',{reason:'EACCES'}]]);
        assert.equal(wordNotes(unsaved.notes,'ru')[0],'Память об этой задаче не обновлена: EACCES');
        assert.deepEqual(readdirSync(locked),[]);
    }
});

test('a result is compared with the task as it was shown: none, same, changed',t=>{
    const {repo,dir}=sandbox(t);
    // Never shown on its own.
    const early=build(outcomeOf({brief}),{repo,dir});
    assert.deepEqual(early.data.outcome.agreement,{state:'none'});
    assert.equal(early.data.outcome.previousAt,undefined);
    assert.deepEqual(record(dir).showings,[]);
    assert.match(summaryText(early.data),/\nЗадача не была показана отдельно до первого результата: критерии заранее не зафиксированы\.$/);
    const shownAt='2026-12-26T09:00:00.000Z';
    assert.equal(build(taskOnly(),{repo,dir,at:shownAt}).data.outcome,undefined);
    // The same criteria, whatever else differs in the chapters.
    const same=build(outcomeOf({brief:brief.map(chapter=>({...chapter,line:1,note:'Другое пояснение',text:chapter.text+'  '}))}),{repo,dir});
    assert.deepEqual(same.data.outcome.agreement,{state:'same',shownAt});
    assert.match(summaryText(same.data),/\nКритерии те же, что были показаны до разработки \(2026-12-26 09:00 UTC\)\.$/);
    // One criterion reworded, one added, and the result of that build says so in one line.
    const reworded=[{...brief[0],text:'Заказ можно отменить в любой момент.'},brief[1]];
    const changed=build(outcomeOf({brief:reworded}),{repo,dir});
    assert.deepEqual(changed.data.outcome.agreement,{state:'changed',shownAt,
        changes:[{kind:'reworded',title:brief[0].title,was:brief[0].text}]});
    assert.match(summaryText(changed.data),/\nКритерии отличаются от задачи, показанной 2026-12-26 09:00 UTC: переформулировано — 1\.$/);
    const grown=build(outcomeOf({brief:[{...brief[0],title:'Отмена в любой момент'},brief[1],{...brief[1],title:'Журнал отмен'}],
        result:[...result,{criterion:3,title:'Журнал',text:'Журнала нет.',path:'src/orders.js',line:1,verdict:'partial'}]}),{repo,dir});
    assert.deepEqual(grown.data.outcome.agreement.changes,[{kind:'added',title:'Отмена в любой момент'},{kind:'added',title:'Журнал отмен'},
        {kind:'removed',title:brief[0].title}]);
    assert.match(summaryText({...grown.data,lang:'en'}),/\nThe criteria differ from the task shown on 2026-12-26 09:00 UTC: 2 added, 1 removed\.$/);
    // Showing the changed task on its own after the first result does not make it the agreed one: it is a revision.
    build(taskOnly({brief:reworded}),{repo,dir,at:'2026-12-26T12:00:00.000Z'});
    const revised=build(outcomeOf({brief:reworded}),{repo,dir}).data;
    assert.deepEqual(revised.outcome.agreement,{state:'changed',shownAt,revisedAt:'2026-12-26T12:00:00.000Z',
        changes:[{kind:'reworded',title:brief[0].title,was:brief[0].text}]});
    assert.match(summaryText(revised),/\nЗадача показана заново 2026-12-26 12:00 UTC, уже после первого результата\.$/);
    assert.equal(record(dir).showings.length,2);
    // Another task or another project has its own memory.
    assert.deepEqual(build(outcomeOf({brief,task:'WEB-43'}),{repo,dir}).data.outcome.agreement,{state:'none'});
    assert.deepEqual(build(outcomeOf({brief,project:'parcel'}),{repo,dir}).data.outcome.agreement,{state:'none'});
    assert.equal(readdirSync(dir).length,3);
});

test('a result may leave the task out: the chapters shown before are used and the walkthrough is the same',t=>{
    const {repo,dir,first,second}=sandbox(t);
    const shownAt='2026-12-26T09:00:00.000Z';
    // Without a remembered task such a story is refused as before.
    assert.throws(()=>build(outcomeOf(),{repo,dir}),/criterion/);
    build(taskOnly(),{repo,dir,at:shownAt});
    const before=readFileSync(only(dir),'utf8');
    const reused=build(outcomeOf(),{repo,dir});
    assert.deepEqual(reused.notes,[]);
    assert.deepEqual(reused.data.outcome.agreement,{state:'same',shownAt,reused:true});
    assert.deepEqual(reused.data.steps.brief.map(step=>step.label),brief.map(chapter=>chapter.title));
    assert.deepEqual(reused.data.outcome.criteria.map(item=>[item.status,item.chapters]),[['unverified',[0]],['unverified',[1]]]);
    // The identifier is that of the completed story: the same as when the author repeats the task unchanged,
    // the same on every repetition, and the memory of the result is not part of it.
    const full=parseStory(Buffer.from(JSON.stringify({...fields,base:'HEAD~1',head:'HEAD',files:['src/orders.js','test/orders.test.js'],brief,result})));
    assert.equal(reused.data.id,buildStory(full,{repo}).id);
    assert.equal(build(outcomeOf(),{repo,dir,at:'2026-12-26T13:00:00.000Z'}).data.id,reused.data.id);
    assert.equal(build({...full},{repo,dir}).data.id,reused.data.id);
    assert.notEqual(build(outcomeOf({result:result.map(({criterion,...chapter})=>chapter)}),{repo,dir:join(dir,'..','empty')}).data.id,reused.data.id);
    // The showings are not touched by a result.
    assert.deepEqual(record(dir).showings,JSON.parse(before).showings);
    // With a remembered task a chapter without `criterion` is not linked by position: it stands outside the criteria.
    const positional=build(outcomeOf({result:result.map(({criterion,...chapter})=>chapter)}),{repo,dir});
    assert.deepEqual(positional.data.outcome.criteria.map(item=>item.chapters),[[],[]]);
    assert.deepEqual(positional.data.outcome.outside.map(item=>item.chapter),[0,1]);

    // The task was shown at the second commit; the result starts one commit earlier. The chapters still fit.
    build(taskOnly({task:'MOVED',base:'HEAD',head:'HEAD'}),{repo,dir,at:shownAt});
    const moved=build(outcomeOf({task:'MOVED'}),{repo,dir});
    assert.deepEqual([moved.data.base,moved.data.head],[first,second]);
    assert.deepEqual(moved.data.outcome.agreement,{state:'same',shownAt,reused:true});
    assert.deepEqual(moved.notes,[]);
    // Here they do not: the file of the task chapter does not exist at the base of the result. The build goes on
    // without criteria and says why, and the summary shows that the agreed criteria are gone.
    const absent=[{...brief[0],path:'test/orders.test.js',line:4}];
    build(taskOnly({task:'GONE',base:'HEAD',head:'HEAD',files:['test/orders.test.js'],brief:absent}),{repo,dir,at:shownAt});
    // A result that links its chapters to those criteria is refused, with the reason and the way out.
    assert.throws(()=>build(outcomeOf({task:'GONE'}),{repo,dir}),
        /^Error: Главы сценария ссылаются на критерии, но показанную ранее задачу этого проекта подставить нельзя: brief\[1\] · .+ Исправьте номера criterion или добавьте brief в сценарий\.$/);
    // A result that links nothing is built without criteria and says why.
    const unlinked=result.map(({criterion,...chapter})=>chapter);
    const gone=build(outcomeOf({task:'GONE',result:unlinked}),{repo,dir});
    assert.equal(gone.data.steps.brief.length,0);
    assert.deepEqual(gone.data.outcome.criteria,[]);
    assert.equal(gone.data.outcome.counts.outside,2);
    assert.deepEqual(gone.data.outcome.agreement,{state:'changed',shownAt,changes:[{kind:'removed',title:brief[0].title}]});
    assert.deepEqual(gone.notes.map(([key])=>key),['tasks.notReused']);
    assert.match(wordNotes(gone.notes,'en')[0],/^The task shown earlier does not fit this build \(brief\[1\] · .+\)\. The walkthrough was built without criteria: send brief again/);
    assert.match(wordNotes(gone.notes,'ru')[0],/^Показанная ранее задача не подошла к этой сборке \(brief\[1\] · /);
    // The identifier is that of the story as it was given.
    assert.equal(gone.data.id,buildStory(parseStory(Buffer.from(JSON.stringify(outcomeOf({task:'GONE',result:unlinked})))),{repo}).id);
    // A link to a criterion that the remembered task does not have is refused too, with the range that exists.
    assert.throws(()=>build(outcomeOf({result:[{...result[0],criterion:3}]}),{repo,dir}),/подставить нельзя: result\[1\] · нет такого критерия задачи: criterion считает критерии задачи от 1 до 2/);
    // With a remembered task a chapter that names no criterion stands outside them: it is not tied by position.
    const loose=build(outcomeOf({result:[unlinked[0],result[1]]}),{repo,dir}).data;
    assert.deepEqual([loose.outcome.criteria.map(item=>item.chapters),loose.outcome.outside.map(item=>item.chapter)],[[[],[1]],[0]]);
    // A story that is wrong by itself fails as it always did.
    assert.throws(()=>build(outcomeOf({result:[{...result[0],path:'src/absent.js'}]}),{repo,dir}),/result\[1\]/);
});

test('a status that moved since the previous result is marked, and building the same walkthrough again changes nothing',t=>{
    const {repo,dir,second}=sandbox(t);
    const report=(name,status,observedAt)=>{
        const path=join(dir,'..',name);
        writeFileSync(path,JSON.stringify({version:1,revision:second,observedAt,tests:[{id:'unknown',scope:'orders::unknown',status}]}));
        return path;
    };
    const checks=[{name:'Неизвестный статус',ref:'unknown',scope:'orders::unknown'}];
    const checked=[{...result[0],verdict:'partial'},{criterion:2,title:'Проверка',check:'unknown',path:'test/orders.test.js',line:6}];
    const story=outcomeOf({brief,checks,result:checked});
    const status=data=>data.outcome.criteria.map(item=>[item.status,item.was]);
    const times=['2026-12-26T10:00:00.000Z','2026-12-26T11:00:00.000Z','2026-12-26T12:00:00.000Z','2026-12-26T13:00:00.000Z'];
    const failing=build(story,{repo,dir,at:times[0],evidence:report('red.json','failed','2026-12-26T09:50:00Z')});
    assert.deepEqual(status(failing.data),[['partial',undefined],['failed',undefined]]);
    assert.equal(failing.data.outcome.previousAt,undefined);
    assert.deepEqual(record(dir).results,[{at:times[0],head:second,id:failing.data.id,
        criteria:[{title:brief[0].title,status:'partial'},{title:brief[1].title,status:'failed'}]}]);
    // The very same walkthrough again: no predecessor yet, the record stays byte for byte.
    const bytes=readFileSync(only(dir),'utf8');
    const again=build(story,{repo,dir,at:times[1],evidence:join(dir,'..','red.json')});
    assert.equal(again.data.id,failing.data.id);
    assert.equal(again.data.outcome.previousAt,undefined);
    assert.equal(readFileSync(only(dir),'utf8'),bytes);

    // The check passes now and the author no longer calls the first criterion partial.
    const green=report('green.json','passed','2026-12-26T10:50:00Z');
    const fixed=outcomeOf({brief,checks,result:[result[0],checked[1]]});
    const passing=build(fixed,{repo,dir,at:times[1],evidence:green});
    assert.notEqual(passing.data.id,failing.data.id);
    assert.deepEqual(status(passing.data),[['unverified','partial'],['confirmed','failed']]);
    assert.equal(passing.data.outcome.previousAt,times[0]);
    assert.equal(summaryText(passing.data).split('\n').at(-2),
        'С предыдущей сборки (2026-12-26 10:00 UTC): 1. '+brief[0].title+': Сделано частично → Не проверено; 2. '+brief[1].title+': Проверка не прошла → Подтверждено тестом');
    assert.deepEqual(record(dir).results.map(item=>[item.at,item.id]),[[times[0],failing.data.id],[times[1],passing.data.id]]);
    // Rebuilding it does not shift the comparison: the same predecessor, the same marks, the same record.
    const kept=readFileSync(only(dir),'utf8');
    const rebuilt=build(fixed,{repo,dir,at:times[2],evidence:green});
    assert.deepEqual([status(rebuilt.data),rebuilt.data.outcome.previousAt],[status(passing.data),times[0]]);
    assert.equal(readFileSync(only(dir),'utf8'),kept);
    // The same outcome under another identifier marks nothing, and becomes the predecessor of the next one.
    const retitled=build({...fixed,title:'Отмена заказа, вторая редакция'},{repo,dir,at:times[2],evidence:green});
    assert.deepEqual(status(retitled.data),[['unverified',undefined],['confirmed',undefined]]);
    assert.equal(retitled.data.outcome.previousAt,times[1]);
    assert.doesNotMatch(summaryText(retitled.data),/С предыдущей сборки/);
    assert.deepEqual(record(dir).results.map(item=>item.at),[times[1],times[2]]);
    // A criterion is found by its title: under another title it has no past. Background has none either.
    const renamed=build(outcomeOf({checks,brief:[{...brief[0],context:true},{...brief[1],title:'Неизвестный статус запрещён'}],
        result:[{...result[0],criterion:null},{...checked[1],criterion:1}]}),{repo,dir,at:times[3],evidence:report('red2.json','failed','2026-12-26T12:50:00Z')});
    assert.deepEqual(status(renamed.data),[['context',undefined],['failed',undefined]]);
    assert.equal(renamed.data.outcome.previousAt,times[2]);
    assert.deepEqual(record(dir).results.at(-1).criteria,[{title:'Неизвестный статус запрещён',status:'failed'}]);
    // The memory never changes the identifier of a walkthrough.
    assert.equal(build(fixed,{repo,dir,off:true,evidence:green}).data.id,passing.data.id);
});

const run=(home,args,options={})=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',...options,
    env:{...process.env,DASH_REVIEW_HOME:home,DASH_REVIEW_DOCKER:'0',DASH_REVIEW_NO_OPEN:'1',...options.env}});

test('the commands build with the memory, --no-memory builds without it, and the sample never writes',{skip:!unix},async t=>{
    const {repo,home,dir}=sandbox(t);
    const out=join(home,'out');
    const file=(name,story)=>{const path=join(home,name+'.json');writeFileSync(path,JSON.stringify(story));return path};
    const made=(name,...extra)=>{
        const done=run(home,['build',join(home,name+'.json'),'--repo',repo,'--dir',out,'--name',name,'--no-voice',...extra]);
        return {...done,data:done.status===0?readSpec(readFileSync(done.stdout.trim(),'utf8')):undefined};
    };
    file('task',taskOnly());file('result',outcomeOf());file('changed',outcomeOf({brief:[brief[0],{...brief[1],text:'Иначе.'}]}));
    // Without the memory nothing is read: the result that leaves the task out is refused, and nothing is written.
    assert.equal(made('task','--no-memory').status,0);
    const refused=made('result','--no-memory');
    assert.equal(refused.status,1);
    assert.match(refused.stderr,/criterion/);
    assert.equal(existsSync(dir),false);
    // A walkthrough that could not be written is not remembered either.
    const exists=made('task');
    assert.equal(exists.status,1,exists.stderr);
    assert.equal(existsSync(dir),false);
    assert.equal(made('task','--replace').status,0);
    assert.equal(statSync(only(dir)).mode&0o777,0o600);
    // The check reads the memory like the build does, and remembers nothing.
    const before=readFileSync(only(dir),'utf8');
    const checked=run(home,['validate',join(home,'result.json'),'--repo',repo]);
    assert.equal(checked.status,0,checked.stderr);
    assert.deepEqual([JSON.parse(checked.stdout).brief,JSON.parse(checked.stdout).outcome.criteria],[2,2]);
    assert.equal(run(home,['validate',join(home,'result.json'),'--repo',repo,'--no-memory']).status,1);
    assert.equal(readFileSync(only(dir),'utf8'),before);
    const reused=made('result');
    assert.equal(reused.status,0,reused.stderr);
    assert.equal(reused.data.outcome.agreement.state,'same');
    assert.equal(reused.data.outcome.agreement.reused,true);
    assert.match(reused.data.outcome.agreement.shownAt,/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.equal(reused.data.steps.brief.length,2);
    assert.equal(made('changed').data.outcome.agreement.changes[0].kind,'reworded');
    const silent=made('changed','--no-memory','--replace');
    assert.equal(silent.data.outcome.agreement,undefined);
    assert.equal(silent.data.outcome.previousAt,undefined);
    assert.equal(JSON.parse(readFileSync(only(dir),'utf8')).results.length,2);

    // The operator sees what is remembered, without the text of the task, and can delete one record.
    const list=run(home,['--lang','en','task','list']);
    assert.equal(list.status,0,list.stderr);
    assert.match(list.stdout,new RegExp('^Remembered tasks \\('+dir+'\\):\\nParcel · WEB-42 · task shown: 1, last \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC, criteria: 2 · results remembered: 2, last \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC\\n$'));
    assert(!list.stdout.includes(brief[0].title)&&!list.stdout.includes(brief[0].text));
    assert.match(run(home,['task','list']).stdout,/^Запомненные задачи .*\nParcel · WEB-42 · задача показана: 1, последний раз .* UTC, критериев: 2 · результатов в памяти: 2, последний /);
    writeFileSync(join(dir,'0'.repeat(32)+'.json'),'{');
    assert.match(run(home,['--lang','en','task','list']).stdout,/\n0{32}\.json · cannot be read, left as it is\n$/);
    for(const args of [['task'],['task','drop'],['task','list','--project','Parcel'],['task','forget'],['task','forget','--project','Parcel'],['task','forget','--task','WEB-42']]){
        const wrong=run(home,['--lang','en',...args]);
        assert.deepEqual([wrong.status,wrong.stdout],[1,''],args.join(' '));
        assert.match(wrong.stderr,/dash-review task list, or dash-review task forget --project NAME --task ID/);
    }
    assert.deepEqual(readdirSync(dir).length,2);
    const unknown=run(home,['--lang','en','task','forget','--project','Parcel','--task','WEB-4']);
    assert.deepEqual([unknown.status,unknown.stderr],[1,'Dash Review · Nothing is remembered about task "WEB-4" of project "Parcel"\n']);
    const forgotten=run(home,['--lang','en','task','forget','--project','Parcel','--task','WEB-42']);
    assert.deepEqual([forgotten.status,forgotten.stdout],[0,'Forgotten: Parcel · WEB-42\n']);
    assert.deepEqual(readdirSync(dir),['0'.repeat(32)+'.json']);
    rmSync(dir,{recursive:true});
    assert.equal(run(home,['--lang','en','task','list']).stdout,'No task is remembered yet. Records are kept in '+dir+'\n');
    assert.equal(existsSync(dir),false);

    // The automatic walkthrough: a named task shown first is reused by the result, and a file is linked to a
    // criterion that names it. Without --task the header gets the revisions and nothing is remembered.
    const markdown=join(home,'task.md');
    writeFileSync(markdown,'# Отмена заказа\n- Ограничить правило в src/orders.js\n- Сообщить курьеру\n');
    const auto=(...args)=>run(home,['auto','--repo',repo,'--dir',out,'--no-voice','--replace',...args]);
    const spec=done=>{assert.equal(done.status,0,done.stderr);return readSpec(readFileSync(done.stdout.trim(),'utf8'))};
    spec(auto('--phase','brief','--head','HEAD~1','--file','src/orders.js','--markdown',markdown,'--name','auto-none'));
    spec(auto('--file','src/orders.js','--name','auto-plain'));
    assert.equal(existsSync(dir),false);
    spec(auto('--phase','brief','--head','HEAD~1','--file','src/orders.js','--markdown',markdown,'--project','Parcel','--task','WEB-7','--name','auto-task'));
    assert.deepEqual(listTasks(dir).map(item=>[item.project,item.task,item.showings,item.criteria,item.results]),[['Parcel','WEB-7',1,2,0]]);
    const printed=auto('--file','src/orders.js','--file','test/orders.test.js','--project','Parcel','--task','WEB-7','--json');
    assert.equal(JSON.parse(printed.stdout).brief.length,2);
    assert.equal(listTasks(dir)[0].results,0);
    const summed=spec(auto('--file','src/orders.js','--file','test/orders.test.js','--project','Parcel','--task','WEB-7','--name','auto-result'));
    assert.deepEqual([summed.outcome.agreement.state,summed.outcome.agreement.reused,summed.outcome.automatic],['same',true,true]);
    assert.deepEqual(summed.outcome.criteria.map(item=>[item.status,item.chapters]),[['unverified',[0]],['missing',[]]]);
    assert.deepEqual(summed.outcome.outside.map(item=>item.chapter),[1]);
    assert.equal(listTasks(dir)[0].results,1);
    // Under another project name the same task number is another task.
    assert.equal(spec(auto('--file','src/orders.js','--task','WEB-7','--name','auto-other')).outcome.agreement.state,'none');
    assert.equal(spec(auto('--file','src/orders.js','--project','Parcel','--task','WEB-7','--no-memory','--name','auto-off')).outcome.agreement,undefined);

    // The sample of `dash-review demo` names a task and still leaves the memory alone.
    rmSync(dir,{recursive:true});
    const demo=run(home,['demo','--no-open','--no-voice']);
    assert.equal(demo.status,0,demo.stderr);
    assert.equal(readSpec(readFileSync(demo.stdout.trim(),'utf8')).outcome.agreement,undefined);
    assert.equal(existsSync(dir),false);
    await buildDemo({dir:out,lang:'en'});
    assert.equal(existsSync(tasksDir()),false);
});

test('the tools report the agreement and what moved, and no tool call can switch the memory off or erase it',{skip:!unix},async t=>{
    const {repo,home,dir}=sandbox(t);
    const sessions=join(home,'sessions');
    mkdirSync(sessions);
    const bridge=createBridge({repo,dir:sessions,tasks:dir});
    t.after(()=>bridge.close());
    let seq=0;
    const ask=async(name,args)=>{
        const {result}=await bridge.handle({id:++seq,jsonrpc:'2.0',method:'tools/call',params:{name:'dash_review_'+name,arguments:args}});
        return result.isError?result.content[0].text:JSON.parse(result.content[0].text);
    };
    const full=outcomeOf({brief});
    // Never shown on its own: one line for the developer in the summary, one piece of advice for the author.
    // (Another task: a result built first would make every later showing of the same task a revision.)
    const early=await ask('publish',{story:{...full,task:'WEB-41'}});
    assert.deepEqual(early.agreement,{state:'none'});
    assert.equal(early.summary.split('\n').at(-1),'Задача не была показана отдельно до первого результата: критерии заранее не зафиксированы.');
    assert(early.advice.some(line=>/not shown on its own/.test(line)));
    assert.equal(forgetTask('Parcel','WEB-41',dir),true);
    const shown=await ask('publish',{story:taskOnly()});
    assert.deepEqual([shown.brief,shown.result,shown.agreement],[2,0,undefined]);
    // The author is told what was recorded, to pass it on.
    assert.equal(shown.summary,'Критериев в задаче — 2. Критерии запомнены: результат будет сравнён с ними, и задачу в нём можно не повторять.');
    // The task is left out and comes from the memory.
    await ask('publish',{story:outcomeOf()});
    const reused=await ask('publish',{story:outcomeOf({result:[{...result[0],verdict:'partial'},result[1]]})});
    assert.deepEqual(Object.keys(reused.agreement),['state','shownAt','reused']);
    assert.deepEqual([reused.agreement.state,reused.agreement.reused,reused.brief,reused.outcome.criteria],['same',true,2,2]);
    assert.equal(reused.agreement.shownAt,record(dir).showings[0].at);
    // Nothing to say about the criteria; against the first result one status moved.
    assert.match(reused.summary,/Критерии те же, что были показаны до разработки/);
    assert.match(reused.summary.split('\n').at(-2),/^С предыдущей сборки \(.* UTC\): 1\. .*: Не проверено → Сделано частично$/);
    // The next result: one status moved, one criterion is not the one that was shown.
    const next=await ask('publish',{story:outcomeOf({brief:[brief[0],{...brief[1],text:'Иначе.'}]})});
    assert.deepEqual(next.agreement,{state:'changed',shownAt:reused.agreement.shownAt,changes:1});
    const lines=next.summary.split('\n');
    assert.match(lines.at(-2),new RegExp('^С предыдущей сборки \\(\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC\\): 1\\. '+brief[0].title+': Сделано частично → Не проверено$'));
    assert.match(lines.at(-1),/^Критерии отличаются от задачи, показанной \d{4}-\d\d-\d\d \d\d:\d\d UTC: переформулировано — 1\.$/);
    assert(next.advice.some(line=>/differ from the ones shown/.test(line)));
    const spec=readSpec(readFileSync(next.html,'utf8'));
    assert.deepEqual(spec.outcome.agreement.changes,[{kind:'reworded',title:brief[1].title,was:brief[1].text}]);
    assert.deepEqual([spec.outcome.criteria[0].was,spec.outcome.criteria[1].was],['partial',undefined]);
    assert.match(spec.outcome.previousAt,/^\d{4}-\d\d-\d\dT/);

    // The automatic tool: the task named by the caller is remembered and reused, the made-up one is not.
    const markdown='# Отмена\n- Ограничить правило в src/orders.js\n';
    await ask('auto',{paths:['src/orders.js'],phase:'brief',head:'HEAD~1',markdown,project:'Parcel',task:'WEB-8'});
    const auto=await ask('auto',{paths:['src/orders.js','test/orders.test.js'],project:'Parcel',task:'WEB-8'});
    assert.deepEqual([auto.brief,auto.agreement.state,auto.agreement.reused,auto.outcome.unverified],[1,'same',true,1]);
    assert.equal((await ask('auto',{paths:['src/orders.js']})).agreement,undefined);
    assert.deepEqual(listTasks(dir).map(item=>[item.task,item.showings,item.results]),[['WEB-42',1,2],['WEB-8',1,1]]);

    // What an agent could try. None of it is accepted, and the records stay byte for byte.
    const files=()=>readdirSync(dir).sort().map(name=>readFileSync(join(dir,name),'utf8'));
    const before=files();
    const {result:{tools}}=await bridge.handle({id:++seq,jsonrpc:'2.0',method:'tools/list'});
    assert.deepEqual(tools.map(tool=>tool.name),['dash_review_auto','dash_review_publish','dash_review_next','dash_review_reply','dash_review_outstanding']);
    assert(!JSON.stringify(tools.map(tool=>tool.inputSchema)).match(/memory|forget|tasks/i));
    for(const extra of [{memory:false},{noMemory:true},{'no-memory':true},{tasks:join(home,'elsewhere')},{forget:true},{brief}]){
        assert.match(await ask('publish',{story:full,...extra}),/аргументы/,JSON.stringify(extra));
        assert.match(await ask('auto',{paths:['src/orders.js'],project:'Parcel',task:'WEB-8',...extra}),/аргументы/,JSON.stringify(extra));
    }
    for(const extra of [{memory:false},{noMemory:true},{agreement:{state:'same'}},{previousAt:'2020-01-01T00:00:00.000Z'}])
        assert.match(await ask('publish',{story:{...full,...extra}}),/Некорректный сценарий/,JSON.stringify(extra));
    for(const name of ['dash_review_task','dash_review_forget','task']){
        const reply=await bridge.handle({id:++seq,jsonrpc:'2.0',method:'tools/call',params:{name,arguments:{project:'Parcel',task:'WEB-42'}}});
        assert.equal(reply.error.code,-32602);
    }
    assert.deepEqual(files(),before);
    assert.equal(existsSync(join(home,'elsewhere')),false);
    // A record the engine cannot read is reported to the author of the story and left alone.
    const path=join(dir,readdirSync(dir).find(name=>readFileSync(join(dir,name),'utf8').includes('"WEB-42"')));
    writeFileSync(path,'{');
    const blind=await ask('publish',{story:full});
    assert.equal(blind.agreement,undefined);
    assert.match(blind.advice[0],/^The memory of this task cannot be read/);
    assert.equal(readFileSync(path,'utf8'),'{');
});

test('a task shown again after the first result is a revision: the agreed criteria stay the ones shown before',t=>{
    const {repo,dir}=sandbox(t);
    const reworded=[brief[0],{...brief[1],text:'Неизвестный статус теперь разрешает отмену.'}];
    build(taskOnly(),{repo,dir,at:'2026-12-26T10:00:00.000Z'});
    const first=build(outcomeOf(),{repo,dir,at:'2026-12-26T11:00:00.000Z'}).data.outcome.agreement;
    assert.deepEqual(first,{state:'same',shownAt:'2026-12-26T10:00:00.000Z',reused:true});
    assert.equal(record(dir).started,'2026-12-26T11:00:00.000Z');
    // After the work the task is shown again with another second criterion, and then a result repeats it.
    build(taskOnly({brief:reworded}),{repo,dir,at:'2026-12-26T12:00:00.000Z'});
    const later=build(outcomeOf({brief:reworded}),{repo,dir,at:'2026-12-26T13:00:00.000Z'}).data.outcome.agreement;
    assert.equal(later.state,'changed');
    assert.equal(later.shownAt,'2026-12-26T10:00:00.000Z');
    assert.equal(later.revisedAt,'2026-12-26T12:00:00.000Z');
    assert.deepEqual(later.changes.map(change=>[change.kind,change.title]),[['reworded','Неизвестный статус']]);
    // Leaving the task out takes the latest showing, and the comparison is still with what was agreed first.
    const reused=build(outcomeOf(),{repo,dir,at:'2026-12-26T14:00:00.000Z'}).data;
    assert.equal(reused.steps.brief[1].caption,'Неизвестный статус теперь разрешает отмену.');
    assert.equal(reused.outcome.agreement.state,'changed');
    assert.equal(record(dir).started,'2026-12-26T11:00:00.000Z');
    // A task first shown only after the work began was never agreed beforehand.
    const other=sandbox(t);
    build(outcomeOf({brief}),{repo:other.repo,dir:other.dir,at:'2026-12-26T10:00:00.000Z'});
    build(taskOnly(),{repo:other.repo,dir:other.dir,at:'2026-12-26T11:00:00.000Z'});
    const never=build(outcomeOf({brief,title:'Отмена заказа, вторая попытка'}),{repo:other.repo,dir:other.dir,at:'2026-12-26T12:00:00.000Z'}).data.outcome.agreement;
    assert.deepEqual(never,{state:'none',revisedAt:'2026-12-26T11:00:00.000Z'});
});
