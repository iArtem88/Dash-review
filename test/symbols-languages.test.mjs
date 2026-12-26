import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {sampleRepo} from '../examples/dashboard/demo.mjs';
import {autoStory} from '../src/auto.mjs';
import {createResolver, listDeclarations} from '../src/symbols.mjs';

function lookup(path,lines) {
    const resolve = createResolver(), text = lines.join('\n');
    return symbol => resolve({path,text,symbol});
}
const names = (path,lines) => listDeclarations({path,text:lines.join('\n')}).map(({symbol,line,container})=>
    symbol+':'+line+(container ? ' *' : ''));

test('Python resolves functions, classes, methods and nested classes by the line of their name',()=>{
    const source = [
        'import os', '', '@dataclass', '@total_ordering', 'class Order(Base):', '    """class Fake: pass"""',
        '    total = 0', '', '    @staticmethod', '    async def cancel(',
        '        reason,', '    ):', '        def inner(): pass', '        return inner', '',
        '    class Line:', '        def price(self): return 1', '',
        'def load(path: str) -> "Order":', '    # def commented(): pass', '    return Order()', '',
        'if os.name == "nt":', '    def windows_only(): pass', 'try:', '    import fast',
        'except ImportError:', '    def fallback(): pass', 'lambda_like = lambda: 1'
    ];
    const line = lookup('app/orders.py',source);
    assert.equal(line('Order'),5);
    assert.equal(line('Order::cancel'),10);
    assert.equal(line('Order::Line'),16);
    assert.equal(line('Order::Line::price'),17);
    assert.equal(line('load'),19);
    assert.equal(line('windows_only'),24);
    assert.equal(line('fallback'),28);
    for (const symbol of ['inner','Order::inner','Fake','commented','cancel','Line','lambda_like','Order.cancel','order']) {
        assert.throws(()=>line(symbol),/не найдено/,symbol);
    }
    assert.deepEqual(names('stubs/orders.pyi',['class A:','    def f(self) -> int: ...','def g() -> None: ...']),['A:1 *','A::f:2','g:3']);
});

test('Python refuses duplicates, accessor pairs, overloads and a file that the grammar rejects',()=>{
    const line = lookup('a.py',[
        'class A:', '    @property', '    def x(self): return 1', '    @x.setter', '    def x(self, value): pass',
        '    def once(self): pass', 'if FAST:', '    def pick(): pass', 'else:', '    def pick(): pass',
        '@overload', 'def read(a: int): ...', '@overload', 'def read(a: str): ...', 'def read(a): return a'
    ]);
    for (const symbol of ['A::x','pick','read']) assert.throws(()=>line(symbol),/Неоднозначное/,symbol);
    assert.equal(line('A::once'),6);
    const broken = lookup('b.py',['def good(): pass','def bad(:','    pass']);
    assert.throws(()=>broken('good'),/Синтаксическая/);
    assert.throws(()=>broken('missing'),/Синтаксическая/);
    assert.throws(()=>listDeclarations({path:'b.py',text:'def bad(:\n'}),/Синтаксическая/);
});

test('Go resolves functions, types, interface methods and methods under their receiver type',()=>{
    const source = [
        'package orders', '', 'import "fmt"', '',
        'type (', '    Order struct { ID int }', '    Store interface {', '        Find(id int) (*Order, error)', '        Close()', '    }', ')',
        'type List[T any] []T', 'type Alias = Order', '',
        '// func Commented() {}', 'func New(id int) *Order { return &Order{ID: id} }',
        'func (o *Order) Cancel(reason string) error {', '    helper := func() {}', '    helper()', '    return nil', '}',
        'func (Order) String() string { return fmt.Sprint("func Fake() {}") }',
        'func (l List[T]) Len() int { return len(l) }', 'func Map[T, U any](in []T, f func(T) U) []U { return nil }',
        'var handler = func() {}'
    ];
    const line = lookup('orders/order.go',source);
    assert.deepEqual([line('Order'),line('Store'),line('Store::Find'),line('Store::Close'),line('List'),line('Alias')],[6,7,8,9,12,13]);
    assert.deepEqual([line('New'),line('Order::Cancel'),line('Order::String'),line('List::Len'),line('Map')],[16,17,22,23,24]);
    for (const symbol of ['Cancel','Commented','Fake','helper','handler','orders','Order::New','*Order::Cancel']) {
        assert.throws(()=>line(symbol),/не найдено/,symbol);
    }
    const twice = lookup('init.go',['package a','func init() {}','func init() {}','func (a A) Do() {}','func (a *A) Do() {}','func once() {}']);
    assert.throws(()=>twice('init'),/Неоднозначное/);
    assert.throws(()=>twice('A::Do'),/Неоднозначное/);
    assert.equal(twice('once'),6);
});

