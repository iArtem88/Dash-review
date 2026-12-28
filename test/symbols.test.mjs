import test from 'node:test';
import assert from 'node:assert/strict';
import {createResolver, listDeclarations} from '../src/symbols.mjs';

function lookup(path,text) {
    const resolve = createResolver();
    return symbol => resolve({path,text,symbol});
}

test('PHP uses the identifier line and the complete active namespace',()=>{
    const line = lookup('src/Order.php',[
        '<?php', 'namespace App\\Domain\\Orders;', 'use Vendor\\Order as Legacy;',
        '#[Example]', 'final class Order extends Legacy {',
        '   #[Action]', '   public function', '       &canCancel(): bool {', '       return true;', '   }', '}',
        'function cancel() {}', 'namespace Other;', 'class Order { function canCancel() {} }'
    ].join('\r\n'));
    assert.equal(line('App\\Domain\\Orders\\Order'),5);
    assert.equal(line('\\App\\Domain\\Orders\\Order::canCancel'),8);
    assert.equal(line('App\\Domain\\Orders\\cancel'),12);
    assert.equal(line('Other\\Order::canCancel'),14);
    for (const name of ['Legacy','canCancel','Other\\Order::cancancel','App\\Domain\\Orders\\Order::canCancel()']) {
        assert.throws(()=>line(name),/не найдено/);
    }
    // The namespace may be left out while exactly one declaration of the file ends with the name. Two namespaces
    // with the same class are an ambiguity, and a member never stands without its container.
    assert.equal(line('cancel'),12);
    assert.equal(line('Orders\\cancel'),12);
    assert.throws(()=>line('Order::canCancel'),/Неоднозначное/);
    assert.throws(()=>line('Order'),/Неоднозначное/);
    // A miss names what the file does declare.
    assert.throws(()=>line('Legacy'),/В этой версии файла объявлены: App\\Domain\\Orders\\Order, App\\Domain\\Orders\\Order::canCancel, /);
});

test('PHP scopes braced and global namespaces and ignores calls, comments and unnamed containers',()=>{
    const line = lookup('code.PHP',[
        '<?php', 'namespace A {',
        '    interface I { public function run(); }',
        '    trait T { function run() {} }',
        '    enum E { case One; function run() {} }',
        '    $x = new class { function hidden() {} };',
        '    function outer() { function nested() {} }',
        '}', 'namespace {', '    function run() {}', '    // class Shadow {}',
        '    $v = "class Fake {}";', '    called();', '}'
    ].join('\n'));
    assert.equal(line('A\\I::run'),3);
    assert.equal(line('A\\T::run'),4);
    assert.equal(line('A\\E::run'),5);
    assert.equal(line('A\\outer'),7);
    assert.equal(line('run'),10);
    for (const symbol of ['A\\hidden','A\\nested','A\\run','Shadow','Fake','called']) {
        assert.throws(()=>line(symbol),/не найдено/);
    }
});

test('PHP rejects ambiguous declarations, including two on the same line',()=>{
    const line = lookup('api.php','<?php class A { function f(){} function f(){} } function g(){} function g(){}');
    assert.throws(()=>line('A::f'),/Неоднозначное/);
    assert.throws(()=>line('g'),/Неоднозначное/);
});

test('a resolver indexes both versions and keeps syntax errors local to the input',()=>{
    const resolve = createResolver();
    const line = text => resolve({path:'a.php',text,symbol:'item'});
    const old = '<?php\nfunction item() {}';
    assert.equal(line(old),2);
    assert.equal(line('<?php\n// 📎\n\nfunction item() {}'),4);
    assert.throws(()=>line('<?php'),/не найдено/);
    assert.throws(()=>line(old+'\nclass Invalid {'),/Синтаксическая/);
    assert.equal(line(old),2);
    assert.throws(()=>resolve({path:'a.rb',text:old,symbol:'item'}),/типа файла/);
    assert.throws(()=>line(null),/Проверьте/);
});

