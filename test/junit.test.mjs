import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,writeFileSync,rmSync,linkSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {importJUnit} from '../src/junit.mjs';
import {parseEvidence,bindChecks} from '../src/evidence.mjs';

const revision='a'.repeat(40),observedAt='2026-12-25T12:00:00Z';
const suite=(cases,attrs='')=>'<testsuite '+attrs+'>'+cases+'</testsuite>';
const item=(name,children='',attrs='')=>'<testcase classname="Orders" name="'+name+'" '+attrs+'>'+children+'</testcase>';
const good=suite(item('cancel'));

function fixture(t) {
    const dir=mkdtempSync(join(tmpdir(),'dash-review-junit-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const path=join(dir,'test report.xml');
    const read=(xml,options={})=>{
        writeFileSync(path,xml);
        return importJUnit({path,revision,observedAt,...options});
    };
    return {path,read};
}

test('imports exact identities and statuses across nested suites while dropping untrusted details',t=>{
    const {read}=fixture(t);
    const xml=`<?xml version="1.0" encoding="utf-8"?>
        <testsuites tests="4" failures="1" errors="1" skipped="1" disabled="0">
          <testsuite name="private" file="private" tests="4" time="1.50">
            <properties><property name="private" value="private"/></properties>
            <testsuite name="child" assertions="5" tests="2" failures="1">
              <testcase name="cancel" classname="Orders" time=".05" file="private" line="10"/>
              <testcase classname="Orders" name="отказ &amp; возврат">
                <failure type="private" message="private"><![CDATA[private]]></failure>
                <system-out>private</system-out>
              </testcase>
            </testsuite>
            <testcase classname="App.Orders" name="cancel"><error message="private">private</error></testcase>
            <testcase classname="Orders" name="old" status="skipped"><skipped/></testcase>
            <system-err>private</system-err>
          </testsuite>
        </testsuites>`;
    const report=read(xml,{run:'local.123'});
    const tests=[['Orders::cancel','passed'],['Orders::отказ & возврат','failed'],
        ['App.Orders::cancel','error'],['Orders::old','skipped']].map(([scope,status])=>({
            id:'junit-'+createHash('sha256').update(scope).digest('hex'),scope,status
        }));
    assert.deepEqual(report,{version:1,revision,observedAt,run:'local.123',tests});
    assert(!JSON.stringify(report).includes('private'));
    const rerun=read(suite(item('cancel','<failure/>','status="run"')),{revision:'worktree-'+'b'.repeat(64)});
    assert.deepEqual(rerun.tests,[{...tests[0],status:'failed'}]);
    assert(!Object.hasOwn(rerun,'run'));
});

test('evidence binding catches stale revisions, missing tests and a substituted scope',t=>{
    const {read}=fixture(t);
    const report=read(good);
    const evidence=parseEvidence(Buffer.from(JSON.stringify(report)));
    const {id:ref,scope}=report.tests[0];
    const state=(head,changes={})=>bindChecks({checks:[{name:'Order',ref,scope,...changes}]},head,evidence).checks[0].status;
    assert.equal(state(revision),'passed');
    assert.equal(state('b'.repeat(40)),'stale');
    assert.equal(state(revision,{scope:'Orders::another'}),'invalid');
    assert.equal(state(revision,{ref:'absent'}),'missing');
    assert.throws(()=>read(good,{observedAt:'2026-02-30T12:00:00Z'}),/дата/);
    assert.throws(()=>read(good,{revision:'HEAD'}),/отчёт/);
    assert.throws(()=>read(good,{run:'run/path'}),/отчёт/);
    assert.throws(()=>read(suite(item('password=&quot;example&quot;'))),/секрет/);
});

test('unknown and conflicting outcomes cannot silently become a pass',t=>{
    const {read}=fixture(t);
    for(const xml of [
        suite(item('x','','status="unknown"')),suite(item('x','<skipped/>','status="passed"')),
        suite(item('x','<failure/><error/>')),suite(item('x','<failure/><failure/>')),
        suite(item('x','<flakyFailure/>')),suite(item('x','','result="failed"')),
        suite(item('x','failed')),suite(item('x','<system-out><failure/></system-out>')),
        suite(item('x','','status="passed" status="failed"')),suite(item('x'),'failures="1"'),
        suite(item('x','<error/>'),'errors="0"'),suite(item('x','<skipped/>'),'skipped="0"'),
        suite(good,'tests="2"'),suite(good,'tests="-1"'),suite(good,'disabled="1"'),
        '<testsuites tests="2">'+good+'</testsuites>',suite('<testcase name="no-owner"/>'),
        suite('<testcase name="a" classname="A::B"/>'),suite('<testcase classname="Orders"/>'),
        suite(item('x&#xA;z')),suite(item('a'.repeat(293))),suite(item(' padded '))
    ]) assert.throws(()=>read(xml),/JUnit/);
});

test('malformed, unbounded and unsupported XML fails with no document content in the diagnostic',t=>{
    const {read}=fixture(t);
    for(const xml of [
        good.slice(0,-1),good+good,'<testsuite/>','<testsuites/>',
        '<!DOCTYPE testsuite>'+good,
        '<!DOCTYPE testsuite [<!ENTITY x "private">]>'+suite(item('&x;')),
        '<!DOCTYPE testsuite SYSTEM "urn:blocked">'+good,
        '<?private value?>'+good,'<?xml version="1.0" encoding="latin1"?>'+good,
        suite('<testcase name="private" classname="Orders"><private/></testcase>'),
        Buffer.from(good,'utf16le'),Buffer.concat([Buffer.from(good),Buffer.from([255])]),
        '<testsuite>'.repeat(32)+item('x')+'</testsuite>'.repeat(32),
        suite('<system-out/>'.repeat(25000)+item('x')),
        suite(Array.from({length:5001},(_,i)=>item('case'+i)).join(''))
    ]) assert.throws(()=>read(xml),error=>/JUnit/.test(error.message) && !error.message.includes('private'));
});

// Trimmed to the shape Codeception 5.4 writes: `class` without `classname`, `feature`, `useless`.
const codeception=(ledger='<failure type="private">private</failure>')=>`<?xml version="1.0" encoding="UTF-8"?>
<testsuites>
  <testsuite name="Tests.Functional" tests="7" assertions="6" errors="1" failures="1" skipped="1" useless="0" time="0.06">
    <testcase name="formPageIsServed" class="Tests\\Functional\\OrderCest" file="/private/OrderCest.php" feature="form page is served" time="0.02" assertions="2"/>
    <testcase name="ledgerAmount" class="Tests\\Functional\\OrderCest" file="/private/OrderCest.php" feature="ledger amount" assertions="1">${ledger}</testcase>
    <testcase name="invalidQuantity" class="Tests\\Functional\\OrderCest" file="/private/OrderCest.php" feature="invalid quantity | 0" assertions="1"/>
    <testcase name="invalidQuantity" class="Tests\\Functional\\OrderCest" file="/private/OrderCest.php" feature="invalid quantity | -1" assertions="1"/>
    <testcase name="bulkDiscountIsPending" class="Tests\\Functional\\OrderCest" file="/private/OrderCest.php" feature="bulk discount is pending" assertions="0">
      <skipped/>
    </testcase>
    <testcase name="missingOrder" class="Tests\\Functional\\OrderCest" file="/private/OrderCest.php" feature="missing order" assertions="0">
      <error type="private">private
/private/OrderCest.php:52</error>
    </testcase>
    <testcase name="testQuote" class="Tests\\Functional\\PricingTest" file="/private/PricingTest.php" time="0.002" assertions="1"/>
  </testsuite>
</testsuites>`;
const pairs=report=>report.tests.map(({scope,status})=>[scope,status]);

test('imports a stock Codeception report: class, feature, useless and repeated example names',t=>{
    const {read}=fixture(t);
    const cest='Tests\\Functional\\OrderCest::',report=read(codeception());
    assert.deepEqual(pairs(report),[[cest+'formPageIsServed','passed'],[cest+'ledgerAmount','failed'],
        [cest+'invalidQuantity [invalid quantity | 0]','passed'],[cest+'invalidQuantity [invalid quantity | -1]','passed'],
        [cest+'bulkDiscountIsPending','skipped'],[cest+'missingOrder','error'],
        ['Tests\\Functional\\PricingTest::testQuote','passed']]);
    assert(!JSON.stringify(report).includes('private'));
    for(const {id,scope} of report.tests) assert.equal(id,'junit-'+createHash('sha256').update(scope).digest('hex'));
    // Another run of the same tests keeps every id. Only the outcome follows the report.
    const rerun=read(codeception('').replace('failures="1"','failures="0"'));
    assert.deepEqual(rerun.tests,report.tests.map(entry=>entry.scope===cest+'ledgerAmount'?{...entry,status:'passed'}:entry));
});

test('repeated names take feature first and the document ordinal last',t=>{
    const {read}=fixture(t);
    const same=(feature,children='')=>item('cancel',children,feature===undefined?'':'feature="'+feature+'"');
    assert.deepEqual(pairs(read(suite(same()+same(undefined,'<failure/>')+item('other')))),
        [['Orders::cancel #1','passed'],['Orders::cancel #2','failed'],['Orders::other','passed']]);
    assert.deepEqual(pairs(read(suite(same('a')+same('b','<error/>')+same('a','<skipped/>')+same()))),
        [['Orders::cancel [a] #1','passed'],['Orders::cancel [b]','error'],['Orders::cancel [a] #2','skipped'],['Orders::cancel','passed']]);
    // A feature is read only when names repeat, and an existing report keeps its ids.
    assert.deepEqual(pairs(read(suite(same(' ignored ')))),[['Orders::cancel','passed']]);
    assert.throws(()=>read(suite(same(' a')+same('b'))),/JUnit · строка 1, позиция 13 · у testcase атрибут feature/);
    assert.throws(()=>read(suite(same()+same()+'\n'+item('cancel #2'))),/JUnit · строка 2, позиция 1 · у testcase имя .* совпало/);
});

test('a file names the owner only when it cannot be confused with another file or class',t=>{
    const {read}=fixture(t);
    const cept=(name,file,attrs='')=>'<testcase name="'+name+'" file="'+file+'" '+attrs+'/>';
    assert.deepEqual(pairs(read(suite(cept('a','/private/tests/LoginCept.php')+cept('b','C:\\private\\Other.feature')+
        cept('c','/private/tests/LoginCept.php')+cept('d','/private/Ignored.php','class="Named"')))),
        [['LoginCept::a','passed'],['Other::b','passed'],['LoginCept::c','passed'],['Named::d','passed']]);
    for(const xml of [suite(cept('a','/one/Login.php')+'\n'+cept('b','/two/Login.php')),
        suite(item('a')+'\n'+cept('b','/private/Orders.php'))])
        assert.throws(()=>read(xml),/JUnit · строка 2, позиция 1 · у testcase нет атрибутов classname и class, а имя из file совпадает/);
    assert.throws(()=>read(suite(cept('a','/private/.php'))),/из file нельзя взять имя/);
    assert.throws(()=>read(suite('<testcase name="a" classname="" class=""/>')),/у testcase нет атрибутов classname, class и file/);
});

test('unneeded attributes are ignored while every outcome other than a clean pass stays visible',t=>{
    const {read}=fixture(t);
    const xml=`<testsuite xmlns:xsi="urn:private" xsi:schema="private" hostname="private" tests="5" errors="1" warnings="1" useless="1" failures="1" skipped="1" custom="1">
        ${item('pass','','timestamp="private" custom="failed"')}${item('fail','<failure custom="private"/>')}
        ${item('risky','<error/>')}${item('warn','<warning>private</warning>')}${item('skip','<skipped/>','status="skipped"')}
        ${item('late','<error/>')}</testsuite>`;
    assert.throws(()=>read(xml),/у testsuite атрибут tests заявляет 5, а по вложенным testcase получается 6/);
    const report=read(xml.replace('tests="5"','tests="6"'));
    assert.deepEqual(pairs(report).map(pair=>pair.join(' ')),
        ['Orders::pass passed','Orders::fail failed','Orders::risky error','Orders::warn error','Orders::skip skipped','Orders::late error']);
    assert(!JSON.stringify(report).includes('private'));
    for(const [xml,message] of [
        [suite(item('x'),'errors="0" useless="1"'),/строка 1, позиция 1 · у testsuite атрибут errors вместе с useless и warnings заявляет 1, а по вложенным testcase получается 0/],
        [suite(item('x'),'warnings="1"'),/у testsuite атрибут errors вместе с useless и warnings заявляет 1/],
        [suite(item('x')+item('y','','outcome="failed"')),/позиция 63 · у testcase атрибут outcome не поддерживается/],
        [suite(item('x','\n<incomplete/>')),/строка 2, позиция 1 · неизвестный элемент внутри testcase · допустимы error, failure, /],
        [suite(item('x','<warning/>','status="failed"')),/у testcase атрибут status="failed" противоречит дочернему элементу warning/],
        [suite(item('x','','status="incomplete"')),/у testcase атрибут status должен быть одним из run, passed, failed, error, skipped/]
    ]) assert.throws(()=>read(xml),message);
});

test('a hostile document is refused with the construct and its position, never with its content',t=>{
    const {read}=fixture(t);
    for(const [xml,message] of [
        ['<!DOCTYPE testsuite SYSTEM "file:///private">'+good,/^JUnit · строка 1, позиция \d+ · объявление DOCTYPE запрещено$/],
        ['<!DOCTYPE testsuite [<!ENTITY private SYSTEM "file:///private">]>'+suite(item('&private;')),/объявление DOCTYPE запрещено$/],
        [suite(item('&private;')),/^JUnit · строка 1, позиция 13 · некорректный XML \(undefined entity\)$/],
        ['<private>'+good+'</private>',/^JUnit · строка 1, позиция 1 · неизвестный элемент в корне документа · допустимы testsuite, testsuites$/],
        [suite('\n<testsuites>'+good+'</testsuites>'),/строка 2, позиция 1 · элемент testsuites внутри testsuite · допустимы/],
        [suite(item('x',item('private'))),/элемент testcase внутри testcase/],
        [suite('<private:testcase classname="Orders" name="private"/>'),/неизвестный элемент внутри testsuite/],
        [suite(item('x','private')),/текст внутри testcase не поддерживается/],
        [good+good,/некорректный XML \(junk after document element\)/],
        [Buffer.concat([Buffer.from(good),Buffer.alloc(2*1024*1024,' ')]),/JUnit · нужен обычный файл до 2048 КиБ/],
        [suite(item('private')+'<testcase/>'),/позиция 69 · у testcase нужен непустой атрибут name/]
    ]) assert.throws(()=>read(xml),error=>message.test(error.message) && !error.message.includes('private'));
    // The parser keeps its own bound and does not rely on the caller. Its refusal is a code with parameters, in no language.
    const direct=spawnSync('/usr/bin/python3',['-I','-B','-S',fileURLToPath(new URL('../src/junit.py',import.meta.url))],
        {input:Buffer.alloc(2*1024*1024+1,' ')});
    assert.deepEqual([direct.status,direct.stdout.toString(),direct.stderr.length],[2,'{"code":"size","limit":2}',0]);
});

// Trimmed to the shape PHPUnit 10.5 writes. The ids are the ones stories already reference.
test('the id scheme of PHPUnit reports stays as published',t=>{
    const {read}=fixture(t);
    const phpunit=(name,children='')=>`<testcase name="${name}" file="/private/OrderFlowTest.php" line="36"
        class="Tests\\Feature\\OrderFlowTest" classname="Tests.Feature.OrderFlowTest" assertions="1" time="0.005">${children}</testcase>`;
    const report=read(`<?xml version="1.0" encoding="UTF-8"?>
<testsuites>
  <testsuite name="/private/phpunit.xml" tests="4" assertions="4" errors="0" failures="1" skipped="0" time="1.17">
    <testsuite name="Tests\\Feature\\OrderFlowTest" file="/private/OrderFlowTest.php" tests="4" assertions="4" errors="0" failures="1" skipped="0" time="1.17">
      ${phpunit('test_order_total_for_two_items')}
      ${phpunit('test_ledger_amount_uses_flat_shipping','<failure type="private">private</failure>')}
      <testsuite name="Tests\\Feature\\OrderFlowTest::test_invalid_quantity_is_rejected" tests="2" assertions="2" errors="0" failures="0" skipped="0" time="0.01">
        ${phpunit('test_invalid_quantity_is_rejected with data set &quot;zero&quot;')}
        ${phpunit('test_invalid_quantity_is_rejected with data set &quot;negative&quot;')}
      </testsuite>
    </testsuite>
  </testsuite>
</testsuites>`);
    const owner='Tests.Feature.OrderFlowTest::';
    assert.deepEqual(report.tests,[
        {id:'junit-485861704c85885e5ceef69f71ea9c52993e14dcef66c9be528687b359d0a61f',scope:owner+'test_order_total_for_two_items',status:'passed'},
        {id:'junit-4b78e7db664685b7e3257a4d5e194297153e81ee48109c75122d724e37df7e29',scope:owner+'test_ledger_amount_uses_flat_shipping',status:'failed'},
        {id:'junit-b0cd9d94616c49b28ec882ab083ec0901fc6108bfce847eb50226db759b86bf2',scope:owner+'test_invalid_quantity_is_rejected with data set "zero"',status:'passed'},
        {id:'junit-86adc9feca4506e58f8ff171f9ba40faad64234c6d9421ff0629af96c3b839e8',scope:owner+'test_invalid_quantity_is_rejected with data set "negative"',status:'passed'}
    ]);
});

test('input size and link checks take place before parsing',t=>{
    const {path,read}=fixture(t);
    assert.throws(()=>read(Buffer.alloc(2*1024*1024+1)),/обычный файл/);
    const linked=path+'.linked',symbolic=path+'.symlink';
    writeFileSync(path,good);
    symlinkSync(path,symbolic);
    assert.throws(()=>importJUnit({path:symbolic,revision,observedAt}),/обычный файл/);
    linkSync(path,linked);
    assert.throws(()=>importJUnit({path:linked,revision,observedAt}),/обычный файл/);
});

test('rejects an oversized evidence document even when XML and parser output fit',t=>{
    const {read}=fixture(t);
    const prefix='я'.repeat(46)+'x'.repeat(240);
    const xml=suite(Array.from({length:5000},(_,i)=>item(prefix+i)).join(''));
    assert(Buffer.byteLength(xml)<2*1024*1024);
    assert.throws(()=>read(xml),/Отчёт больше 2 МиБ/);
});