test('Java resolves types at any nesting, methods and constructors, and refuses overloads',()=>{
    const source = [
        'package shop.orders;', '', 'import java.util.List;', '',
        '@Entity', 'public final class Order<T> extends Base implements Closeable {',
        '    private final List<String> kinds = List.of();', '    String text = "class Fake { void hidden() {} }";',
        '    public Order() {}', '',
        '    @Override', '    public <U> U', '            convert(U value) throws Exception { return value; }',
        '    void cancel() {}', '    void cancel(String reason) {}',
        '    static class Line { int price() { return 1; } }',
        '    interface Rule { boolean test(Order<?> order); default Rule negate() { return null; } }',
        '    enum State { OPEN { void label() {} }, CLOSED; State next() { return this; } }',
        '    Runnable task = new Runnable() { public void run() {} };',
        '}', 'record Money(long cents) { Money { } long units() { return cents / 100; } }',
        '@interface Audited { String by() default ""; }'
    ];
    const line = lookup('src/main/java/shop/orders/Order.java',source);
    assert.deepEqual([line('Order'),line('Order::Order'),line('Order::convert'),line('Order::Line'),line('Order::Line::price')],[6,9,13,16,16]);
    assert.deepEqual([line('Order::Rule::test'),line('Order::Rule::negate'),line('Order::State'),line('Order::State::next')],[17,17,18,18]);
    assert.deepEqual([line('Money'),line('Money::Money'),line('Money::units'),line('Audited'),line('Audited::by')],[21,21,21,22,22]);
    assert.throws(()=>line('Order::cancel'),/Неоднозначное/);
    for (const symbol of ['cancel','Fake','Order::hidden','Order::run','Order::State::label','shop.orders.Order','Line','Order::kinds']) {
        assert.throws(()=>line(symbol),/не найдено/,symbol);
    }
});

test('Rust resolves items, trait methods, impl methods under the implementing type and inline modules',()=>{
    const source = [
        'use std::fmt;', '', '#[derive(Debug)]', 'pub struct Order<T> { id: T }', 'pub enum State { Open, Closed }',
        'pub trait Rule {', '    fn test(&self) -> bool;', '    fn negate(&self) -> bool { !self.test() }', '}',
        'impl<T> Order<T> {', '    pub fn new(id: T) -> Self { Self { id } }',
        '    pub async fn cancel(&mut self) { fn inner() {} }', '}',
        'impl<T> Rule for Order<T>', 'where', '    T: Copy,', '{', '    fn test(&self) -> bool { true }', '}',
        'impl fmt::Display for State {', '    fn fmt(&self, f: &mut fmt::Formatter<\'_>) -> fmt::Result { write!(f, "fn fake() {{}}") }', '}',
        'impl fmt::Debug for State {', '    fn fmt(&self, f: &mut fmt::Formatter<\'_>) -> fmt::Result { Ok(()) }', '}',
        'impl<\'a> Rule for &\'a State { fn test(&self) -> bool { false } }',
        'pub(crate) fn load<T: Default>() -> Order<T> where T: Copy { Order::new(T::default()) }',
        'mod tests {', '    use super::*;', '    #[test]', '    fn loads() {}', '    struct Probe;', '    impl Probe { fn run(&self) {} }', '}',
        'type Id = u64;', 'macro_rules! skip { () => {} }', 'const LIMIT: u8 = 1;'
    ];
    const line = lookup('src/order.rs',source);
    assert.deepEqual([line('Order'),line('State'),line('Rule'),line('Rule::test'),line('Rule::negate')],[4,5,6,7,8]);
    assert.deepEqual([line('Order::new'),line('Order::cancel'),line('Order::test'),line('load'),line('Id')],[11,12,18,27,35]);
    assert.deepEqual([line('tests'),line('tests::loads'),line('tests::Probe'),line('tests::Probe::run')],[28,31,32,33]);
    // Display and Debug both give State::fmt.
    assert.throws(()=>line('State::fmt'),/Неоднозначное/);
    for (const symbol of ['new','inner','fake','skip','LIMIT','loads','State::test','Order<T>::new','fmt']) {
        assert.throws(()=>line(symbol),/не найдено/,symbol);
    }
});

