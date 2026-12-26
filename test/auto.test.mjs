import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {rmSync, symlinkSync, unlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import {sampleRepo} from '../examples/dashboard/demo.mjs';
import {autoReview, autoStory, readTaskMarkdown} from '../src/auto.mjs';
import {buildStory} from '../src/build.mjs';
import {parseStory} from '../src/story.mjs';

const rule = 'src/orders.js', tests = 'test/orders.test.js';
function fixture(t) {
    const repo = sampleRepo();
    t.after(() => rmSync(repo, {recursive:true, force:true}));
    const git = (...args) => execFileSync('/usr/bin/git', ['-c','core.hooksPath=/dev/null',...args], {
        cwd:repo, env:{PATH:'/usr/bin:/bin', GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:'/dev/null',
            GIT_ALLOW_PROTOCOL:'', GIT_AUTHOR_NAME:'Fixture', GIT_AUTHOR_EMAIL:'test@example.invalid',
            GIT_COMMITTER_NAME:'Fixture', GIT_COMMITTER_EMAIL:'test@example.invalid'}
    });
    const commit = () => { git('add','-A'); git('commit','-m','Fixture'); };
    const write = (path,text) => writeFileSync(join(repo,path),text);
    const generate = options => autoStory({repo, paths:[rule,tests], ...options});
    return {repo, generate, write, commit};
}
// Written with a marker so that this file itself holds no key-value pair.
const seed = "<?php\nreturn ['@p' => 'S3cr3tPassw0rd!'];\n".replace('@p', 'password');

test('pins both commits, describes only selected changes and never copies the checkout or source lines', t => {
    const {generate, write} = fixture(t);
    const options = {paths:[rule], project:'Sample', task:'WEB-42'};
    const story = generate(options);
    write(rule, 'function checkoutOnly() {}');
    assert.deepEqual(generate(options), story);
    assert.equal(story.task, 'WEB-42');
    assert.equal(story.project, 'Sample');
    assert.match(story.head, /^[a-f0-9]{40}$/);
    assert.match(story.base, /^[a-f0-9]{40}$/);
    assert.equal(story.brief, undefined);
    assert.equal(story.result.length, 1);
    assert.equal(story.result[0].view, 'diff');
    assert.equal(story.result[0].line, 2);
    assert.match(story.result[0].text, /canCancel/);
    assert.match(story.source, /1 из 2/);
    assert.doesNotMatch(JSON.stringify(story), /checkoutOnly|return|packing|delivered|orders\.test|criterion|checks/);
});

test('extracts task criteria, links explicit paths independently of order and keeps checked boxes unverified', t => {
    const {generate} = fixture(t);
    const markdown = ['# Отмена заказа','Сохранить совместимость.','## Критерии',
        '- [x] Добавить примеры в \x60test/orders.test.js\x60.',
        '- [ ] Обновить (src/orders.js).','~~~js','- [ ] ignored','~~~'].join('\r\n');
    const story = generate({markdown});
    assert.equal(story.title, 'Отмена заказа');
    assert.match(story.source, /Сохранить совместимость/);
    assert.equal(story.brief.length, 2);
    assert.equal(story.brief[0].path, rule);
    assert.match(story.brief[0].note, /ориентира/);
    assert.deepEqual(story.result.map(ch => ch.criterion), [2,1]);
    assert.equal(story.result[1].view, 'after');
    assert.match(story.result[1].text, /6/);
    assert.doesNotMatch(JSON.stringify(story), /ignored|checks|passed/);
    const only = generate({markdown, phase:'result', title:'Другой заголовок'});
    assert.equal(only.title, 'Другой заголовок');
    assert.equal(only.brief, undefined);
    assert.equal(only.result[0].criterion, undefined);
});

test('leaves ambiguous and partial path matches unbound', t => {
    const {generate} = fixture(t);
    const markdown = ['- [ ] src/orders.js','- [ ] ./src/orders.js',
        '- [ ] other/test/orders.test.js, orders.test.js, test/orders.test.js.map'].join('\n');
    const {result} = generate({markdown});
    assert.deepEqual(result.map(ch => ch.criterion), [null,null]);
    assert.match(result[0].detail, /нескольких/);
    assert.match(result[1].detail, /нет явной/);
});

test('supports a task before development and rejects a missing baseline or empty result', t => {
    const {generate} = fixture(t);
    const story = generate({phase:'brief', markdown:'# Заказ\nПроверить src/orders.js и test/orders.test.js.'});
    assert.equal(story.base, story.head);
    assert.equal(story.result, undefined);
    assert.equal(story.brief[0].tabs[0].path, tests);
    assert.equal(story.brief[0].view, 'before');
    assert.throws(() => generate({phase:'brief'}), /заголовок/);
    assert.throws(() => generate({phase:'both', paths:[tests], markdown:'# Проверка'}), /исходной/);
    assert.throws(() => generate({base:'HEAD'}), /нет изменений/);
    assert.throws(() => generate({phase:'invalid'}), /этап/);
});

test('reports named declarations, largest edit, normalized lines, removal and empty files without inventing symbols', t => {
    const {repo, generate, write, commit} = fixture(t);
    const php = value => '<?php\nclass Calculator { function same(){return 0;} function total(){return ' + value + ';} }\n';
    write('calc.php',php(1));
    write('cart.ts','// before\nconst cost = (n:number) => {\n  return n;\n};\n');
    write('notes','keep\r\n');
    write('end','keep\ndeleted\n');
    commit();
    write('calc.php',php(2));
    write('cart.ts','// after\nconst cost = (n:number) => {\n  const rate = 2;\n  return n * rate;\n};\n');
    write('notes','keep\n');
    write('end','keep\n');
    write('empty','');
    write('plain.txt','function pretend() {}');
    unlinkSync(join(repo,tests));
    commit();
    const paths = ['calc.php','cart.ts','notes','end','empty','plain.txt',tests,rule];
    const {result} = generate({paths});
    assert.deepEqual(result.map(ch => ch.path), paths.slice(0,-1));
    assert.match(result[0].text, /total/);
    assert.match(result[1].text, /3.*2.*cost/);
    assert.match(result[1].note, /2.*1/);
    assert.equal(result[1].line, 3);
    assert.match(result[2].text, /совпадает/);
    assert.equal(result[2].view, 'after');
    assert.equal(result[3].line, 1);
    assert.match(result[4].text, /пуст/);
    assert.equal(result[6].view, 'before');
    assert.doesNotMatch(JSON.stringify(result), /same|return|rate|pretend|canCancel/);
});

test('refuses unsafe task files, invalid Markdown, apparent secrets and excessive criteria', t => {
    const {repo, generate, write} = fixture(t);
    const path = join(repo,'task.md');
    write('task.md','# Заказ');
    assert.equal(readTaskMarkdown(path), '# Заказ');
    symlinkSync(path, path + '.link');
    assert.throws(() => readTaskMarkdown(path + '.link'), /обычный/);
    write('task.md',Buffer.from([255]));
    assert.throws(() => readTaskMarkdown(path), /UTF-8/);
    write('task.md',Buffer.alloc(65537));
    assert.throws(() => readTaskMarkdown(path), /64/);
    assert.throws(() => generate({markdown:'password = "fixture"'}), /секрет/);
    assert.throws(() => generate({markdown:'- [ ]'}), /Пустой/);
    assert.throws(() => generate({markdown:'~~~js\nfoo'}), /блок кода/);
    assert.throws(() => generate({markdown:'- [ ] пункт\n'.repeat(101)}), /100/);
});

test('skips files refused by a filter, reports each reason and fails only when nothing is left', t => {
    const {repo, write, commit} = fixture(t);
    write('seed.php', seed);
    write('User.php', "<?php\nclass User { protected $casts = ['@p' => 'hashed']; }\n".replace('@p', 'password'));
    write('secrets.json', '{}');
    write('logo.png', Buffer.from([137,80,78,71,0,255]));
    commit();
    const paths = [rule, 'seed.php', 'secrets.json', 'User.php', '.env', 'logo.png', 'absent.js'];
    const {story, data, skipped} = autoReview({repo, paths, base:'HEAD~2'});
    assert.deepEqual(story.files, [rule, 'User.php']);
    assert.deepEqual(story.result.map(ch => ch.path), [rule, 'User.php']);
    assert.deepEqual(Object.keys(data.sources), [rule, 'User.php']);
    assert.match(story.source, /Не показано из-за фильтров файлов — 5/);
    const reasons = Object.fromEntries(skipped.map(item => [item.path, item.reason]));
    assert.deepEqual(Object.keys(reasons).sort(), ['.env', 'absent.js', 'logo.png', 'secrets.json', 'seed.php']);
    assert.match(reasons['seed.php'], /секрет в строке 2 \(значение похоже/);
    assert.match(reasons['secrets.json'], /имя похоже на хранилище/);
    assert.match(reasons['.env'], /скрытый путь/);
    assert.match(reasons['logo.png'], /не является текстом UTF-8/);
    assert.match(reasons['absent.js'], /нет в выбранных ревизиях/);
    assert.doesNotMatch(JSON.stringify([story, skipped]), /S3cr3t/);
    assert.throws(() => autoReview({repo, paths:['seed.php', '.env'], base:'HEAD~2'}),
        error => /Ни один выбранный файл/.test(error.message) && /«seed\.php» отклонён: возможен секрет в строке 2/.test(error.message) &&
            /«\.env» отклонён: скрытый путь/.test(error.message) && !error.message.includes('S3cr3t'));
    // A longer list is no longer an error for the summary: see the next test. The hard cap still is.
    assert.throws(() => autoReview({repo, paths:Array.from({length:401}, (_, i) => 'f' + i + '.js')}), /401.*400/);

    // Only the operator's argument lifts the heuristic. The request and the story cannot.
    const allowed = autoReview({repo, paths:[rule, 'seed.php'], base:'HEAD~2'}, {allowSecretLike:['seed.php']});
    assert.deepEqual(allowed.skipped, []);
    assert.deepEqual(allowed.story.files, [rule, 'seed.php']);
    assert.equal(autoReview({repo, paths:[rule, 'seed.php'], base:'HEAD~2', allowSecretLike:['seed.php']}).skipped.length, 1);
    assert.throws(() => buildStory(allowed.story, {repo}), /^Error: Файл «seed\.php» отклонён: возможен секрет в строке 2 \(значение похоже/);
    assert.throws(() => parseStory(Buffer.from(JSON.stringify({...allowed.story, allowSecretLike:['seed.php']}))), /allowSecretLike/);
    assert.equal(buildStory(allowed.story, {repo, allowSecretLike:['seed.php']}).id, allowed.data.id);
    assert.throws(() => buildStory({...allowed.story, files:[rule, 'secrets.json']}, {repo, allowSecretLike:['secrets.json']}),
        /«secrets\.json» отклонён: имя похоже/);

    // Uncommitted files follow the same rules.
    write('draft.php', seed);
    write(rule, 'export function canCancel() { return false; }\n');
    const local = autoReview({repo, paths:[rule, 'draft.php'], worktree:true});
    assert.deepEqual(local.story.files, [rule]);
    assert.deepEqual(local.skipped.map(item => item.path), ['draft.php']);
    assert.match(local.skipped[0].reason, /^возможен секрет в строке 2 \(значение похоже/);
    assert.equal(buildStory(local.story, {repo, worktree:true}).head, local.story.head);
});

test('labels a review without a task by its revisions instead of repeating the project', t => {
    const {repo} = fixture(t);
    const {story, data} = autoReview({repo, paths:[rule]});
    assert.match(story.task, /^[a-f0-9]{7}\.\.[a-f0-9]{7}$/);
    assert.equal(story.task, story.base.slice(0,7) + '..' + story.head.slice(0,7));
    assert.notEqual(data.task, data.project);
    assert.equal(autoReview({repo, paths:[rule], phase:'brief', title:'Задача'}).story.task, story.head.slice(0,7));
    assert.equal(autoReview({repo, paths:[rule], task:'WEB-42'}).data.task, 'WEB-42');
});