test('JS and TS support module declarations, single function bindings and direct methods',()=>{
    const line = lookup('index.mts',[
        'export interface Route {', '    match(): boolean;', '}',
        'export type Filter = string;', 'enum Codes { A, B }',
        'export default class Router {', '    constructor() {}', '    #lookup() {}',
        '    async route() {}', '    ["computed"]() {}', '}',
        'export const go = (path: string) => path;', 'const run = function internal() {};',
        'export function start() { function local() {} }', 'const group = () => {}, other = () => {};',
        'function ended() {}'
    ].join('\n'));
    for (const [name,number] of Object.entries({Route:1,'Route::match':2,Filter:4,Codes:5,Router:6,
        'Router::constructor':7,'Router::#lookup':8,'Router::route':9,go:12,run:13,start:14,ended:16})) {
        assert.equal(line(name),number);
    }
    for (const name of ['Router::computed','internal','local','group','other','__proto__','toString']) {
        assert.throws(()=>line(name),/не найдено/);
    }
    assert.equal(lookup('main.cjs','function run() {}')('run'),1);
    assert.equal(lookup('index.jsx','export const Page = () => <p/>;')('Page'),1);
    assert.equal(lookup('index.tsx','export function Page() { return <p/>; }')('Page'),1);
});

test('JS and TS never resolve overloaded methods, ambiguous accessors or broken input by guessing',()=>{
    assert.throws(()=>lookup('a.ts','class A { f(x: number): void; f(x: any) {} }')('A::f'),/Неоднозначное/);
    assert.throws(()=>lookup('a.js','class A { get value() {} set value(v) {} }')('A::value'),/Неоднозначное/);
    assert.throws(()=>lookup('a.js','function good() {} function (')('good'),/Синтаксическая/);
    assert.throws(()=>lookup('a.ts','function good() {}\nclass Invalid {')('good'),/Синтаксическая/);
    const resolve = createResolver();
    const input = {symbol:'User',text:'interface User { id: string }'};
    assert.equal(resolve({...input,path:'a.ts'}),1);
    assert.throws(()=>resolve({...input,path:'a.js'}),/Синтаксическая|не найдено/);
    // The grammar reads a generic construct signature as a method called new.
    const line = lookup('a.ts','interface Factory { new <T>(value: T): Factory; make(): Factory }');
    assert.equal(line('Factory::make'),1);
    assert.throws(()=>line('Factory::new'),/не найдено/);
});

// Each construct is valid PHP that the CodeMirror grammar rejects, so the file is indexed by php-parser.
const rejectedPhp = {
    'keyword after ::':'$rule = Rule::array(); $user = User::new(); $kind = Kind::from(1);',
    'method named like a keyword':'class Keywords { function match() {} function default() {} function list() {} }',
    'readonly class':'final readonly class Money { function amount() {} }',
    'false and null in a union':'function read(): string|false { return false; } function find(): int|null {}',
    'foreach by reference':'foreach ($items as &$item) {}',
    'named argument that is a keyword':'$value = env("APP", default: null);',
    'attribute on an anonymous class':'$handler = new #[Attr] class { function handle() {} };',
    'double-quoted enum case':'enum Suit: string { case Hearts = "h"; function label() {} }'
};

test('PHP files rejected by the grammar resolve through php-parser with the same names and lines',()=>{
    const source = [
        '<?php', 'namespace App\\Domain\\Orders;', 'use Vendor\\Order as Legacy;',
        '#[Example]', 'final class Order extends Legacy {',
        '   #[Action]', '   public function', '       &canCancel(): bool {', '       return true;', '   }', '}',
        'function cancel() {} // 📎', 'interface Policy { public function allows(); }',
        'trait Audited { function audit() {} }', 'enum State { case Open; function label() {} }',
        'if (! function_exists(\'App\\Domain\\Orders\\money\')) {', '    function money() {}', '}'
    ];
    const expected = {'App\\Domain\\Orders\\Order':5, '\\App\\Domain\\Orders\\Order::canCancel':8,
        'App\\Domain\\Orders\\cancel':12, 'App\\Domain\\Orders\\Policy::allows':13,
        'App\\Domain\\Orders\\Audited::audit':14, 'App\\Domain\\Orders\\State':15,
        'App\\Domain\\Orders\\State::label':15, 'App\\Domain\\Orders\\money':17};
    const check = (title,text) => {
        const line = lookup('src/Order.php',text);
        for (const [name,number] of Object.entries(expected)) assert.equal(line(name),number,title+' · '+name);
        for (const name of ['Legacy','App\\Domain\\Orders\\State::Open','canCancel']) {
            assert.throws(()=>line(name),/не найдено/,title+' · '+name);
        }
        // Without the namespace, in a file with a single one.
        assert.equal(line('Order::canCancel'),8,title);
        assert.equal(line('money'),17,title);
    };
    check('grammar',source.join('\r\n'));
    for (const [title,code] of Object.entries(rejectedPhp)) check(title,[...source,code].join('\r\n'));
    const line = lookup('a.php',['<?php',...Object.values(rejectedPhp)].join('\n'));
    for (const [name,number] of Object.entries({'Keywords::match':3,'Keywords::default':3,'Keywords::list':3,Money:4,
        'Money::amount':4,read:5,find:5,'class@anonymous::handle':8,'Suit::label':9})) assert.equal(line(name),number);
});

