import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dictionaries,languages,languageNames,t,setLanguage,language,chooseLanguage,number,speechLanguage} from '../web/i18n.js';
import {words as libraryWords,languages as libraryLanguages} from '../web/library.js';
import {historyItem,historyWords} from '../web/history.js';
import {checksView,checkSummary} from '../web/checks.js';

const read=name=>readFileSync(new URL('../web/'+name,import.meta.url),'utf8');
const placeholders=text=>[...text.matchAll(/\{(\w+)\}/g)].map(match=>match[1]).sort();
const forms=value=>typeof value==='string'?[value]:Object.values(value);
const cyrillic=/[Ѐ-ӿ]/;

// Yields the first argument of every t(...) call, with nested calls and quoted text handled.
function* firstArguments(source) {
    for (const call of source.matchAll(/(?<![\w.$])t\(/g)) {
        let depth=0,i=call.index+2,quote=null;
        for (;i<source.length;i++) {
            const char=source[i];
            if (quote) {
                if (char==='\\') i++;
                else if (char===quote) quote=null;
            } else if (char==="'" || char==='"' || char==='`') quote=char;
            else if ('([{'.includes(char)) depth++;
            else if (depth===0 && (char===',' || char===')')) break;
            else if (')]}'.includes(char)) depth--;
        }
        yield source.slice(call.index+2,i);
    }
}

// The same checks apply to the player's catalogue and to the small one of the library page.
function consistent(catalogue,name) {
    const keys=Object.keys(catalogue.en).sort();
    for (const code of ['ru','uk']) {
        assert.deepEqual(Object.keys(catalogue[code]).sort(),keys,name+': keys of '+code+' differ from en');
    }
    for (const key of keys) {
        const expected=placeholders(forms(catalogue.en[key])[0]);
        for (const code of ['en','ru','uk']) {
            const value=catalogue[code][key];
            assert(typeof value==='string' || (value && typeof value==='object'),name+': '+code+' '+key);
            if (typeof value==='object') {
                // A plural entry must cover every category the language can select.
                const categories=new Intl.PluralRules(code).resolvedOptions().pluralCategories;
                assert.deepEqual(Object.keys(value).sort(),[...categories].sort(),name+': plural forms of '+code+' '+key);
            }
            for (const text of forms(value)) {
                assert(typeof text==='string' && text.trim(),name+': empty value '+code+' '+key);
                assert.equal(text,text.trim(),name+': stray spaces '+code+' '+key);
                assert.deepEqual(placeholders(text),expected,name+': placeholders of '+code+' '+key);
            }
        }
        // English is the neutral fallback, so it must not carry text of another language.
        for (const text of forms(catalogue.en[key])) assert.doesNotMatch(text,cyrillic,name+': en '+key);
    }
    return keys;
}

test('the three dictionaries hold the same keys, placeholders and plural forms',()=>{
    assert.deepEqual(languages,['en','ru','uk']);
    assert.deepEqual(libraryLanguages,languages);
    assert.deepEqual(Object.keys(languageNames),languages);
    const keys=consistent(dictionaries,'player');
    assert(keys.length>200);
    consistent(libraryWords,'library');
    consistent(historyWords,'history');
    // Both pages take the shared words from one place.
    for (const code of languages) for (const [key,value] of Object.entries(historyWords[code])) {
        assert.equal(dictionaries[code][key],value);
        assert.equal(libraryWords[code][key],value);
    }
    assert(Object.values(dictionaries.en).some(value=>typeof value==='object'),'plural entries are in use');
});

test('the agreed terms are used in each language',()=>{
    const terms={
        'phase.brief':['Task','Задача','Завдання'],'phase.result':['Result','Результат','Результат'],
        'chapters.title':['Chapters','Главы','Розділи'],'explorer.title':['Explorer','Проводник','Провідник'],
        'scope.all':['All files','Весь проект','Весь проєкт'],'scope.changed':['Changes','Изменения','Зміни'],
        'version.before':['Before','До','До'],'version.after':['After','После','Після'],
        'version.diff':['Compare','Сравнение','Порівняння'],'discuss':['Discuss','Обсудить','Обговорити'],
        'checks.title':['Checks','Проверки','Перевірки'],'resume':['Back to the walkthrough','К показу','До показу'],
        'agent.send':['Send to agent','Отправить агенту','Надіслати агенту'],
        'summary.title':['Summary','Итог','Підсумок'],
        'summary.status.confirmed':['Confirmed by a test','Подтверждено тестом','Підтверджено тестом'],
        'summary.status.unverified':['Not verified','Не проверено','Не перевірено'],
        'summary.status.partial':['Partly done','Сделано частично','Зроблено частково'],
        'summary.status.differs':['Differs from the task','Расходится с задачей','Розходиться із задачею'],
        'summary.status.failed':['Check failed','Проверка не прошла','Перевірка не пройшла'],
        'summary.status.missing':['Not shown in the result','Не показано в результате','Не показано в результаті'],
        'summary.outside.title':['Outside the agreed criteria','Вне согласованных критериев','Поза узгодженими критеріями'],
        'summary.unexplained.title':['Changed but not explained','Изменено, но не объяснено','Змінено, але не пояснено'],
        'accept.accept':['Accept','Принять','Прийняти'],'accept.rework':['Needs work','На доработку','На доопрацювання'],
        'accept.state.accepted':['Accepted','Принято','Прийнято'],'accept.state.rework':['Needs work','На доработку','На доопрацювання'],
        'accept.copy':['Copy summary','Скопировать итог','Скопіювати підсумок'],
        'accept.clear':['Clear decisions','Сбросить решения','Скинути рішення']
    };
    for (const [key,values] of Object.entries(terms)) languages.forEach((code,i)=>assert.equal(dictionaries[code][key],values[i],code+' '+key));
    // Ukrainian must not keep Russian-only letters.
    for (const catalogue of [dictionaries,libraryWords]) for (const [key,value] of Object.entries(catalogue.uk)) {
        for (const text of forms(value)) assert.doesNotMatch(text,/[ыэъё]/i,'uk '+key);
    }
});

test('every key used by the code and the templates exists',()=>{
    const known=new Set(Object.keys(dictionaries.en));
    const used=new Set();
    const html=read('index.html');
    for (const match of html.matchAll(/data-t(?:-title|-placeholder|-aria|-alt)?="([^"]+)"/g)) used.add(match[1]);
    assert(used.size>40);
    assert.doesNotMatch(html,cyrillic,'the template keeps neutral English only');
    assert.match(html,/<html lang="en">/);
    const prefixes=new Set();
    for (const name of ['player.js','checks.js','summary.js','decisions.js','help.js','agent.js','dictation.js','offline.js']) {
        const source=read(name);
        assert.doesNotMatch(source,cyrillic,name+' still has hard-coded text');
        for (const argument of firstArguments(source)) {
            // Literals compared with === are values of the code, not keys.
            const literals=[...argument.matchAll(/([!=]==\s*)?'([\w.]+)'/g)].filter(match=>!match[1]).map(match=>match[2]);
            const prefix=literals.find(text=>text.endsWith('.'));
            if (prefix) prefixes.add(prefix);
            else literals.filter(text=>!text.startsWith('.')).forEach(key=>used.add(key));
        }
        // Keys kept in a table and passed to t() by name.
        for (const match of source.matchAll(/'((?:dictation|offline)\.\w+)'/g)) used.add(match[1]);
    }
    const unknown=[...used].filter(key=>!known.has(key));
    assert.deepEqual(unknown,[]);
    // Keys built at run time. Each family is listed here so that a missing member is caught.
    const families={
        'phase.':['brief','result'],'scene.':['clip','page','clip.hint','page.hint'],
        'theme.':['workbench','focus','review','workbench.hint','focus.hint','review.hint'],
        'check.':['passed','failed','error','skipped','stale','missing','invalid','author','imported','requested'],
        'agent.':['sending','queued','received','offline','rejected'],
        'summary.part.':['confirmed','failed','differs','partial','missing','unverified'],
        'summary.status.':['confirmed','failed','differs','partial','missing','unverified'],
        'accept.state.':['accepted','rework','none','despite'],'agreement.kind.':['added','removed','reworded'],
        'accept.sent.':['sending','queued','received','answered','offline','rejected','stale'],
        'idea.':['origin','verify','improve'],'discussion.':['agent.title','agent.text','manual.title','manual.text'],
        'draft.':['question','reply','decision','export'].flatMap(kind=>['title','send','hint'].map(part=>kind+'.'+part))
    };
    assert.deepEqual([...prefixes].sort(),Object.keys(families).sort());
    for (const [prefix,members] of Object.entries(families)) for (const member of members) {
        assert(known.has(prefix+member),'missing '+prefix+member);
        used.add(prefix+member);
    }
    // The shared words are read by history.js itself.
    for (const key of Object.keys(historyWords.en)) used.add(key);
    const unused=[...known].filter(key=>!used.has(key));
    assert.deepEqual(unused,[],'keys no code refers to');
});

test('the library page marks only keys of its own dictionary',()=>{
    const html=read('library.html');
    const keys=[...html.matchAll(/data-t(?:-placeholder|-aria)?="([^"]+)"/g)].map(match=>match[1]);
    assert(keys.length>15);
    for (const key of keys) assert(Object.hasOwn(libraryWords.en,key),key);
    assert.match(html,/<html lang="en">/);
    // The only other languages in the file are the language names and the no-script notice.
    const visible=html.replace(/<noscript>[^]*<\/noscript>/,'').replace(/<option value="(ru|uk)"[^>]*>[^<]*<\/option>/g,'');
    assert.doesNotMatch(visible,cyrillic);
    assert.doesNotMatch(read('library.js').replace(/export const words=\{[^]*?\n\};/,''),cyrillic);
});

test('t falls back to English, then to the key, and never prints undefined',()=>{
    try {
        setLanguage('uk');
        dictionaries.en['test.only']='Only {name}';
        assert.equal(t('test.only',{name:'here'}),'Only here');
        dictionaries.en['test.plural']={one:'{count} item',other:'{count} items'};
        // A text found only in English follows the English plural rule.
        assert.equal(t('test.plural',{count:3}),'3 items');
        assert.equal(t('test.plural',{count:1}),'1 item');
        assert.equal(t('no.such.key'),'no.such.key');
        assert.equal(t('toString'),'toString');
        assert.equal(t('check.outcome'),'Для тієї версії — {outcome}');
        assert.equal(t('check.outcome',{outcome:null}),'Для тієї версії — {outcome}');
        for (const key of Object.keys(dictionaries.en)) assert.doesNotMatch(t(key,{count:2}),/undefined|null|\[object/);
    } finally {
        delete dictionaries.en['test.only'];
        delete dictionaries.en['test.plural'];
        setLanguage('en');
    }
});

test('plural forms and numbers follow the chosen language',()=>{
    try {
        setLanguage('en');
        assert.equal(t('code.above',{count:1}),'↑ 1 more line above');
        assert.equal(t('code.above',{count:15}),'↑ 15 more lines above');
        assert.equal(t('tree.paths',{count:1200,code:3}),'1,200 paths · 3 with code');
        assert.equal(number(0.75),'0.75');
        assert.equal(speechLanguage(),'en-US');
        setLanguage('ru');
        assert.deepEqual([1,2,5,21,22,25].map(count=>t('code.above',{count})),[
            '↑ Ещё 1 строка выше','↑ Ещё 2 строки выше','↑ Ещё 5 строк выше',
            '↑ Ещё 21 строка выше','↑ Ещё 22 строки выше','↑ Ещё 25 строк выше']);
        assert.equal(number(0.75),'0,75');
        assert.equal(t('stats.threads',{count:0}),'веток обсуждения');
        assert.equal(speechLanguage(),'ru-RU');
        setLanguage('uk');
        assert.deepEqual([1,3,7].map(count=>t('code.below',{count})),['↓ Ще 1 рядок нижче','↓ Ще 3 рядки нижче','↓ Ще 7 рядків нижче']);
        assert.equal(t('stats.resultChapters',{count:4}),'розділи результату');
        assert.equal(speechLanguage(),'uk-UA');
        assert.equal(setLanguage('de'),'en');
        assert.equal(language(),'en');
    } finally {
        setLanguage('en');
    }
});

test('language choice: saved, then the built file, then the browser, then English',()=>{
    assert.equal(chooseLanguage('uk','ru',['en-US']),'uk');
    assert.equal(chooseLanguage(null,'ru',['en-US']),'ru');
    assert.equal(chooseLanguage('de','ru',['en-US']),'ru');
    assert.equal(chooseLanguage(null,undefined,['de-DE','uk-UA','ru']),'uk');
    assert.equal(chooseLanguage(null,'RU',['ru-RU']),'ru');
    assert.equal(chooseLanguage(null,'fr',['fr-FR','de']),'en');
    assert.equal(chooseLanguage(undefined,undefined,undefined),'en');
    assert.equal(chooseLanguage({},42,[null,7,'UK']),'uk');
});

test('checks and history follow the language',()=>{
    const checks=[{origin:'author',status:'passed',name:'Manual',revision:'worktree-'+'a'.repeat(64)},
        {origin:'imported',status:'stale',applicability:'stale',outcome:'failed',name:'<b>',revision:'b'.repeat(40)}];
    const item={name:'one.html',updatedAt:'2026-12-25T10:00:00Z',
        summary:{id:'id',title:'T',project:'P',task:'A-1',worktree:true,brief:1,result:4}};
    const state=new Map([['dash-review.position.id',{phase:'result',index:2,p:0.1}],['dash-review.branches.id',[{unread:false}]]]);
    const storage={getItem:key=>JSON.stringify(state.get(key))};
    const escape=text=>String(text).replaceAll('<','&lt;');
    try {
        setLanguage('en');
        assert.match(checksView(checks,escape),/Stated by the author · Working copy a{12}/);
        assert.match(checksView(checks,escape),/For that version — failed/);
        assert.doesNotMatch(checksView(checks,escape),/<b>/);
        // The label names what it counts: checks out of all the checks, with a short form and a sign for a narrow header.
        assert.deepEqual(checkSummary(checks),{label:'Checks · 1 of 2 unconfirmed',short:'1/2',sign:'ask',problem:false});
        assert.deepEqual(checkSummary([{status:'failed'},{status:'invalid'},{status:'error'},{status:'stale'},{status:'passed'}]),
            {label:'Checks · 3 of 5 failing',short:'3/5',sign:'cross',problem:true});
        assert.deepEqual(checkSummary([{status:'passed'},{status:'skipped'}]),{label:'Checks · 2',short:'2',sign:'check',problem:false});
        assert.doesNotMatch(checksView([{origin:'author',status:'odd',name:'N'}],escape),/undefined/);
        setLanguage('ru');
        assert.match(checksView(checks,escape),/Со слов автора · Рабочая копия a{12}/);
        assert.match(checksView(checks,escape),/Для той версии — не пройден/);
        assert.equal(checkSummary([]).label,'Проверки · 0');
        assert.equal(checkSummary([{status:'failed'},{status:'passed'}]).label,'Проверки · не прошли 1 из 2');
        assert.equal(checkSummary(checks).label,'Проверки · без подтверждения 1 из 2');
        setLanguage('uk');
        assert.match(checksView(checks,escape),/Зі слів автора · Робоча копія a{12}/);
        assert.equal(checkSummary(checks).label,'Перевірки · без підтвердження 1 з 2');
        assert.equal(checkSummary([{status:'error'}]).label,'Перевірки · не пройшли 1 з 1');
    } finally {
        setLanguage('en');
    }
    assert.equal(historyItem(item,storage).progress,'Result · 3 / 4 · Threads · 1');
    assert.equal(historyItem(item,storage,'ru').progress,'Результат · 3 / 4 · Веток · 1');
    assert.equal(historyItem(item,storage,'uk').context,'P · A-1 · Робоча копія');
    assert.equal(historyItem(item,storage,'xx').context,'P · A-1 · Working copy');
    assert.equal(historyItem(item,undefined,'uk').progress,'Завдання і результат');
    // The day depends on the time zone of the machine, the notation does not.
    assert.match(historyItem({...item,summary:undefined},storage,'ru').context,/^\d\d\.12\.2026$/);
    assert.match(historyItem({...item,summary:undefined},storage,'en').context,/^12\/\d\d\/2026$/);
});
