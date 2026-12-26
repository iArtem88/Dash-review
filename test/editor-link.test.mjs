import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cleanRoot,cleanTemplate,currentLine,editorChoices,editorName,editorUrl,jetbrainsTools} from '../web/editor-link.js';

test('the project folder must be an absolute path of this computer',()=>{
    assert.equal(cleanRoot('/srv/dev/shop/'),'/srv/dev/shop');
    assert.equal(cleanRoot('  "/srv/dev/My Shop"  '),'/srv/dev/My Shop');
    assert.equal(cleanRoot('/'),'/');
    assert.equal(cleanRoot('C:\\Work\\me\\shop\\'),'C:/Work/me/shop');
    assert.equal(cleanRoot('c:/Work/me/shop'),'c:/Work/me/shop');
    assert.equal(cleanRoot('D:\\'),'D:/');
    assert.equal(cleanRoot('\\\\server\\share\\shop'),'//server/share/shop');
    // On Linux and macOS a backslash is an ordinary character of a name.
    assert.equal(cleanRoot('/srv/odd\\name'),'/srv/odd\\name');
    for (const wrong of ['','shop','./shop','~/shop','C:shop','/srv/dev/../other','/srv/dev\nshop','/x'.repeat(600),null,42,undefined])
        assert.equal(cleanRoot(wrong),'',String(wrong).slice(0,30));
});

test('VS Code and Zed get the full path with the line, encoded segment by segment',()=>{
    const link=(editor,root,path,line)=>editorUrl({editor,root,path,line});
    assert.equal(link('vscode','/srv/dev/shop','src/pricing.ts',10),'vscode://file/srv/dev/shop/src/pricing.ts:10');
    assert.equal(link('zed','/srv/dev/shop/','src/pricing.ts',1),'zed://file/srv/dev/shop/src/pricing.ts:1');
    // The example of the VS Code documentation: vscode://file/c:/myProject/package.json:5:10
    assert.equal(link('vscode','c:\\myProject','package.json',5),'vscode://file/c:/myProject/package.json:5');
    assert.equal(link('zed','C:\\root','test.txt',10),'zed://file/C:/root/test.txt:10');
    assert.equal(link('vscode','\\\\server\\share\\shop','a.ts',2),'vscode://file//server/share/shop/a.ts:2');
    assert.equal(link('vscode','/','a.ts',3),'vscode://file/a.ts:3');
    // Spaces, #, %, ? and letters outside ASCII never end the path or start a fragment.
    assert.equal(link('vscode','/srv/dev/My Shop','docs/a#b 100%?.md',7),
        'vscode://file/srv/dev/My%20Shop/docs/a%23b%20100%25%3F.md:7');
    assert.equal(link('zed','/srv/Олена/крамниця','src/ціна.ts',4),
        'zed://file/srv/'+encodeURIComponent('Олена')+'/'+encodeURIComponent('крамниця')+'/src/'+encodeURIComponent('ціна')+'.ts:4');
    // Git names files with forward slashes. A backslash in a name is a character, not a separator.
    assert.equal(link('vscode','/srv/shop','src/odd\\name.ts',1),'vscode://file/srv/shop/src/odd%5Cname.ts:1');
    assert.equal(link('vscode','C:\\Work\\Jo Ann\\shop','src/odd name.ts',1),'vscode://file/C:/Work/Jo%20Ann/shop/src/odd%20name.ts:1');
    // Every link parses as a URL and gives the path back.
    const url=new URL(link('vscode','/srv/dev/My Shop','docs/a#b 100%?.md',7));
    assert.equal(url.protocol,'vscode:');
    assert.equal(url.hash,'');assert.equal(url.search,'');
    assert.equal(decodeURIComponent(url.pathname),'/srv/dev/My Shop/docs/a#b 100%?.md:7');
    // A missing or odd line number opens the first line.
    for (const line of [undefined,0,-3,1.5,'12',NaN]) assert.equal(link('vscode','/p','a.ts',line),'vscode://file/p/a.ts:1');
});