test('PHP fallback keeps braced namespaces, ambiguity and the refusal of broken files',()=>{
    const keyword = '$rule = Rule::array();';
    const line = lookup('code.php',[
        '<?php', 'namespace A {', '    interface I { public function run(); }',
        '    function outer() { function nested() {} }', '    '+keyword, '}',
        'namespace {', '    function run() {}', '    class B { function f(){} function f(){} }', '}'
    ].join('\n'));
    assert.equal(line('A\\I::run'),3);
    assert.equal(line('A\\outer'),4);
    assert.equal(line('run'),8);
    assert.throws(()=>line('B::f'),/Неоднозначное/);
    for (const symbol of ['A\\nested','A\\run','Rule','Rule::array']) assert.throws(()=>line(symbol),/не найдено/);
    for (const broken of ['class Invalid {','function () {','$a = ;',');']) {
        assert.throws(()=>lookup('a.php','<?php\nfunction item() {}\n'+keyword+'\n'+broken)('item'),/Синтаксическая/);
    }
});

test('PHP addresses methods of a single anonymous class and conditional functions',()=>{
    for (const extra of ['','$rule = Rule::array();']) {
        const migration = lookup('2024_create_orders.php',[
            '<?php', 'use Illuminate\\Database\\Migrations\\Migration;', 'return new class extends Migration',
            '{', '    public function up(): void {}', '    public function down(): void {}', '};', extra
        ].join('\n'));
        assert.equal(migration('class@anonymous'),3);
        assert.equal(migration('class@anonymous::up'),5);
        assert.equal(migration('\\class@anonymous::down'),6);
        for (const name of ['up','Migration::up','class@anonymous::drop']) assert.throws(()=>migration(name),/не найдено/);

        const two = lookup('a.php',[
            '<?php', 'namespace App;', 'function make() { return new class { function first() {} }; }',
            '$other = new class { function second() {} };', extra
        ].join('\n'));
        assert.equal(two('App\\make'),3);
        for (const name of ['class@anonymous','class@anonymous::first','class@anonymous::second']) {
            assert.throws(()=>two(name),/Неоднозначное/);
        }
        assert.equal(lookup('a.php','<?php\nnamespace App;\nfunction make() {\n    return new class {\n        function inner() {}\n    };\n}\n'+
            extra)('class@anonymous::inner'),5);

        const helpers = lookup('helpers.php',[
            '<?php', 'namespace App\\Support;', 'if (! function_exists(\'App\\Support\\money\')) {', '    function money() {}', '}',
            'if (PHP_VERSION_ID >= 80000) {', '    function modern() {}', '    if (true) { function deep() {} }',
            '} elseif (PHP_VERSION_ID >= 70000) {', '    function legacy() {}', '} else if (true) {', '    function older() {}',
            '} else {', '    function legacy() {}', '    class Shim { function run() {} }', '}',
            'if (true): function colon() {} endif;', 'function plain() { if (true) { function local() {} } }',
            'foreach ([] as $item) { function looped() {} }', extra
        ].join('\n'));
        for (const [name,number] of Object.entries({money:4,modern:7,deep:8,older:12,Shim:15,'Shim::run':15,colon:17,plain:18})) {
            assert.equal(helpers('App\\Support\\'+name),number,name);
        }
        assert.throws(()=>helpers('App\\Support\\legacy'),/Неоднозначное/);
        for (const name of ['App\\Support\\local','App\\Support\\looped']) assert.throws(()=>helpers(name),/не найдено/);
        assert.equal(helpers('money'),4);
    }
});