test('C and C++ resolve function definitions, types with a body and methods, not prototypes',()=>{
    const c = lookup('src/list.c',[
        '#include "list.h"', 'struct list { int size; };', 'typedef struct { int x; } point;', 'enum mode { FAST, SAFE };',
        'int list_size(const struct list *l);', '',
        'static int *list_at(struct list *l, int i) { return 0; }',
        'int', 'list_size(const struct list *l)', '{', '    /* int fake(void) { } */', '    return l->size;', '}',
        '#define LIST_EACH(l) for (;;)', ''
    ]);
    assert.deepEqual([c('list'),c('mode'),c('list_at'),c('list_size')],[2,4,7,9]);
    for (const symbol of ['point','fake','LIST_EACH','size']) assert.throws(()=>c(symbol),/не найдено/,symbol);
    const source = [
        '#include <string>', 'namespace shop {', 'class Order : public Base {', ' public:', '  Order();', '  ~Order();',
        '  int total() const { return 1; }', '  void cancel(const std::string& reason);', '  static Order make() { return Order(); }', '};',
        'Order::Order() {}', 'Order::~Order() {}', 'void Order::cancel(const std::string& reason) {}',
        'template <typename T> T twice(T value) { return value + value; }',
        'template <typename T> struct Box { T get() { return value; } T take(); T value; };',
        'template <typename T> T Box<T>::take() { return value; }',
        'bool operator==(const Order& a, const Order& b) { return true; }',
        '}  // namespace shop', 'extern "C" {', 'int shop_version(void) { return 1; }', '}',
        'int add(int a, int b) { return a + b; }', 'double add(double a, double b) { return a + b; }'
    ];
    const line = lookup('src/order.cc',source);
    assert.deepEqual([line('Order'),line('Order::total'),line('Order::make'),line('Order::Order'),line('Order::cancel')],[3,7,9,11,13]);
    assert.deepEqual([line('twice'),line('Box'),line('Box::get'),line('Box::take'),line('shop_version')],[14,15,15,16,20]);
    assert.throws(()=>line('add'),/Неоднозначное/);
    for (const symbol of ['shop::Order','Order::~Order','operator==','shop','cancel','Order::value']) {
        assert.throws(()=>line(symbol),/не найдено/,symbol);
    }
    assert.deepEqual(names('include/order.hpp',['struct Point { int x; int len() const { return x; } };']),['Point:1 *','Point::len:1']);
});

