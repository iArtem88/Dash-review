import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {bundle,render} from '../src/render.mjs';
import {modules,languageOf,modulesFor} from '../web/languages.js';

test('every highlighting module names an export that exists',async()=>{
    for (const [id,[from,name,kind]] of Object.entries(modules)) {
        const loaded = await import(kind==='stream' ? '@codemirror/legacy-modes/mode/'+from : from);
        const value = name.split('.').reduce((object,key)=>object?.[key],loaded);
        assert.equal(typeof (kind==='stream' ? value?.token : kind==='support' ? value : value?.parser?.parse),'function',id);
    }
});

test('a file gets its module by extension or by a well-known name, anything else stays plain',()=>{
    const ids = paths=>paths.map(path=>languageOf(path)?.id ?? null);
    assert.deepEqual(ids(['a/b.PY','src/main.go','A.java','lib.rs','x.h','x.cpp','style.scss','data.json','ci.yml','README.md','q.sql','pom.xml']),
        ['python','go','java','rust','cpp','cpp','sass','json','yaml','markdown','sql','xml']);
    assert.deepEqual(ids(['App.cs','App.kt','App.swift','app.rb','run.sh','Cargo.toml','init.lua','Mod.pm','x.ps1']),
        ['csharp','kotlin','swift','ruby','shell','toml','lua','perl','powershell']);
    assert.deepEqual(ids(['Dockerfile','docker/Dockerfile.engine','.gitlab-ci.yml','lib/CMakeLists.txt','Gemfile','Jenkinsfile','deploy/nginx.conf']),
        ['dockerfile','dockerfile','yaml','cmake','ruby','groovy','nginx']);
    assert.deepEqual(ids(['Makefile','LICENSE','a.unknown','.dockerignore','Dockerfile.engine.dockerignore','yaml','dir.py/file']),Array(7).fill(null));
    assert.deepEqual(languageOf('src/App.tsx'),{id:'javascript',options:{typescript:true,jsx:true}});
    assert.deepEqual(languageOf('a.sass'),{id:'sass',options:{indented:true}});
    // A Vue or HTML file also needs the script grammar for a window that starts inside <script>.
    assert.deepEqual(modulesFor(['b.py','x.vue','a.py','Makefile']),['html','javascript','python']);
    assert.deepEqual(modulesFor(['notes.txt']),[]);
});

test('a walkthrough carries the grammars and licence notices of its own files only',async()=>{
    const packages = notices=>[...notices.matchAll(/^(@?[a-z0-9][\w.-]*(?:\/[\w.-]+)?)\n(?:MIT License|Copyright|The MIT)/gm)].map(match=>match[1]);
    const [none,python,php,kotlin] = await Promise.all([[],['python'],['php'],['kotlin']].map(ids=>bundle(ids)));
    assert(!packages(none.notices).some(name=>/lang-|legacy|lezer\/(?!common|highlight)/.test(name)),packages(none.notices).join(' '));
    assert.deepEqual(packages(python.notices).filter(name=>!packages(none.notices).includes(name)),
        ['@codemirror/lang-python','@lezer/lr','@lezer/python']);
    assert.deepEqual(packages(kotlin.notices).filter(name=>!packages(none.notices).includes(name)),
        ['@codemirror/legacy-modes','@codemirror/streamparser']);
    for (const name of ['@lezer/php','@lezer/html','@lezer/css','@lezer/javascript','@codemirror/lang-php']) {
        assert(packages(php.notices).includes(name) && !packages(python.notices).includes(name),name);
    }
    // DecoratedStatement is a node name of the Python grammar alone.
    assert.match(python.script,/DecoratedStatement/);
    assert.doesNotMatch(php.script,/DecoratedStatement/);
    assert.doesNotMatch(none.script,/DecoratedStatement|InterpolatedStringContent/);
    assert(none.script.length<python.script.length && python.script.length<php.script.length);
    // render() picks the modules from the files that have text.
    const data = {id:'a'.repeat(64),project:'P',title:'T',task:'',steps:{brief:[],result:[]},voices:{},screens:{},
        paths:['a.py','b.php'],sources:{'a.py':{previous:null,current:'def f(): pass\n',edits:[]}}};
    const html = await render(data);
    assert.match(html,/\n@lezer\/python\n/);
    assert.doesNotMatch(html,/\n@lezer\/php\n/);
    // The policy still names the hash of exactly the script that this file holds.
    const script = html.slice(html.lastIndexOf('<script>')+8,html.lastIndexOf('</script>'));
    assert.equal(/script-src 'sha256-([A-Za-z0-9+/=]+)'/.exec(html)[1],createHash('sha256').update(script).digest('base64'));
});