test('JS and TS resolve past constructs that the grammar rejects when the declaration itself is intact',()=>{
    const cases = {
        'typed catch clause':'try {} catch (error: unknown) {}',
        'type predicate in a callback':'const strings = items.filter((item): item is string => !!item);',
        'typeof import':'type Engine = typeof import("./engine").Engine;',
        'definite assignment':'let ready!: boolean;',
        'export list with inline types':'export { a, type B, type C } from "./types";'
    };
    for (const [title,code] of Object.entries(cases)) {
        const nested = code.startsWith('export') ? '' : code;
        const line = lookup('index.ts',[
            'export function first() {', '    '+nested, '}', code, 'export class Order {', '    load() {', '        '+nested,
            '    }', '    cancel() {}', '}', 'export interface Policy { allows(): boolean }', 'export const last = () => 1;'
        ].join('\n'));
        for (const [name,number] of Object.entries({first:1,Order:5,'Order::load':6,'Order::cancel':9,Policy:11,'Policy::allows':11,last:12})) {
            assert.equal(line(name),number,title+' · '+name);
        }
        // Absence cannot be proved in a tree with errors.
        assert.throws(()=>line('missing'),/Синтаксическая/,title);
    }
    const line = lookup('guards.ts',[
        'export const isText = (value: unknown): value is string =>', '    typeof value === "string";',
        'type Engine = typeof import("./engine").Engine;', 'export function after() {}'
    ].join('\n'));
    assert.deepEqual(['isText','Engine','after'].map(line),[1,3,4]);
    const view = lookup('View.tsx',[
        'export function View() {', '    return <div>{/* note */}</div>;', '}',
        'export const Other = () => <p>{/* first */}<b/>{/* second */}</p>;', 'function last() {}'
    ].join('\n'));
    assert.deepEqual(['View','Other','last'].map(view),[1,4,5]);
});

test('JS and TS refuse a name in a tree with errors unless the damage is provably elsewhere',()=>{
    const refuses = (path,lines,...names) => {
        const line = lookup(path,lines.join('\n'));
        for (const name of names) assert.throws(()=>line(name),/Синтаксическая/,name);
        return line;
    };
    // The error sits in the header of the requested declaration.
    const optional = refuses('a.ts',['class A {', '    ok() {}', '    async copy?(): void;', '    last() {}', '}', 'function f() {}'],'A::copy');
    assert.deepEqual(['A','A::ok','A::last','f'].map(optional),[1,2,4,6]);
    // Without a semicolon a member that is damaged at its own level may continue into the next one.
    refuses('a.ts',['class A {', '    ok() {}', '    async copy?(): void', '    last() {}', '}'],'A::copy','A::last');
    // The grammar drops @ and reads a class expression with a decorator as a separate class declaration.
    const decorated = refuses('a.ts',['const Controller = @sealed', '// note', '/* note */ class Hidden {}', 'function f() {}'],
        'Hidden','Controller');
    assert.equal(decorated('f'),4);
    refuses('a.ts',['function 1broken() {}', 'function fine() {}'],'broken');
    // The error sits in the header of the enclosing class: the grammar rejects a decorator before export.
    const owner = refuses('a.ts',['@Component({ selector: "orders" })', 'export class Owner {', '    run() {}', '}',
        'function f() {}'],'Owner','Owner::run');
    assert.equal(owner('f'),5);
    // A cut parameter list turns the body into top-level statements: inner is not a top-level function.
    const cut = refuses('a.ts',['function outer(deps: { engine: typeof import("./engine").Engine }) {',
        '    function inner() {}', '}', 'function after() {}'],'inner');
    assert.equal(cut('after'),4);
    // A damaged binding or property may hide a second declaration of the same name.
    const hidden = refuses('a.ts',['export interface Stream { read(): void }',
        'export const Stream: { engine: typeof import("./engine").Engine } = () => 1;', 'function f() {}'],'Stream');
    assert.deepEqual(['Stream::read','f'].map(hidden),[1,3]);
    refuses('a.ts',['class A {', '    n = () => { try {} catch (error: unknown) {} }', '    n() {}', '}'],'A::n');
    // A statement that was cut short may really contain the next one.
    const generic = refuses('a.tsx',['function A() { return <Choice<Theme> value={1} />; }', 'function B() {}'],'B');
    assert.equal(generic('A'),1);
    // Brackets that do not close leave every nesting level in doubt.
    refuses('a.ts',['function a() {}', 'function b() { try {} catch (error: unknown) {} ', 'function c() {}'],'a','b','c');
});