test('a construct that the grammar does not know hides only the names it can affect',()=>{
    // @lezer/go 1.0.3 rejects `for range 10`, @lezer/java 1.2.4 rejects `Class<?>>`. Both are valid code.
    const go = ['package a', 'func First() {', '    for range 10 {', '    }', '}', 'func Second() {}', 'type T struct{}', 'func (t T) M() {}'];
    assert.deepEqual(names('a.go',go),['First:2','Second:6','T:7 *','T::M:8']);
    const line = lookup('a.go',go);
    assert.equal(line('Second'),6);
    // Absence cannot be proved in a tree with errors.
    assert.throws(()=>line('Third'),/Синтаксическая/);
    const java = ['class A {', '    void first(Set<Class<?>> kinds) { List<Class<?>> copy = null; }',
        '    List<Class<?>> broken() { return null; }', '    void next() {}', '    void last() {}', '}'];
    // Damage inside brackets stays there. A damaged header hides its own method and the one that follows it.
    assert.deepEqual(names('A.java',java),['A:1 *','A::first:2','A::last:5']);
    for (const symbol of ['A::broken','A::next']) assert.throws(()=>lookup('A.java',java)(symbol),/Синтаксическая/,symbol);
    // After this field the grammar loses the class body. Its later members are withheld, not moved to the top level.
    const lost = ['class A {', '    private final List<Class<?>> kinds = List.of();', '    void method() {}',
        '    static class Inner { void deep() {} }', '}'];
    assert.deepEqual(names('B.java',lost),['A:1 *']);
    for (const symbol of ['Inner','Inner::deep','A::Inner','A::method']) assert.throws(()=>lookup('B.java',lost)(symbol),/Синтаксическая/,symbol);
    // Unbalanced brackets leave nothing to trust.
    const open = ['package a', 'func First() {}', 'func Second() {', '    if x {', '}', 'func Third() {}'];
    assert.deepEqual(names('b.go',open),[]);
    assert.throws(()=>lookup('b.go',open)('First'),/Синтаксическая/);
    // A damaged impl header hides its methods, the items around it stay.
    const rust = ['fn before() {}', 'impl Order for {', '    fn hidden(&self) {}', '}', 'fn after() {}'];
    assert.doesNotMatch(names('a.rs',rust).join(' '),/hidden/);
    // A type whose name is damaged gives nothing, and neither do its members.
    const cpp = ['int before() { return 0; }', 'struct 1 Order { int total() { return 1; } };'];
    assert.deepEqual(names('a.cc',cpp),['before:1']);
});

test('highlight-only and unknown file types refuse symbol and point to line',()=>{
    for (const path of ['App.kt','Program.cs','main.swift','lib.rb','run.sh','Dockerfile','config.yaml','README.md','notes.txt','Makefile']) {
        assert.throws(()=>lookup(path,['fun main() {}'])('main'),/типа файла.*line/,path);
        assert.throws(()=>listDeclarations({path,text:''}),/типа файла/,path);
    }
});

test('auto names the affected declarations of Python, Go, Java and Rust files',t=>{
    const repo = sampleRepo();
    t.after(()=>rmSync(repo,{recursive:true,force:true}));
    const git = (...args)=>execFileSync('/usr/bin/git',['-c','core.hooksPath=/dev/null',...args],{
        cwd:repo, env:{PATH:'/usr/bin:/bin', GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:'/dev/null',
            GIT_ALLOW_PROTOCOL:'', GIT_AUTHOR_NAME:'Fixture', GIT_AUTHOR_EMAIL:'test@example.invalid',
            GIT_COMMITTER_NAME:'Fixture', GIT_COMMITTER_EMAIL:'test@example.invalid'}
    });
    const files = value=>({
        'orders.py':'class Order:\n    def total(self):\n        return '+value+'\n\n    def same(self):\n        return 0\n',
        'orders.go':'package orders\n\ntype Order struct{}\n\nfunc (o Order) Total() int { return '+value+' }\n\nfunc Same() int { return 0 }\n',
        'Order.java':'class Order {\n    int total() { return '+value+'; }\n    int same() { return 0; }\n}\n',
        'order.rs':'struct Order;\nimpl Order {\n    fn total(&self) -> u8 { '+value+' }\n    fn same(&self) -> u8 { 0 }\n}\n',
        'order.cc':'class Order {\n public:\n  int total() { return '+value+'; }\n  int same() { return 0; }\n};\n',
        'Order.kt':'class Order {\n    fun total() = '+value+'\n}\n'
    });
    for (const value of [1,2]) {
        for (const [path,text] of Object.entries(files(value))) writeFileSync(join(repo,path),text);
        git('add','-A');
        git('commit','-m','Fixture');
    }
    const paths = Object.keys(files(0));
    const {result} = autoStory({repo,paths});
    assert.deepEqual(result.map(chapter=>chapter.path),paths);
    assert.match(result[0].text,/Затронутые объявления — Order::total\./);
    assert.match(result[1].text,/Затронутые объявления — Order::Total\./);
    for (const chapter of result.slice(2,5)) assert.match(chapter.text,/Затронутые объявления — Order::total\./,chapter.path);
    // Kotlin has highlighting only: nothing is named and nothing is invented.
    assert.doesNotMatch(result[5].text,/Затронутые/);
    assert.doesNotMatch(JSON.stringify(result),/same|Same/);
});