test('a JetBrains IDE gets the project name and the path inside the project, counted from zero',()=>{
    const link=(tool,root,path,line)=>editorUrl({editor:'jetbrains-'+tool,root,path,line});
    assert.equal(link('idea','/srv/dev/shop','src/Main.java',10),'jetbrains://idea/navigate/reference?project=shop&path=src%2FMain.java%3A9%3A0');
    assert.equal(link('php-storm','C:\\Users\\me\\My Shop','app/Order #1.php',1),
        'jetbrains://php-storm/navigate/reference?project=My%20Shop&path=app%2FOrder%20%231.php%3A0%3A0');
    const url=new URL(link('web-storm','/srv/dev/крамниця','src/a+b&c.ts',3));
    assert.equal(url.host,'web-storm');
    assert.equal(decodeURIComponent(url.search),'?project=крамниця&path=src/a+b&c.ts:2:0');
    assert.deepEqual([...new URLSearchParams(url.search.replaceAll('+','%2B'))],[['project','крамниця'],['path','src/a+b&c.ts:2:0']]);
    assert.equal(link('idea','/','a.ts',1),null,'a project needs a folder name');
    assert.equal(link('fleet','/srv/dev/shop','a.ts',1),null);
    for (const tool of Object.keys(jetbrainsTools)) assert.match(link(tool,'/p/shop','a.ts',2),new RegExp('^jetbrains://'+tool+'/navigate/reference\\?project=shop&path=a\\.ts%3A1%3A0$'));
});

test('no link without a setting, a folder or a usable path',()=>{
    const base={editor:'vscode',root:'/srv/dev/shop',path:'src/a.ts',line:1};
    assert.equal(editorUrl({...base,editor:'off'}),null);
    assert.equal(editorUrl({...base,editor:undefined}),null);
    assert.equal(editorUrl({...base,editor:'constructor'}),null);
    assert.equal(editorUrl({...base,root:''}),null);
    assert.equal(editorUrl({...base,root:'shop'}),null);
    assert.equal(editorUrl({...base,root:undefined}),null);
    // The path comes from the file, which may have been made by somebody else: it must stay inside the folder.
    for (const path of ['../secret','src/../../secret','/etc/passwd','C:/Windows/win.ini','\\\\server\\share','src//a.ts','','a\nb',null])
        for (const editor of ['vscode','zed','jetbrains-idea','custom'])
            assert.equal(editorUrl({...base,editor,path,template:'x://open/{path}'}),null,editor+' '+path);
});

test('a template of the viewer covers an editor that is not listed',()=>{
    const base={editor:'custom',root:'/srv/dev/My Shop',path:'src/a#b.ts',line:12};
    assert.equal(editorUrl({...base,template:'vscode-insiders://file/{path}:{line}'}),'vscode-insiders://file/srv/dev/My%20Shop/src/a%23b.ts:12');
    assert.equal(editorUrl({...base,root:'C:\\shop',template:' other-editor://open?file={path}&line={line} '}),'other-editor://open?file=C:/shop/src/a%23b.ts&line=12');
    assert.equal(cleanTemplate('x-editor://{path}'),'x-editor://{path}');
    for (const wrong of ['','{path}','file/{path}','javascript://%0aalert(1)//{path}','JavaScript://x/{path}','data://x/{path}','http://localhost:63342/api/file/{path}',
        'https://example.test/{path}','file:///{path}','vscode://file/no-placeholder','vscode://file/{path} :{line}','vscode://file/{path}"onclick="x',
        'vscode://file/{path}<b>','vscode://'+'a'.repeat(300)+'{path}',null,7]){
        assert.equal(cleanTemplate(wrong),'',String(wrong).slice(0,40));
        assert.equal(editorUrl({...base,template:wrong}),null);
    }
});

test('the list of editors names each choice once',()=>{
    const values=editorChoices.map(([value])=>value);
    assert.equal(new Set(values).size,values.length);
    assert.deepEqual(values.slice(0,2),['vscode','zed']);
    assert.equal(editorName('vscode'),'VS Code');
    assert.equal(editorName('jetbrains-rd'),'Rider');
    assert.equal(editorName('off'),null);
    assert.equal(editorName('custom'),null);
    for (const [value,name,group] of editorChoices) {
        assert.match(name,/^[A-Za-z ]+$/);
        assert.equal(group,value.startsWith('jetbrains-')?'JetBrains':null);
        assert.equal(typeof editorUrl({editor:value,root:'/p/shop',path:'a.ts',line:1}),'string');
    }
});

test('a line of the base text is mapped to the text on disk',()=>{
    // Two lines replaced by three at the old lines 5-6, one line removed at the old line 20.
    const edits=[[4,2,4,3],[19,1,20,0]];
    assert.equal(currentLine(1,edits,40),1);
    assert.equal(currentLine(4,edits,40),4);
    assert.equal(currentLine(5,edits,40),5);
    assert.equal(currentLine(6,edits,40),6);
    assert.equal(currentLine(7,edits,40),8);
    assert.equal(currentLine(19,edits,40),20);
    // A removed line points at the line that took its place.
    assert.equal(currentLine(20,edits,40),21);
    assert.equal(currentLine(21,edits,40),21);
    assert.equal(currentLine(30,edits,40),30);
    assert.equal(currentLine(99,edits,40),40);
    assert.equal(currentLine(3,[],0),1);
    assert.equal(currentLine(3,[],10),3);
});