test('Vue resolves declarations of script blocks with lines of the component file',()=>{
    const component = [
        '<!-- <script>function commented() {}</script> -->', '<template>',
        '  <div><template v-if="a > b"><Item /></template><template #footer /></div>',
        '  <script>function inTemplate() {}</script>', '</template>', '',
        '<script lang="ts">', 'export default { name: "Orders" }', 'export function load() {}', 'function shared() {}',
        '</script>', '<script setup lang="ts">', 'interface Props { id: string }', 'const cancel = (id: string) => id',
        'class Order {', '    total() {}', '}', 'function shared() {}',
        'const closing = "</scr" + "ipt>"', '</script>', '<style scoped>', '.script { color: red }', '</style>'
    ];
    const line = lookup('resources/js/Orders.vue',component.join('\n'));
    const found = {load:9,Props:13,cancel:14,Order:15,'Order::total':16};
    for (const [name,number] of Object.entries(found)) assert.equal(line(name),number,name);
    assert.throws(()=>line('shared'),/Неоднозначное/);
    for (const name of ['commented','inTemplate','closing','script']) assert.throws(()=>line(name),/не найдено/);
    // An error in one block: intact declarations still resolve, absence and duplicates are not proved.
    const partial = lookup('Orders.vue',component.join('\n').replace('total() {}','total() { try {} catch (error: unknown) {} }'));
    for (const [name,number] of Object.entries(found)) assert.equal(partial(name),number,name);
    for (const name of ['shared','commented']) assert.throws(()=>partial(name),/Синтаксическая/);

    const options = lookup('Page.VUE','<template><p/></template>\r\n<script>\r\nexport default { methods: { reset() {} } }\r\nfunction helper() {}\r\n</script>\r\n');
    assert.equal(options('helper'),4);
    for (const name of ['reset','methods::reset','template']) assert.throws(()=>options(name),/не найдено/);
    assert.equal(lookup('a.vue','<script setup lang="tsx">\nconst View = () => <p/>\n</script>')('View'),2);
    assert.equal(lookup('a.vue','<script>function inline() {}</script>')('inline'),1);
    for (const text of ['<template><p/></template>','<script lang="coffee">\nrun = -> 1\n</script>','<script setup>\nfunction run() {}']) {
        assert.throws(()=>lookup('a.vue',text)('run'),/не найдено/);
    }
    assert.throws(()=>lookup('a.svelte','<script>function run() {}</script>')('run'),/типа файла/);
});

test('listDeclarations returns exactly the names that resolve, with a source that compares across versions',()=>{
    const changed = (path,previous,current) => {
        const [before,after] = [previous,current].map(text=>listDeclarations({path,text}));
        const resolve = createResolver();
        for (const [text,list] of [[previous,before],[current,after]]) {
            for (const {symbol,line} of list) assert.equal(resolve({path,text,symbol}),line,symbol);
        }
        const differs = (a,b) => a.filter(one=>!b.some(other=>other.symbol===one.symbol && other.source===one.source));
        return [...new Set([...differs(after,before),...differs(before,after)].map(({symbol,container})=>symbol+(container ? ' *' : '')))];
    };
    const php = (value,extra='') => ['<?php', 'namespace App;', '#[Service]', 'final class Calculator {',
        '    #[Pure]', '    public function same(): int { return 0; }', '    abstract protected function rate() ;',
        '    function total() { return '+value+'; }', '    function twice() {} function twice() {}', '}', extra].join('\n');
    assert.deepEqual(changed('calc.php',php(1),php(2)),['App\\Calculator *','App\\Calculator::total']);
    // The second version needs php-parser: untouched declarations must still compare equal.
    assert.deepEqual(changed('calc.php',php(1),php(1,'$rule = Rule::array();')),[]);
    assert.deepEqual(changed('calc.php',php(1),php(2,'function added(): string|false {}')),
        ['App\\Calculator *','App\\Calculator::total','App\\added']);
    assert.deepEqual(listDeclarations({path:'calc.php',text:php(1)}).map(({symbol,line})=>symbol+':'+line),
        ['App\\Calculator:4','App\\Calculator::same:6','App\\Calculator::rate:7','App\\Calculator::total:8']);
    assert.deepEqual(changed('cart.ts','const cost = (n: number) => n;\nfunction local() { function inner() {} }\n',
        'const cost = (n: number) => n * 2;\nfunction local() { function inner() {} }\ntry {} catch (error: unknown) {}\n'),['cost']);
    assert.deepEqual(changed('Cart.vue','<template><p/></template>\n<script setup lang="ts">\nconst add = () => 1\n</script>\n',
        '<template><b/></template>\n\n<script setup lang="ts">\nconst add = () => 1\nfunction clear() {}\n</script>\n'),['clear']);
    assert.throws(()=>listDeclarations({path:'a.rb',text:''}),/типа файла/);
    assert.throws(()=>listDeclarations({path:'a.php',text:'<?php\n$rule = Rule::array();\nclass Invalid {'}),/Синтаксическая/);
    assert.throws(()=>listDeclarations({path:'a.php'}),/Проверьте/);
});
