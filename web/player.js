import {t,number,language,setLanguage,chooseLanguage,languages,languageNames,localize} from './i18n.js';
import {historyItem} from './history.js';
import {checksView,checkSummary} from './checks.js';
import {summaryTools} from './summary.js';
import {cleanDecisions,emptyDecisions,decide,summaryMarkdown,agentMessage,rememberDecisions,carryDecisions} from './decisions.js';
import {helpPanel,strip} from './help.js';
import {cleanRoot,cleanTemplate,currentLine,editorChoices,editorName,editorUrl} from './editor-link.js';
import {connectAgent,agentActions} from './agent.js';
import {when,clusters,loadThreads} from './threads.js';
import {getWindow} from './file-view.js';
import {offlineDictate} from './offline.js';
import {dictate} from './dictation.js';
import {Transport,peaks} from './transport.js';
import {frameAt} from './camera.js';
import {highlighting} from './highlight.js';
import {EditorState} from '@codemirror/state';
import {Decoration, EditorView, WidgetType, lineNumbers} from '@codemirror/view';
import {unifiedMergeView} from '@codemirror/merge';
import {HighlightStyle, syntaxHighlighting} from '@codemirror/language';
import {tags} from '@lezer/highlight';

const $=id=>document.getElementById(id);
const all=q=>[...document.querySelectorAll(q)];
const media=all('script.media').map(node=>{const uri=node.textContent;node.remove();return uri});
const data=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob($('data').textContent),x=>x.charCodeAt(0))),
 (key,value)=>value&&typeof value==='object'&&!Array.isArray(value)&&Number.isInteger(value.$media)&&Object.keys(value).length===1?media[value.$media]:value);
const {paths,files,voices,screens}=data;
const prefs={
 get(key,initial){try{return JSON.parse(localStorage.getItem('dash-review2.'+key))??initial}catch{return initial}},
 set(key,value){try{localStorage.setItem('dash-review2.'+key,JSON.stringify(value));return true}catch{return false}},
 drop(key){try{localStorage.removeItem('dash-review2.'+key);return true}catch{return false}}
};
// The viewer's saved choice wins over the language of the built file and of the browser.
setLanguage(chooseLanguage(prefs.get('lang',null),data.lang,navigator.languages));
let variant=prefs.get('theme',data.variant);
if(!['focus','workbench','review'].includes(variant))variant='workbench';
let historyOpen=false,branch=null,checkpoint=null,route='home';
const savedVoice=Object.keys(voices).find(k=>voices[k].label===prefs.get('voice','')) || 'v0';
let activePath=null;
let revealPath=true;
const scenes=['clip','page'];
const label=key=>scenes.includes(key)?t('scene.'+key):null;
const hint=key=>scenes.includes(key)?t('scene.'+key+'.hint'):null;
document.body.className=variant;

document.title='Dash Review · '+data.title;
const icons={
 chat:'M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9l-6 4V5a1 1 0 0 1 1-1M7 9h10m-10 4h6',
 copy:'M8 8h12v13H8zM4 16V3h11',
 screen:'M3 4h18v13H3zM8 21h8m-4-4v4M10 8l5 3-5 3z',
 history:'M3 5v5h5M3.5 10a9 9 0 1 1 1.5 7M12 7v5l3 2',
 chart:'M4 3v18h17M9 16v-5m5 5V5m5 11V8',
 layout:'M3 4h18v16H3zM3 9h18M9 9v11',
 gear:'M9 4l1-2h4l1 2 3 1 2 3-1 3 1 4-2 3-3 1-1 3h-4l-1-3-3-1-2-3 1-4-1-3 2-3zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
 left:'M3 4h18v16H3zM9 4v16',right:'M3 4h18v16H3zM15 4v16',
 checklist:'M4 6l1 1 2-3M4 12l1 1 2-3M4 18l1 1 2-3M10 6h10m-10 6h10m-10 6h10',
 check:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
 git:'M3 12h5m8 0h5m-5 0a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
 full:'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',fold:'M8 8l4-4 4 4m-8 8 4 4 4-4',
 search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
 folder:'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v11H3z',
 file:'M5 3h9l5 5v13H5zM14 3v5h5M10 12l-2 2 2 2m4-4 2 2-2 2',
 external:'M6 18 18 6M7 6h11v11',target:'M12 2v4m0 12v4M2 12h4m12 0h4m-2 0a8 8 0 1 1-16 0 8 8 0 1 1 16 0m-6 0a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 minus:'M5 12h14',plus:'M5 12h14M12 5v14',fit:'M4 4h4v4H4zM16 4h4v4h-4zM4 16h4v4H4zM16 16h4v4h-4z',
 return:'M9 6l-6 5 6 5M4 11h10q7 0 7 7',wave:'M3 10v4m4-7v10m5-14v18m5-14v10m4-7v4',
 prev:'M5 5v14M18 5 8 12l10 7z',next:'M19 5v14M6 5l10 7-10 7z',
 mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v4m-4 0h8',
 close:'M6 6l12 12M18 6 6 18',play:'M7 4v16l13-8z',pause:'M6 5h4v14H6zM14 5h4v14h-4z',
 arrow:'M9 6l6 6-6 6',down:'M6 9l6 6 6-6',code:'M7 7l-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
 sound:'M3 9h4l5-5v16l-5-5H3ZM16 8q4 4 0 8m3-11q7 7 0 14',mute:'M3 9h4l5-5v16l-5-5H3ZM16 9l6 6m0-6-6 6',
 window:'M3 4h18v16H3zM3 9h18m-15-2.5h.5m2 0h.5',
 // Summary: the section itself and one sign per status.
 sum:'M9 4h6v3H9zM9 5H6v16h12V5h-3M9 14l2 2 4-5',
 cross:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9 9l6 6m0-6-6 6',differ:'M5 9h14M5 15h14M15 5 9 19',
 half:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 3v18M8.5 4v16M5 7v10',dash:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12h8',
 ask:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.8.5-1.1 1-1.1 1.8M12 16.6v.4',
 // Decisions in the Summary: a switch that is not pressed yet, and a problem an acceptance overrides.
 tick:'M5 12.5l4.5 4.5L19 7.5',warn:'M12 3.5 2.5 20h19zM12 10v4.5m0 2.6v.4',
};
$('symbols').innerHTML=Object.entries(icons).map(([id,d])=>'<symbol id="i-'+id+'" viewBox="0 0 24 24"><path d="'+d+'"/></symbol>').join('');
const icon=id=>'<svg aria-hidden="true"><use href="#i-'+id+'"/></svg>';
for(const b of all('[data-i]')) b.insertAdjacentHTML('afterbegin',icon(b.dataset.i));
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const time=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
const format=number;
const on=(el,flag)=>{el.classList.toggle('on',flag);el.setAttribute('aria-pressed',String(flag))};
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const change=Object.create(null);
for (const {path,status} of data.changes) change[path]=status;
const byId=id=>files.find(x=>x.id===id);
const {brief:briefSteps,result:sourceSteps}=data.steps;
const available=Object.keys(data.steps).filter(k=>data.steps[k].length);
// The criteria are the chapters of the task. A walkthrough without a task has none, as its Summary says.
const entries=briefSteps.map((s,i)=>({
 title:s.label, text:s.caption, result:sourceSteps.findIndex(r=>r.criterion===i)
}));
const audio=new Transport($('voice'),()=>{
 pause();go(index,false,progress());$('volume').disabled=$('mute').disabled=true;
 popup(t('track.error.title'),'<p>'+t('track.error.text')+'</p>');
}),sample=$('sample');
$('logo').textContent=Array.from(data.project)[0].toUpperCase();
document.querySelector('.projectline strong').textContent=data.project;
document.querySelector('.project h1').textContent=data.title;
document.querySelector('.reqIntro span').textContent=data.source;
// Static labels of the template and the header. Runs again when the language changes.
function headings(){
 document.documentElement.lang=language();
 localize(document);
 $('taskId').textContent=data.task+(data.worktree?' · '+t('worktree'):'');
 if(briefSteps.length)$('taskId').title=t('task.open');
 if(data.worktree)$('changed').title=t('scope.worktree');
 document.querySelector('#changed span').textContent=format(data.changes.length);
 // The sign is drawn together with the label, so a change of language keeps it. A narrow header shows the short form.
 const checkCount=checkSummary(data.checks);
 $('verified').innerHTML=icon(checkCount.sign)+'<span>'+escape(checkCount.label)+'</span><b>'+escape(checkCount.short)+'</b>';
 $('verified').title=checkCount.label;
 $('verified').classList.toggle('negative',checkCount.problem);
 for(const option of $('speed').options)option.textContent=format(Number(option.value))+'×';
}
headings();
for(const key of ['brief','result'])$(key).hidden=!available.includes(key);
// The summary compares the result with the task, so it needs result chapters.
const outcome=sourceSteps.length?data.outcome:undefined,summaryUi=outcome&&summaryTools(data,icon,escape);
let summaryOpen=false;
$('summary').hidden=!outcome;
// The developer's decisions on the criteria of this walkthrough. They are kept in this browser under the id of
// the walkthrough and are never part of the file. Without storage they last until the page is reloaded.
const decisionKey='decisions.'+data.id;
let decisions=cleanDecisions(prefs.get(decisionKey,null),outcome),decisionsKept=true,cleared=null,sumNote=null,copyText='',shownInfo=null;
// Accepted rows whose note the viewer has opened.
const noting=new Set();
const decided=()=>Object.keys(decisions.criteria).length+Object.keys(decisions.outside).length;
// A named task also remembers its decisions by criterion title, so the next build of that task starts from them.
const taskKey=outcome&&data.task&&data.task!==data.project?'decisions.task.'+JSON.stringify([data.project,data.task]):null;
function keepDecisions(){
 decisionsKept=decided()?prefs.set(decisionKey,decisions):prefs.drop(decisionKey);
 if(taskKey){if(decided())prefs.set(taskKey,rememberDecisions(data,decisions));else prefs.drop(taskKey)}
}
// A build opened for the first time takes over the decisions whose criterion kept its status since they were made.
let carriedOver=null;
if(taskKey&&prefs.get(decisionKey,null)===null){
 const taken=carryDecisions(data,prefs.get(taskKey,null));
 if(taken.carried||taken.dropped){carriedOver=taken;if(taken.carried){decisions=taken.decisions;decisionsKept=prefs.set(decisionKey,decisions)}}
}
const narrow=()=>innerWidth<=1030;
let phase='result',speaker=savedVoice,steps=[],track,ends,index=0,view,version,mode=data.changes.length?'changed':'all',preferred=variant==='focus'?'page':'clip',manual=false,follow=true,want=false,token=0;
let treeOpen=variant==='workbench'&&!narrow(),criteria=variant==='review'&&!narrow()&&entries.length>0,chapters=!narrow();
let scale=1,x=0,y=0,planeWidth,planeHeight,sourceWidth,sourceHeight,offsetX=0,offsetY=0;
function panels(){
 $('project').hidden=!treeOpen;$('requirements').hidden=!criteria;$('chapters').hidden=!chapters||!!checkpoint;
 if(treeOpen&&view){revealPath=true;tree()}
 on($('treeToggle'),treeOpen);on($('criteriaToggle'),criteria);on($('chapterToggle'),chapters);
}
function panel(name){
 if(branch||checkpoint)leaveDiscussion(false);
 if(name==='files'){treeOpen=!treeOpen;criteria=false;if(narrow())chapters=false}
 if(name==='criteria'){criteria=!criteria;treeOpen=false;if(narrow())chapters=false}
 if(name==='chapters'){chapters=!chapters;if(narrow())criteria=treeOpen=false}
 panels();
}
$('treeToggle').onclick=$('closeTree').onclick=()=>panel('files');
$('criteriaToggle').onclick=$('closeCriteria').onclick=()=>panel('criteria');
$('chapterToggle').onclick=$('closeChapters').onclick=()=>panel('chapters');
let desktopRail=!!prefs.get('railExpanded',false),mobileRail=false;
function syncRail(){
 const expanded=historyOpen||(narrow()?mobileRail:desktopRail);
 $('rail').classList.toggle('open',expanded);
 $('expand').setAttribute('aria-expanded',String(expanded));
 $('brand').title=t(expanded?'rail.collapse':'rail.expand');
}
$('brand').onclick=$('expand').onclick=()=>{
 if(historyOpen){toggleHistory(false);return}
 if(narrow())mobileRail=!mobileRail;
 else{desktopRail=!desktopRail;prefs.set('railExpanded',desktopRail)}
 syncRail();
};
syncRail();
$('home').onclick=()=>{toggleHistory(false);navigate('home')};
$('full').onclick=async()=>{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()};
let opened=new Set();
for(const path of Object.keys(data.sources)){
 const parts=path.split('/');
 for(let i=1;i<parts.length;i++)opened.add(parts.slice(0,i).join('/'));
}
const originalFolders=new Set(opened);
function tree(){
 const query=$('query').value.trim().toLowerCase();
 const active=activePath;
 if(active&&revealPath){
   const bits=active.split('/');
   for(let i=1;i<bits.length;i++)opened.add(bits.slice(0,i).join('/'));
 }
 const pathsNow=mode==='all'?paths:Object.keys(change);
 const list=pathsNow.filter(p=>p.toLowerCase().includes(query));
 const rows=[];
 function draw(nodes,depth,parent){
    const dirs=new Map(),items=[];
    for(const file of nodes){
        const part=file.slice(parent.length).split('/')[0];
        if(parent+part===file){items.push(file);continue}
        if(!dirs.has(part))dirs.set(part,[]);
        dirs.get(part).push(file);
    }
    for(let [name,group] of dirs){
        let key=parent+name;
        if(mode==='changed'){
            while(group.every(p=>p.slice(key.length+1).includes('/')) && new Set(group.map(p=>p.slice(key.length+1).split('/')[0])).size===1){
                const next=group[0].slice(key.length+1).split('/')[0];name+='/'+next;key+='/'+next;
            }
        }
        const open=query?list.length<=500||opened.has(key):opened.has(key);
        rows.push('<button class="folder" aria-expanded="'+!!open+'" data-dir="'+escape(key)+'" style="padding-left:'+(4+depth*11)+'px">'+icon(open?'down':'arrow')+icon('folder')+'<span>'+escape(name)+'</span></button>');
        if(open)draw(group,depth+1,key+'/');
    }
    for(const p of items){
        const modified=change[p],file=files.find(e=>e.path===p),added=modified==='A';
        const label=p.split('/').at(-1);
        rows.push('<button class="file '+(file?'available ':'')+(p===active?'on':'')+'" data-path="'+escape(p)+'" title="'+escape(p)+'" style="padding-left:'+(10+depth*11)+'px">'+icon('file')+'<span>'+escape(label)+'</span>'+(modified?'<em class="'+(added?'':'mod')+'">'+modified+'</em>':'')+'</button>');
    }
 }
 draw(list,0,'');
 if(active&&!rows.some(row=>row.includes('data-path="'+escape(active)+'"'))){
   const title=t(mode==='changed'&&!change[active]?'tree.unchanged':'tree.outside');
   rows.unshift('<div class="pinTitle">'+title+'</div><button class="file on pinned" title="'+escape(active)+'" data-path="'+escape(active)+'">'+icon('file')+'<span>'+escape(active.split('/').at(-1))+'</span></button>');
 }
 $('tree').innerHTML=rows.join('')||'<p class="dim">'+t('tree.none')+'</p>';
 $('fileInfo').innerHTML=mode==='all'?t('tree.paths',{count:list.length,code:Object.keys(data.sources).length}):
 t('tree.files',{count:list.length})+' &nbsp; <b>+'+format(data.summary.added)+'</b> &nbsp; <i>−'+format(data.summary.deleted)+'</i>';
 $('fileInfo').title=t('tree.lines');
 const marked=$('tree').querySelector('.file.on');
 if(marked){
   marked.setAttribute('aria-current','true');
   if(revealPath&&!$('project').hidden)marked.scrollIntoView({block:'nearest',inline:'nearest'});
 }
 revealPath=false;
 on($('changed'),mode==='changed');on($('all'),mode==='all');
}
$('tree').onclick=e=>{
 const b=e.target.closest('button');if(!b)return;
 const k=b.dataset.dir;
 if(k){if($('query').value) $('query').value='';opened.has(k)?opened.delete(k):opened.add(k);tree();return}
 const file=files.find(f=>f.path===b.dataset.path);
 if(file)explore(file.path===byId(view)?.path?view:file.id);
 else pathOnly(b.dataset.path);
};
for(const scope of ['changed','all'])$(scope).onclick=()=>{mode=scope;opened=new Set(mode==='all'?[]:originalFolders);$('query').value='';revealPath=true;tree()};
$('fold').onclick=()=>{opened=opened.size?new Set():new Set(mode==='all'?[]:originalFolders);$('query').value='';tree()};
$('query').oninput=()=>{revealPath=true;tree()};
let light=variant==='review';
function palette(){return HighlightStyle.define([
 {tag:tags.keyword,color:light?'#7555b5':'#c5a6ff'},
 {tag:[tags.typeName,tags.className,tags.constant(tags.name)],color:light?'#935920':'#f7ce92'},
 {tag:tags.variableName,color:light?'#255e99':'#aacaf0'},
 {tag:[tags.function(tags.name),tags.definition(tags.function(tags.variableName))],color:light?'#075f82':'#8ddafa'},
 {tag:[tags.number,tags.bool,tags.string],color:light?'#147353':'#8de0c1'},
 {tag:tags.comment,color:light?'#748196':'#8f9cae'}
]);}
const editor=new EditorView({parent:$('editor')});
let codeContext=Number(prefs.get('codeContext',0));
if(![0,15,40,100].includes(codeContext))codeContext=0;
let extraAbove=0,extraBelow=0,currentWindow=null,renderSerial=0;
const choices=()=>[0,15,40,100].map(n=>'<option value="'+n+'">'+(n?t('code.around',{count:n}):t('code.whole'))+'</option>').join('');
function contextChoices(){$('width').innerHTML=choices();$('width').value=String(codeContext)}
contextChoices();
function changeContext(size){
 codeContext=Number(size);
 prefs.set('codeContext',codeContext);
 $('width').value=String(codeContext);
 extraAbove=extraBelow=0;
 if(byId(view)){
  pause();manual=true;controls();code(byId(view),false,cursorLine());
 }
}
$('width').onchange=e=>changeContext(e.target.value);
for(const id of ['above','below'])$(id).onclick=()=>{
 pause();manual=true;controls();
 if(id==='above')extraAbove+=codeContext;
 else extraBelow+=codeContext;
 code(byId(view),true,currentWindow.center+1,cursorLine());
};
function cursorLine(){
 return currentWindow.from+editor.state.doc.lineAt(editor.state.selection.main.head).number;
}
// Open in the editor. The choice and the project folder live in this browser, the folder under the name of the
// project. An agent session tells its own folder. Neither is ever part of the file, which may be shared.
let editorChoice=prefs.get('editor','off'),editorTemplate=prefs.get('editorTemplate',''),sessionRoot='';
const savedRoots=()=>{const all=prefs.get('editorRoots',{});return all&&typeof all==='object'&&!Array.isArray(all)?all:{}};
const savedRoot=()=>Object.hasOwn(savedRoots(),data.project)?savedRoots()[data.project]:'';
const projectRoot=()=>sessionRoot||cleanRoot(savedRoot());
// The link for `shown`, a line of the open version of the file `path`, or null. The editor opens the file as it is
// on disk, so a line of the base version is mapped to the current text, and a deleted file has no link.
function editorTarget(path,shown){
 const source=data.sources[path];
 if(!source||source.current===null)return null;
 const total=source.current.split('\n').length-Number(source.current.endsWith('\n'));
 const line=version==='before'&&source.previous!=null?currentLine(shown,source.edits,total):shown;
 const href=editorUrl({editor:editorChoice,root:projectRoot(),path,line,template:editorTemplate});
 return href&&{href,title:t('editor.open.title',{path,line})};
}
// The same link at the end of the chosen line.
class OpenLine extends WidgetType{
 constructor(target){super();this.target=target}
 eq(other){return other.target.href===this.target.href&&other.target.title===this.target.title}
 toDOM(){
  const link=document.createElement('a');
  link.className='lineOpen';link.href=this.target.href;link.title=this.target.title;
  link.setAttribute('aria-label',this.target.title);link.innerHTML=icon('external');
  return link;
 }
 ignoreEvent(){return true}
}
function editorLink(){
 const f=byId(view),link=$('editorLink');
 const target=f&&!$('editor').hidden&&currentWindow?editorTarget(f.path,cursorLine()):null;
 link.hidden=!target;
 if(!target)return;
 const name=editorName(editorChoice);
 link.href=target.href;link.title=target.title;
 link.querySelector('span').textContent=name?t('editor.open',{editor:name}):t('editor.open.own');
}
// After the choice, the folder or the language changed: the link by the path and the one on the chosen line.
function refreshEditorLinks(){
 editorLink();
 if(byId(view)&&currentWindow&&!$('editor').hidden)code(byId(view),true,currentWindow.center+1,cursorLine());
}
function chooseLine(cm,block,event){
 if(event.button!==0)return false;
 event.preventDefault();pause();manual=true;controls();
 cm.dispatch({selection:{anchor:block.from}});
 showWindow();
 return true;
}
function showWindow(){
 if(!currentWindow||!byId(view)||$('editor').hidden)return;
 const {from,to,total}=currentWindow;
 $('range').textContent=from||to<total?(from+1)+'–'+to+' / '+format(total):t('code.total',{count:total});
 $('crumbs').lastElementChild.textContent=String(cursorLine());
 $('crumbs').title=activePath+'#L'+cursorLine();
 $('above').hidden=!from;$('below').hidden=to===total;
 $('above').textContent=t('code.above',{count:Math.min(codeContext,from)});
 $('below').textContent=t('code.below',{count:Math.min(codeContext,total-to)});
 editorLink();
}
function code(f,keepPosition=false,focusLine,selectedLine){
 const old=version==='before';
 const target=focusLine??(old?f.oldStart:f.start);
 const radius=codeContext||Infinity;
 let seen;
 if(keepPosition&&currentWindow){
   const block=editor.lineBlockAtHeight(Math.max(0,editor.scrollDOM.scrollTop-editor.documentPadding.top));
   seen={number:editor.state.doc.lineAt(block.from).number+currentWindow.from,dy:editor.scrollDOM.scrollTop-block.top};
 }
 currentWindow=getWindow(data.sources[f.path],version,target,radius+extraAbove,radius+extraBelow);
 const {doc,from,original,center}=currentWindow;
 const extensions=[EditorState.readOnly.of(true),EditorView.editable.of(false),lineNumbers({formatNumber:n=>String(n+from),domEventHandlers:{mousedown:chooseLine}}),syntaxHighlighting(palette()),EditorView.lineWrapping];
 // The language comes from the file name. Only the languages of this walkthrough's files are in the build.
 extensions.push(...highlighting(f.path,from,()=>{
  const source=data.sources[f.path],full=old?source.previous??source.current:source.current;
  return full.split('\n').slice(0,from).join('\n');
 },light));
 if(version==='diff')extensions.push(unifiedMergeView({original,mergeControls:false}));
 const highlight=Decoration.line({class:'focus-line'});
 const offset=clamp((selectedLine??(center+1))-1,from,currentWindow.to-1)-from;
 const start=doc.split('\n',offset).reduce((v,s)=>v+s.length+1,0);
 extensions.push(EditorView.decorations.compute(['selection'],s=>{
  const line=s.doc.lineAt(s.selection.main.head),target=editorTarget(f.path,from+line.number);
  // With a link the line keeps room for it at its right edge, so the link never lies over the code.
  return Decoration.set(target?[Decoration.line({class:'focus-line opens'}).range(line.from),
   Decoration.widget({widget:new OpenLine(target),side:1}).range(line.to)]:[highlight.range(line.from)],true);
 }));
 editor.setState(EditorState.create({doc,extensions,selection:{anchor:start}}));
 showWindow();
 const serial=++renderSerial;
 const reveal=()=>{
   if($('editor').hidden||serial!==renderSerial)return;
   if(seen){
     const pos=editor.state.doc.line(seen.number-from).from;
     editor.scrollDOM.scrollTop=editor.lineBlockAt(pos).top+seen.dy;
   }else{
     editor.dispatch({effects:EditorView.scrollIntoView(start,{y:'center'})});
   }
 };
 requestAnimationFrame(()=>{reveal();requestAnimationFrame(reveal)});
}
function content(id,requested){
 const step=steps[index],f=byId(id);
 view=id;const image=!f;
 const canDiff=!!f && data.sources[f.path].edits.length>0;
 $('sourcePanel').hidden=$('codeTools').hidden=image;
 extraAbove=extraBelow=0;
 activePath=(f??byId(step.target.id)).path;
 revealPath=true;
 if(image)version=phase==='brief'?'before':'after';
 else if(phase==='brief'||!f.start)version='before';
 else if(!f.oldStart)version='after';
 else{
   version=requested??(step.tabs.includes(id)?f.view:'diff');
   if(version==='diff'&&!canDiff)version='after';
 }
 $('modes').hidden=image||phase==='brief';$('basis').hidden=phase!=='brief';
 for(const b of all('[data-version]')){
   const key=b.dataset.version;on(b,key===version);
   b.disabled=key==='diff'?!canDiff:key==='before'?!f?.oldStart:!f?.start;
 }
 $('stage').hidden=$('zoom').hidden=$('sourceTag').hidden=!image;$('editor').hidden=image;
 tabline();
 const crumbs=image?[data.project,step.label]:[...f.path.split('/'),String(version==='before'?f.oldStart:f.start)];
 $('crumbs').innerHTML=crumbs.map(v=>'<span>'+escape(v)+'</span>').join(icon('arrow'));
 $('crumbs').title=crumbs.join('/');
 if(image){
    sourceWidth=planeWidth=step.target.width;
    sourceHeight=planeHeight=step.target.height;
    offsetX=offsetY=0;
    Object.assign($('plane').style,{width:planeWidth+'px',height:planeHeight+'px'});
    Object.assign($('shot').style,{left:offsetX+'px',top:offsetY+'px',width:sourceWidth+'px',height:sourceHeight+'px'});
    follow=true;renderFrame();
 }else code(f);
 tree();controls();editorLink();
}
// Tabs of the open chapter with their hints. Also redrawn when the language changes.
function tabline(){
 const step=steps[index],id=view,f=byId(id);
 const ids=[...(step.target.screen?scenes:[]),...step.tabs];
 if(!ids.includes(id))ids.push(id);
 $('tabs').innerHTML=ids.map(k=>'<button data-tab="'+k+'" class="'+(id===k?'on':'')+'">'+icon(k==='clip'?'target':k==='page'?'window':'code')+escape(label(k)??byId(k).name)+'</button>').join('');
 $('meaning').textContent=hint(id)??f.note;
 for(const button of $('tabs').querySelectorAll('button')){
    const k=button.dataset.tab;button.title=hint(k)??byId(k).note;
 }
 $('tabs').querySelector('.on')?.scrollIntoView({block:'nearest',inline:'nearest'});
 if(!f)$('sourceTag').textContent=t(phase==='brief'?'scene.brief':'scene.result');
}
$('tabs').onclick=e=>{const b=e.target.closest('button');if(!b)return;const id=b.dataset.tab;if(id==='page'||id==='clip'){preferred=id;manual=false;content(id)}else explore(id)};
for(const b of all('[data-version]'))b.onclick=()=>explore(view,b.dataset.version);
function explore(id,which){
 if(phase==='brief'&&!byId(id)?.oldStart){if(!sourceSteps.length){popup(t('explore.noBase.title'),'<p>'+t('explore.noBase.text')+'</p>');return}popup(t('explore.newer.title'),'<p>'+t('explore.newer.text')+'</p><button id="newer" class="on">'+t('explore.newer.show')+'</button>');$('newer').onclick=()=>{dialog.close();load('result',speaker,Math.max(0,entries[steps[index].criterion]?.result??0));explore(id,which)};return}
 pause();manual=true;
 if(narrow()){treeOpen=criteria=chapters=false;panels()}
 content(id,which);
}
const stage=$('stage');
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
function place(){
 const w=stage.clientWidth,h=stage.clientHeight;
 x=clamp(x,Math.min(w-planeWidth*scale-40,-30),Math.max(w-60,30));
 y=clamp(y,Math.min(h-planeHeight*scale-45,-30),Math.max(h-65,30));
 $('plane').style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
 $('pct').textContent=Math.round(scale*100)+'%';on($('camera'),follow);
}
function renderFrame(){
 if(stage.hidden||!stage.clientWidth)return;
 const {key,x:px,y:py,cursor}=frameAt(steps[index].target.frames,progress(),reduced.matches);
 if($('shot').dataset.name!==key){$('shot').src=screens[key];$('shot').dataset.name=key}
 const cx=px*sourceWidth,cy=py*sourceHeight;
 Object.assign($('pointer').style,{left:cx+'px',top:cy+'px'});
 $('pointer').hidden=!cursor;
 if(!follow)return;
 const w=stage.clientWidth,h=stage.clientHeight;
 const overview=Math.max(.03,Math.min((w-24)/planeWidth,(h-104)/planeHeight));
 const close=Math.max(overview,Math.min(overview*1.35,1.4,Math.max(.1,(h-90)/sourceHeight)));
 scale=view==='page'?overview:close;
 x=clamp(w/2-cx*scale,w-planeWidth*scale,0);y=clamp(h/2-6-cy*scale,h-planeHeight*scale,0);
 if(planeWidth*scale<=w)x=(w-planeWidth*scale)/2;
 if(planeHeight*scale<=h)y=(h-planeHeight*scale)/2;
 place();
}
function inspect(){
 pause();manual=true;follow=false;controls();place();
}
function zoomTo(value,left=stage.clientWidth/2,top=stage.clientHeight/2){
 inspect();const k=clamp(value,.12,5);
 x=left+(x-left)*k/scale;y=top+(y-top)*k/scale;scale=k;place();
}
$('camera').onclick=()=>{follow=true;manual=false;renderFrame();controls()};
$('in').onclick=()=>zoomTo(scale*1.24);$('out').onclick=()=>zoomTo(scale/1.24);$('pct').onclick=()=>zoomTo(1);
$('fit').onclick=()=>{inspect();scale=Math.max(0.1,Math.min((stage.clientWidth-20)/planeWidth,(stage.clientHeight-104)/planeHeight));x=(stage.clientWidth-planeWidth*scale)/2;y=(stage.clientHeight-planeHeight*scale)/2;place()};
stage.onwheel=e=>{e.preventDefault();const r=stage.getBoundingClientRect();zoomTo(scale*Math.exp(-e.deltaY*.0016),e.clientX-r.left,e.clientY-r.top)};
let drag;
stage.onpointerdown=e=>{if(e.button!==0)return;inspect();stage.setPointerCapture(e.pointerId);drag=[e.clientX-x,e.clientY-y]};
stage.onpointermove=e=>{if(!drag)return;x=e.clientX-drag[0];y=e.clientY-drag[1];place()};
stage.onpointerup=stage.onpointercancel=stage.onlostpointercapture=()=>drag=null;
new ResizeObserver(()=>{if(follow)renderFrame();else if(!stage.hidden)place()}).observe(stage);
const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d');
function progress(){
 const start=ends[index-1]??0;
 return clamp((audio.currentTime-start)/(ends[index]-start),0,1);
}
function wave(){
 const w=canvas.width,h=canvas.height;
 if(!w||!track)return;
 const total=ends.at(-1),fraction=audio.currentTime/total,style=getComputedStyle(document.body);
 const base=light?'#a2b2c0':'#586479',accent=style.getPropertyValue('--accent');
 ctx.clearRect(0,0,w,h);
 for(let x=0;x<w;x+=7){
   const val=track.samples?track.samples[Math.floor(x*track.samples.length/w)]:0;
   const height=4+(h-8)*Math.sqrt(val);
   ctx.fillStyle=x/w<fraction?accent:base;ctx.fillRect(x,(h-height)/2,4,height);
 }
 $('time').textContent=time(audio.currentTime);$('seek').value=audio.currentTime;
}
new ResizeObserver(()=>{canvas.width=canvas.clientWidth*2;canvas.height=canvas.clientHeight*2;wave()}).observe(canvas);
function nav(){
 const step=steps[index];
 $('subtitle').textContent=step.caption;
 $('position').textContent=(index+1)+' / '+steps.length;
 $('chapterList').innerHTML=steps.map((s,i)=>{
  const start=time(ends[i-1]??0),active=i===index;
  const thumb=s.target.screen?'<img alt="" src="'+screens[s.target.frames.at(-1)[1]]+'">':icon('code');
  const prefix=variant==='focus'?'<span class="thumb">'+thumb+'</span>':'<em>'+(active?icon('wave'):String(i+1).padStart(2,'0'))+'</em>';
  return '<div class="chapterRow"><button data-chapter="'+i+'" class="'+(active?'on':'')+'" aria-current="'+active+'">'+prefix+'<span><b>'+escape(s.label)+'</b><small>'+(variant==='focus'?start:escape(byId(s.target.id).name))+'</small></span>'+(summaryUi&&phase==='result'?summaryUi.flag(s,decisions):'')+(variant==='focus'?'':'<time>'+start+'</time>')+'</button></div>';
 }).join('');
 refreshMarkers();
 $('chapterList').querySelector('.on').scrollIntoView({block:'nearest'});
 const brief=phase==='brief';
 $('detail').innerHTML='<strong>'+t(brief?'detail.brief':step.check?'detail.check':'detail.result')+'</strong>'+escape(step.detail)+
   '<button id="evidence">'+icon('code')+escape(byId(step.target.id).name)+'</button>';
 $('evidence').onclick=()=>explore(step.target.id);
 $('cards').innerHTML=entries.map((a,i)=>'<button data-card="'+i+'" class="'+(step.criterion===i?'selected':'')+'"><b>'+escape(a.title)+'</b><small>'+escape(a.text)+'</small><em>'+(a.result<0?t('criteria.none'):t('criteria.chapter',{n:a.result+1}))+'</em></button>').join('')||
   '<p class="dim">'+t('summary.noTask')+'</p>';
 $('cards').querySelector('.selected')?.scrollIntoView({block:'nearest'});
 }
function controls(){
 $('play').innerHTML=icon(want?'pause':'play');$('play').title=t(want?'pause':manual?'resume.play':'play');
 $('resume').hidden=!manual||!!checkpoint;
 $('prev').disabled=!index;$('next').disabled=index===steps.length-1;
 $('mute').innerHTML=icon(audio.volume&&!audio.muted?'sound':'mute');
}
function pause(){++token;audio.pause();want=false;controls()}
function go(i,play=false,p=0){
 if(checkpoint)leaveDiscussion(false,false);
 showSummary(false);
 // A note on where the viewer was taken has done its job once they move on.
 if(noticeKind&&noticeKind!=='first')notice(null);
 const id=++token;audio.pause();want=play;manual=false;
 index=clamp(i,0,steps.length-1);
 const s=steps[index],start=ends[index-1]??0;
 audio.currentTime=start+(ends[index]-start)*p;
 content(s.target.screen?preferred:s.target.id,s.target.view);
 nav();wave();controls();
 if(want){
   const ready=new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   audio.play(ready).then(()=>{if(token===id)tick(id)}).catch(()=>{if(token===id)pause()});
 }
}
function tick(id){
 if(!want||id!==token)return;
 if(audio.ended){pause();wave();return}
 const i=ends.findIndex(n=>n>audio.currentTime);
 if(i!==-1&&i!==index){
   index=i;const t=steps[index].target;
   content(t.screen?preferred:t.id,t.view);nav();controls();
 }
 renderFrame();wave();requestAnimationFrame(()=>tick(id));
}
audio.onended=()=>{pause();wave()};
function load(phaseId,key,start=0,p=0){
 if(!available.includes(phaseId))return;
 if(checkpoint)leaveDiscussion(false,false);
 pause();phase=phaseId;speaker=key;steps=phase==='brief'?briefSteps:sourceSteps;
 track=voices[speaker][phase];ends=track.ends;
 audio.load(track);audio.playbackRate=+$('speed').value;
 $('mute').disabled=$('volume').disabled=!track.audio;
 const current=track;
 if(track.audio&&!track.samples)peaks(track.audio).then(values=>{current.samples=values;if(current===track)wave()}).catch(()=>{});
 $('speaker').querySelector('span').textContent=voices[key].label;
 $('seek').max=ends.at(-1);$('end').textContent=time(ends.at(-1));
 $('markers').innerHTML=ends.slice(0,-1).map(n=>'<i style="left:'+n/ends.at(-1)*100+'%"></i>').join('');
 phaseButtons();

 $('verified').hidden=phase==='brief'||!data.checks.length;
 go(start,false,p);
}
function phaseButtons(){
 on($('brief'),!summaryOpen&&phase==='brief');on($('result'),!summaryOpen&&phase==='result');on($('summary'),summaryOpen);
}
// What was hidden loses its size and its scroll position: draw it again once it is back.
function redraw(){
 requestAnimationFrame(()=>{tree();wave();renderFrame();if(byId(view)&&!editor.scrollDOM.scrollTop)editor.dispatch({effects:EditorView.scrollIntoView(editor.state.selection.main.head,{y:'center'})})});
}
// The summary takes the place of the walkthrough under the header. Playback stops and keeps its position.
function showSummary(show){
 if(!outcome||show===summaryOpen)return;
 if(show){if(checkpoint)leaveDiscussion(false);pause();toggleHistory(false)}
 summaryOpen=show;
 document.querySelector('main').hidden=document.querySelector('footer').hidden=show;
 $('summaryView').hidden=!show;
 phaseButtons();
 // Drawn when opened and emptied when left, so it never keeps the text of another language.
 sumNote=null;
 if(show)drawSummary();else $('summaryView').innerHTML='';
 // Focus moves to the verdict, so the keyboard and a screen reader continue from the top of the summary.
 if(show){$('summaryView').scrollTop=0;$('sumVerdict').focus({preventScroll:true})}
 // The chapter list carries the marks of the decisions made in the summary. While another phase is being loaded
 // the chapter number may not exist in it yet: that list is drawn right after.
 else{if(steps[index])nav();redraw()}
}
function drawSummary(){
 $('summaryView').innerHTML=summaryUi.page({decisions,agent:!!sendToAgent,noting});
 shownInfo=null;drawActions();
}
// The decisions sent to the agent last live in a discussion of their own, where the reply appears.
const reviewThread=()=>threads.findLast(item=>item.review===true);
function sentState(){
 const last=sendToAgent&&reviewThread()?.messages.findLast(m=>m.by==='me');
 if(!last?.delivery)return null;
 return last.sent===JSON.stringify(decisions)?last.delivery:'stale';
}
// The line under the buttons: what the last action did, or how far the decisions sent to the agent have got.
function actionInfo(){
 const say=text=>'<p>'+text+'</p>';
 if(sumNote==='copied')return say(t('accept.copied'));
 if(sumNote==='manual')return say(t('accept.copyManually'))+'<textarea id="sumCopyText" readonly rows="9" spellcheck="false" aria-label="'+escape(t('accept.copy.text'))+'">'+escape(copyText)+'</textarea>';
 if(sumNote==='cleared')return say(t('accept.cleared'))+'<button type="button" id="sumUndo">'+icon('return')+t('accept.undo')+'</button>';
 if(sumNote==='empty')return say(t('accept.send.empty'));
 const sent=sentState();
 return (carriedOver?say((carriedOver.carried?t('accept.carried',{count:carriedOver.carried}):'')+
   (carriedOver.dropped?' '+t('accept.carried.dropped',{count:carriedOver.dropped}):'')):'')+
  (decisionsKept?'':say(t('accept.volatile')))+
  (sent?say(t('accept.sent.'+sent))+'<button type="button" id="sumThread">'+icon('chat')+t('accept.sent.open')+'</button>':'');
}
// The count of decisions, the buttons that depend on them and the line under the buttons. The table stays as it is.
function drawActions(){
 if(!summaryOpen)return;
 $('sumLine').textContent=summaryUi.line(decisions);
 $('sumSend').hidden=!sendToAgent;$('sumClear').hidden=!decided();
 const html=actionInfo();
 if(html!==shownInfo)$('sumInfo').innerHTML=shownInfo=html;
}
function decideRow(button,pointer){
 const box=button.closest('.sumDecide'),{kind}=box.dataset,i=Number(box.dataset.index),key=kind+':'+i,old=decisions[kind][i];
 const choice=button.dataset.decide;
 if(choice){
   // The pressed switch pressed again takes the decision back. A note moves with a changed decision.
   decisions=decide(decisions,kind,i,old?.state===choice?null:choice,old?.note);
   if(!decisions[kind][i])noting.delete(key);
   keepDecisions();sumNote=cleared=null;
 }else noting.add(key);
 box.outerHTML=summaryUi.control(decisions,kind,i,noting.has(key));
 const fresh=$('summaryView').querySelector('.sumDecide[data-kind="'+kind+'"][data-index="'+i+'"]'),note=fresh.querySelector('.sumNote');
 // A click goes on to the note of a row sent back. The keyboard stays on the switch it pressed.
 (note&&(!choice||(pointer&&decisions[kind][i]?.state==='rework'))?note:fresh.querySelector('[data-decide="'+choice+'"]')).focus();
 drawActions();
}
async function copySummary(){
 copyText=summaryMarkdown(data,decisions,t,{lang:language()});
 try{await navigator.clipboard.writeText(copyText);sumNote='copied'}catch{sumNote='manual'}
 drawActions();
 if(sumNote==='manual'){$('sumCopyText')?.focus();$('sumCopyText')?.select()}
}
// The decisions go through the channel of the questions, as one more message of their own discussion. It is tied
// to the first result chapter, because the channel takes a question only with a place in the walkthrough.
function sendDecisions(){
 const text=agentMessage(data,decisions,t);
 if(!text){sumNote='empty';drawActions();return}
 let thread=reviewThread();
 if(!thread){
   const step=sourceSteps[0],file=byId(step.target.id),shown=file.start?'after':'before';
   thread={...createBranch(),phase:'result',index:0,view:file.id,version:shown,p:0,at:time(0),label:step.label,
     criterion:entries[step.criterion]?.title??null,line:shown==='after'?file.start:file.oldStart,path:file.path,title:t('accept.thread'),review:true};
   threads.push(thread);
 }
 const last=thread.messages.findLastIndex(m=>m.by==='me'),same=last>=0&&thread.messages[last].text===text?thread.messages[last].delivery:null;
 sumNote=null;
 // The same text is not queued twice. After a dropped connection it is delivered again under its first number.
 if(!['sending','queued','received'].includes(same)){
   if(same!=='offline')thread.messages.push({by:'me',text,sent:JSON.stringify(decisions)});
   persistThreads();
   sendToAgent(thread,same==='offline'?last:thread.messages.length-1);
 }
 drawActions();
}
function pathOnly(path){
 popup(t('tree.pathOnly.title'),'<p style="overflow-wrap:anywhere">'+escape(path)+'</p><p>'+t('tree.pathOnly.text')+'</p>');
}
$('summary').onclick=()=>showSummary(true);
$('summaryView').onclick=e=>{
 const b=e.target.closest('button');if(!b)return;
 if(b.closest('.sumDecide')){decideRow(b,e.detail>0);return}
 if(b.id==='sumCopy'){copySummary();return}
 if(b.id==='sumSend'){sendDecisions();return}
 // Clearing can be taken back until the next decision.
 if(b.id==='sumClear'){cleared=decisions;decisions=emptyDecisions();noting.clear();keepDecisions();sumNote='cleared';drawSummary();$('sumUndo').focus();return}
 if(b.id==='sumUndo'){decisions=cleared;cleared=null;keepDecisions();sumNote=null;drawSummary();$('sumClear').focus();return}
 if(b.id==='sumThread'){jumpThread(reviewThread());return}
 const {go:chapter,criterion,file}=b.dataset;
 if(criterion!==undefined){load('brief',speaker,+criterion);$('play').focus();return}
 if(chapter!==undefined){
   if(phase==='result')go(+chapter);else load('result',speaker,+chapter);
   $('play').focus();return;
 }
 if(file===undefined)return;
 const known=files.find(f=>f.path===file);
 if(!known){pathOnly(file);return}
 if(phase==='result')showSummary(false);else load('result',speaker);
 explore(known.id);$('resume').focus();
};
$('summaryView').addEventListener('input',e=>{
 const box=e.target.closest('.sumDecide');
 if(!box||!e.target.classList.contains('sumNote'))return;
 const {kind}=box.dataset,i=Number(box.dataset.index),own=decisions[kind][i];
 if(!own)return;
 decisions=decide(decisions,kind,i,own.state,e.target.value);
 keepDecisions();sumNote=null;drawActions();
});
// A note is one line: Enter has nothing to add to it.
$('summaryView').addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.classList.contains('sumNote'))e.preventDefault()});
$('chapterList').onclick=e=>{const b=e.target.closest('[data-chapter]');if(!b)return;if(narrow()){chapters=false;panels()}go(+b.dataset.chapter,want)};
$('cards').onclick=e=>{
 const b=e.target.closest('[data-card]');if(!b)return;
 if(narrow()){criteria=false;panels()}
 const n=+b.dataset.card;
 if(phase==='brief')go(n,false);
 else if(entries[n].result<0)load('brief',speaker,n);
 else go(entries[n].result,false);
};
$('seek').oninput=e=>{const t=+e.target.value;let i=ends.findIndex(n=>n>t);if(i===-1)i=steps.length-1;const start=ends[i-1]??0;go(i,want,(t-start)/(ends[i]-start))};
$('speed').onchange=e=>audio.playbackRate=+e.target.value;
$('cc').onclick=()=>{$('caption').hidden=!$('caption').hidden;on($('cc'),!$('caption').hidden)};
$('volume').oninput=e=>{audio.volume=+e.target.value;audio.muted=false;controls()};
$('mute').onclick=()=>{audio.muted=!audio.muted;if(!audio.volume){audio.volume=1;audio.muted=false;$('volume').value=1}controls()};
$('play').onclick=()=>checkpoint?leaveDiscussion(true):want?pause():audio.ended||audio.currentTime>=ends.at(-1)-.03?go(0,true):go(index,true,progress());
$('resume').onclick=()=>go(index,true,progress());
$('prev').onclick=()=>go(index-1,want);$('next').onclick=()=>go(index+1,want);$('replay').onclick=()=>go(index,true);

$('brief').onclick=()=>{
 // From the summary the same phase comes back where it was paused.
 if(summaryOpen&&phase==='brief'){showSummary(false);return}
 load('brief',speaker,steps[index].criterion??0);
};
$('result').onclick=()=>{
 if(phase==='result'){showSummary(false);return}
 const i=entries[steps[index].criterion]?.result??-1;
 if(i<0){
   // No result chapter is linked to this criterion: the result opens from its start, and a line under the header says why.
   const title=steps[index].label;
   load('result',speaker,0);
   notice('noResult',()=>strip(icon,escape(t('hint.noResult',{title})),[],t('close')));
   return;
 }
 load('result',speaker,i);
};
document.addEventListener('visibilitychange',()=>{if(document.hidden){pause();sample.pause();stopRecording();rememberPlayhead()}});
document.addEventListener('keydown',e=>{
 if($('dialog').open||e.target.closest('input,select,a,textarea,[contenteditable=true]'))return;
 // The question mark opens the help from every page. The key that types it differs between keyboard layouts.
 if(e.key==='?'&&!e.ctrlKey&&!e.altKey&&!e.metaKey){e.preventDefault();showHelp();return}
 if(e.key==='Escape'&&route!=='home'){navigate('home');return}
 if(route!=='home')return;
 // The summary is a static page: only Escape acts, and it returns to the walkthrough.
 if(summaryOpen){if(e.key==='Escape')showSummary(false);return}
 if(e.key==='Escape'&&checkpoint){leaveDiscussion(false);return}
 if(!e.ctrlKey&&!e.altKey&&!e.metaKey&&e.code==='KeyQ'){e.preventDefault();openDiscussion();return}
 if(e.key==='Escape'){if(narrow()){treeOpen=chapters=criteria=false;panels()}toggleHistory(false);return}
 if(e.code==='Space'&&!e.target.closest('button:focus-visible')){e.preventDefault();$('play').click()}
 if(e.key==='ArrowRight')$('next').click();if(e.key==='ArrowLeft')$('prev').click();
});
let compact=narrow();
// A narrow window closes the side panels. A wide one gets back the panels its theme opens, chapters included.
window.addEventListener('resize',()=>{if(narrow()!==compact){compact=narrow();toggleHistory(false);
 if(compact)treeOpen=criteria=chapters=false;
 else{treeOpen=variant==='workbench';criteria=variant==='review'&&entries.length>0;chapters=true}
 panels()}});
const dialog=$('dialog');
function popup(title,html,wide=false){
 pause();sample.pause();$('dtitle').textContent=title;$('content').innerHTML=html;
 dialog.classList.toggle('wide',wide);
 if(!dialog.open)dialog.showModal();
}
// One line under the header: the hint of a first visit, or a note on where the viewer was taken. It is part of the
// page flow, so it never covers the code, and it never starts playback. `draw` words it again in another language.
let noticeKind=null,noticeDraw=null;
function drawNotice(){
 $('notice').hidden=!noticeDraw;
 $('notice').innerHTML=noticeDraw?noticeDraw():'';
}
function notice(kind,draw=null){noticeKind=draw?kind:null;noticeDraw=draw;drawNotice()}
// The hint is shown until it is closed once in this browser: the choice is kept with the other preferences.
function dismissHint(){
 prefs.set('hint',1);
 if(noticeKind==='first')notice(null);
}
$('notice').onclick=e=>{
 const action=e.target.closest('[data-strip]')?.dataset.strip;
 if(action==='help')showHelp();
 else if(action==='seen')dismissHint();
 else if(action==='restart')go(0);
 else if(action)notice(null);
};
// Help: what a first-time viewer cannot guess. Drawn when opened, so it follows the language and the session.
function showHelp(){
 dismissHint();
 popup(t('help.title'),helpPanel({icon,engine:data.engine,summary:!!outcome,agent:!!sendToAgent,served:catalogAvailable,
   editor:editorChoice!=='off'&&!!projectRoot()}),true);
}
$('help').onclick=showHelp;
$('dismiss').onclick=()=>dialog.close();
dialog.onclose=()=>sample.pause();
dialog.onclick=e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()}};
const rows=items=>items.map(([key,val])=>'<div class="row"><span>'+key+'</span><strong>'+val+'</strong></div>').join('');
$('taskId').onclick=()=>{if(briefSteps.length)$('brief').click();if(!criteria)panel('criteria')};
// The counter of checks leads to the list it counts: the checks at the end of the summary, under the same heading.
$('verified').onclick=()=>{showSummary(true);$('sumChecks')?.scrollIntoView({block:'start'})};
let library=[],catalogAvailable=false,localSpeech=false,sendToAgent;
async function refreshLibrary(){
 if(location.hostname!=='127.0.0.1'||!/^\/[a-f0-9]{48}\/[^/]+\.html$/.test(location.pathname))return;
 try{
  const response=await fetch('index.json',{redirect:'error',credentials:'omit',cache:'no-store'});
  if(!response.ok)return;
  catalogAvailable=response.headers.get('X-DashReview-Library')==='1';
  localSpeech=response.headers.get('X-DashReview-Dictation')==='vosk';
  // An agent session knows the folder of its project and tells it to its own pages only.
  let told='';
  try{told=cleanRoot(decodeURIComponent(response.headers.get('X-DashReview-Project')??''))}catch{}
  if(told&&told!==sessionRoot){sessionRoot=told;refreshEditorLinks();if(route==='settings')settings()}
  if(!sendToAgent&&response.headers.get('X-DashReview-Agent')==='mcp'){
    sendToAgent=connectAgent({story:data.id,threads,stamp:t=>when(t,voices,speaker),changed:deliveryChanged});
    if(branch&&!$('discussionBody').hidden)showDiscussion();
    drawActions();
  }
  const items=await response.json();
  library=items.filter(v=>typeof v.name==='string'&&v.name.endsWith('.html')&&!v.name.includes('/')&&
    encodeURIComponent(v.name)!==location.pathname.split('/').at(-1));
  if(historyOpen)historyItems();
 }catch{library=[]}
}
function toggleHistory(show){
 historyOpen=show;
 if(!show)mobileRail=false;syncRail();
 $('rail').classList.toggle('withHistory',show);
 $('historyList').hidden=!show;on($('history'),show);
 if(show){historyItems();refreshLibrary()}
}
function historyItems(){
 const items=available.map(k=>[k,t('phase.'+k),t('chapters.count',{count:data.steps[k].length})]);
 const part=items.map(([id,title,meta])=>'<button data-event="'+id+'" class="'+(phase===id?'on':'')+'">'+icon(id==='brief'?'checklist':'screen')+'<span>'+title+'<small>'+meta+'</small></span></button>').join('');
 $('historyList').innerHTML='<small>'+escape(data.project)+'</small><strong>'+escape(data.title)+'</strong>'+part+
   (catalogAvailable?'<a class="catalogLink" href="library">'+icon('history')+t('history.library')+'</a>':'')+
   (library.length?'<small>'+t('history.others')+'</small>'+library.map((item,i)=>{
     let storage;
     try{storage=sessionStorage}catch{}
     const {title,context,progress,date,outcome}=historyItem(item,storage,language());
     const hint=[title,context,progress,date].filter(Boolean).join(' · ');
     // The outcome of that walkthrough is a link to its Summary. Files built before the Summary have none.
     const signs={confirmed:'check',problems:'cross',unverified:'ask'};
     const sum=item.summary?.outcome?'<a class="storySum" href="'+encodeURIComponent(item.name)+'#summary" title="'+
       escape([t('summary.title'),...outcome.map(part=>part.label)].join(' · '))+'">'+icon('sum')+'<span>'+t('summary.title')+'</span>'+
       outcome.map(part=>'<b class="is-'+part.kind+'">'+icon(signs[part.kind])+escape(part.count)+'</b>').join('')+'</a>':'';
     return '<button data-story="'+i+'" title="'+escape(hint)+'">'+icon('screen')+
       '<span>'+escape(title)+'<small>'+escape(context)+'</small>'+(progress?'<small>'+escape(progress)+'</small>':'')+'</span></button>'+sum;
   }).join(''):catalogAvailable?'':'<p class="historyNote">'+t('history.local')+'</p>')+
   (threads.length?'<small>'+t('history.discussions')+'</small>'+threads.slice().reverse().map(item=>'<button data-thread="'+item.id+'">'+icon('chat')+'<span>'+escape(item.title)+'<small>'+(item.unread?t('thread.unread')+' · ':'')+phaseTitle(item)+' · '+stamp(item)+' · '+t(item.decision?'thread.decided':'thread.draft')+'</small></span></button>').join(''):'');
}
$('history').onclick=()=>toggleHistory(!historyOpen);
$('historyList').onclick=e=>{
 const b=e.target.closest('button');if(!b)return;
 toggleHistory(false);navigate('home');
 if(b.dataset.story!==undefined){location.assign(encodeURIComponent(library[Number(b.dataset.story)].name));return}
 if(b.dataset.event)load(b.dataset.event,speaker);
 else if(b.dataset.thread)jumpThread(threads.find(t=>t.id===b.dataset.thread));
};
function navigate(page){
 if(checkpoint)leaveDiscussion(false);
 if(page!=='home')pause();
 sample.pause();toggleHistory(false);route=page;
 $('pages').hidden=page==='home';$('workspace').hidden=page!=='home';
 for(const key of ['settings','stats','home'])on($(key),page===key);
 if(page==='settings')settings();
 if(page==='stats')statistics();
 if(page==='home')redraw();
 $('pages').scrollTop=0;
}
$('stats').onclick=()=>navigate('stats');
$('settings').onclick=$('speaker').onclick=()=>navigate('settings');
$('back').onclick=()=>navigate('home');
const themeNames=['workbench','focus','review'];
function theme(key){
 variant=key;
 document.body.className=key;document.title='Dash Review · '+data.title;light=key==='review';
 prefs.set('theme',key);
 treeOpen=key==='workbench'&&!narrow();criteria=key==='review'&&!narrow()&&entries.length>0;chapters=!narrow();
 preferred=key==='focus'?'page':'clip';prefs.set('scene',preferred);
 panels();content(byId(view)?view:preferred,version);nav();settings();
}
function settings(){
 const themes=themeNames.map(key=>
    '<button class="themeCard '+(variant===key?'selected':'')+'" aria-pressed="'+(variant===key)+'" data-theme="'+key+'"><span class="mini '+key+'"><i></i><i></i><i></i><i></i><i></i></span><b>'+t('theme.'+key)+(variant===key?icon('check'):'')+'</b><small>'+t('theme.'+key+'.hint')+'</small></button>').join('');
 const talkers=Object.entries(voices).map(([k,v])=>{
  const clip=v[phase];
  if(!clip.audio)return '<p>'+t('settings.noTrack')+'</p>';
  return '<div class="settingRow"><button data-use="'+k+'" class="'+(speaker===k?'on':'')+'">'+icon(speaker===k?'check':'mic')+
    '<b>'+escape(v.label)+'</b><small>'+time(clip.ends.at(-1))+'</small></button><button data-listen="'+k+'">'+icon('play')+t('settings.sample')+'</button></div>'+
    (v.credit?'<p>'+escape(v.credit)+'</p>':'');
 }).join('');
 $('pageBody').innerHTML='<p class="eyebrow">'+t('nav.settings')+'</p><h1>'+t('settings.heading')+'</h1>'+
  '<section><h2>'+t('settings.theme')+'</h2><div id="themes">'+themes+'</div></section>'+
  '<section class="settingsGrid"><div><h2>'+t('settings.voice')+'</h2>'+talkers+'</div>'+
  '<div><h2>'+t('settings.scene')+'</h2><div class="seg"><button data-scene="clip">'+t('scene.clip')+'</button><button data-scene="page">'+t('scene.page')+'</button></div><p>'+t('settings.scene.text')+'</p>'+
  '<label class="toggle"><input type="checkbox" id="showCC" '+($('caption').hidden?'':'checked')+'> '+t('settings.captions')+'</label>'+
  '<label class="toggle"><input type="checkbox" id="explain" '+($('meaning').hidden?'':'checked')+'> '+t('settings.explain')+'</label>'+
  '<h3>'+t('settings.dictation')+'</h3><p>'+t(localSpeech?'settings.dictation.server':'settings.dictation.browser')+'</p>'+
  '<p>'+t('settings.storage')+'</p></div></section>';
 $('themes').parentElement.insertAdjacentHTML('afterend','<section class="contextSetting"><div><h2>'+t('settings.code')+'</h2><p>'+t('settings.code.text')+'</p></div><select aria-label="'+t('settings.code.aria')+'" id="codeContext">'+choices()+'</select></section>'+
  '<section class="contextSetting"><div><h2>'+t('settings.language')+'</h2><p>'+t('settings.language.text')+'</p></div><select aria-label="'+t('settings.language')+'" id="language">'+
  languages.map(code=>'<option value="'+code+'" lang="'+code+'">'+languageNames[code]+'</option>').join('')+'</select></section>'+
  editorSettings());
 bindEditorSettings();
 $('codeContext').value=String(codeContext);
 $('codeContext').onchange=e=>changeContext(e.target.value);
 $('language').value=language();
 $('language').onchange=e=>changeLanguage(e.target.value);
 for(const b of all('[data-theme]'))b.onclick=()=>theme(b.dataset.theme);
 for(const b of all('[data-use]'))b.onclick=()=>{
   const p=progress(),id=view,which=version,inspecting=manual;
   const key=b.dataset.use;sample.pause();prefs.set('voice',voices[key].label);load(phase,key,index,p);
   if(inspecting&&byId(id)){manual=true;content(id,which)}
   settings();
 };
 for(const b of all('[data-scene]')){
   on(b,preferred===b.dataset.scene);
   b.onclick=()=>{
     preferred=b.dataset.scene;prefs.set('scene',preferred);
     if(!byId(view))content(preferred);
     for(const a of all('[data-scene]'))on(a,a.dataset.scene===preferred);
   };
 }
 $('showCC').onchange=()=>$('cc').click();
 $('explain').onchange=e=>{$('meaning').hidden=!e.target.checked;prefs.set('explain',e.target.checked)};
 for(const b of all('[data-listen]'))b.onclick=()=>{
   const key=b.dataset.listen,stop=!sample.paused&&sample.dataset.k===key;
   const reset=()=>all('[data-listen]').forEach(el=>el.innerHTML=icon('play')+t('settings.sample'));
   sample.pause();reset();if(stop)return;
   sample.dataset.k=key;const clip=voices[key]?.[phase];
   sample.src=clip.audio;sample.volume=audio.volume;
   sample.ontimeupdate=()=>{if(clip&&sample.currentTime>=clip.ends[0]-.25){sample.pause();reset()}};
   sample.onended=reset;b.innerHTML=icon('pause')+t('settings.stop');sample.play().catch(reset);
 };
}
// "Open files in": the editor, the folder of this project on this computer and, for an editor that is not listed,
// the viewer's own link template. A folder told by the agent session is shown and cannot be edited.
function editorSettings(){
 const option=([value,name])=>'<option value="'+value+'">'+name+'</option>';
 const listed=group=>editorChoices.filter(choice=>choice[2]===group).map(option).join('');
 return '<section class="contextSetting editorSetting"><div><h2>'+t('settings.editor')+'</h2><p>'+t('settings.editor.text')+'</p>'+
  '<label for="editorRoot">'+t('settings.editor.root')+'</label>'+
  '<input id="editorRoot" type="text" spellcheck="false" autocomplete="off" maxlength="1000" placeholder="'+escape(t('settings.editor.root.hint'))+'">'+
  '<div id="editorTemplateRow" hidden><label for="editorTemplate">'+t('settings.editor.template')+'</label>'+
  '<input id="editorTemplate" type="text" spellcheck="false" autocomplete="off" maxlength="300"><p>'+t('settings.editor.template.text')+'</p></div>'+
  '<p id="editorInfo" role="status"></p></div>'+
  '<select aria-label="'+t('settings.editor')+'" id="editorChoice"><option value="off">'+t('settings.editor.off')+'</option>'+listed(null)+
  '<optgroup label="JetBrains">'+listed('JetBrains')+'</optgroup><option value="custom">'+t('settings.editor.custom')+'</option></select></section>';
}
function bindEditorSettings(){
 const choice=$('editorChoice'),root=$('editorRoot'),template=$('editorTemplate');
 choice.value=editorChoice;if(choice.value!==editorChoice)choice.value=editorChoice='off';
 root.value=sessionRoot||savedRoot();root.readOnly=!!sessionRoot;
 template.value=editorTemplate;
 // What is missing for the links to work, or that they work and where the folder is kept.
 function info(){
  $('editorTemplateRow').hidden=editorChoice!=='custom';
  const typed=root.value.trim(),ready=!!projectRoot();
  const lines=editorChoice==='off'?[]:
   typed&&!ready?[t('settings.editor.root.wrong')]:!ready?[t('settings.editor.root.need')]:
   editorChoice==='custom'&&!cleanTemplate(editorTemplate)?[t('settings.editor.template.wrong')]:[t('settings.editor.ready')];
  if(sessionRoot)lines.push(t('settings.editor.root.session'));
  else if(ready)lines.push(t('settings.editor.root.text',{project:data.project}));
  if(editorChoice.startsWith('jetbrains-'))lines.push(t('settings.editor.jetbrains'));
  $('editorInfo').textContent=lines.join(' ');
 }
 choice.onchange=()=>{editorChoice=choice.value;prefs.set('editor',editorChoice);info();refreshEditorLinks()};
 root.oninput=()=>{
  if(sessionRoot)return;
  const all=savedRoots(),typed=root.value.trim();
  if(typed)all[data.project]=typed;else delete all[data.project];
  prefs.set('editorRoots',all);info();refreshEditorLinks();
 };
 template.oninput=()=>{editorTemplate=template.value.trim();prefs.set('editorTemplate',editorTemplate);info();refreshEditorLinks()};
 info();
}
// Every label is drawn again in place, so the playback position and the open view stay.
function changeLanguage(code){
 if(!languages.includes(code)||code===language())return;
 setLanguage(code);prefs.set('lang',code);
 sample.pause();
 headings();contextChoices();syncRail();drawNotice();
 tabline();showWindow();tree();nav();controls();
 // Closed panels keep their last text. They are drawn again or emptied until they are opened.
 historyItems();draft('question');
 if(summaryOpen)drawSummary();
 $('threadTitle').textContent=t('discussion.title');
 for(const id of ['anchor','messages','threadPicker','dtitle','content'])$(id).replaceChildren();
 if(route==='settings'){settings();$('language').focus()}
 if(route==='stats')statistics();
}
function statistics(){
 const {usage,summary,changes,checks}=data;
 const counts=[
  [briefSteps.length,t('stats.briefChapters',{count:briefSteps.length})],[sourceSteps.length,t('stats.resultChapters',{count:sourceSteps.length})],
  [time(ends.at(-1)),t('stats.phase')],[threads.length,t('stats.threads',{count:threads.length})]
 ];
 const scope=rows([[t('stats.indexed'),format(paths.length)],[t('stats.changed'),format(changes.length)],
   [t('stats.withCode'),Object.keys(data.sources).length],[t('stats.added'),'+'+format(summary.added)],
   [t('stats.deleted'),'−'+format(summary.deleted)]]);
 const tokens=usage?rows([...(usage.requests===undefined?[]:[[t('stats.requests'),format(usage.requests)]]),
   [t('stats.input'),format(usage.input)],[t('stats.output'),format(usage.output)],
   [t('stats.cacheRead'),usage.cacheRead==null?'—':format(usage.cacheRead)],[t('stats.cacheWrite'),usage.cacheWrite==null?'—':format(usage.cacheWrite)]])+
   '<p>'+escape(usage.source)+'</p>':'<p>'+t('stats.noUsage')+'</p>';
 $('pageBody').innerHTML='<p class="eyebrow">'+t('nav.stats')+' · '+escape(data.project)+'</p><h1>'+escape(data.title)+'</h1>'+
  '<section class="statsLine">'+counts.map(([n,title])=>'<div><strong>'+n+'</strong>'+title+'</div>').join('')+'</section>'+
  '<section class="settingsGrid"><div><h2>'+t(data.worktree?'worktree':'stats.revisions')+'</h2>'+scope+
  (data.worktree?'<p>'+t('stats.worktree')+'</p>':'')+
  '<p>'+t('version.before')+' · '+data.base+'<br>'+t('version.after')+' · '+data.head+'</p></div>'+
  '<div><h2>'+t('stats.tokens')+'</h2>'+rows([[t('stats.local'),'0']])+tokens+
  '<p>'+t('stats.questions')+'</p></div></section>'+
  '<h2>'+t('checks.title')+'</h2><p>'+t(checks.length?'checks.help':'stats.noChecks')+'</p>'+checksView(checks,escape);
}
$('sources').onclick=()=>popup(t('criteria.source'),'<p>'+escape(data.source)+'</p>');
const threadKey='dash-review.branches.'+data.id;
const threads=loadThreads(threadKey,{brief:briefSteps,result:sourceSteps},files);
let rememberThreads=true;
const stamp=thread=>time(when(thread,voices,speaker));
const phaseTitle=thread=>t('phase.'+thread.phase);
function entriesForPhase(){return threads.filter(thread=>thread.phase===phase)}
function jumpThread(thread){
 if(!thread)return;
 openDiscussion(thread);
 const previous=checkpoint;
 checkpoint=null;restorePoint(thread);checkpoint=previous;
 panels();controls();
}
function browseThreads(selected,title){
 if(selected.length===1){jumpThread(selected[0]);return}
 if(!checkpoint)openDiscussion();
 $('discussion').hidden=false;on($('ask'),true);
 showThreads(selected,title);
}
function threadBadge(list,extra){
 const b=document.createElement('button');
 b.className=extra;b.type='button';b.classList.toggle('unread',list.some(thread=>thread.unread));
 const title=list.length===1?stamp(list[0])+' · '+list[0].title:t('discussion.count',{count:list.length})+' · '+list.map(stamp).join(', ');
 b.title=title;b.setAttribute('aria-label',t('discussion.open',{title}));
 b.innerHTML=icon('chat')+'<strong>'+list.length+'</strong>';
 b.onclick=()=>browseThreads(list,list[0].label);
 return b;
}
function chapterMarkers(){
 const seen=entriesForPhase();
 for(const b of all('[data-chapter]')){
  const list=seen.filter(thread=>thread.index===Number(b.dataset.chapter));
  const row=b.parentElement;
  row.querySelector('.chapterBadge')?.remove();
  row.classList.toggle('marked',!!list.length);
  if(list.length)row.append(threadBadge(list,'chapterBadge'));
 }
 for(const k of ['brief','result']){
  const count=threads.filter(thread=>thread.phase===k).length;
  $(k).classList.toggle('hasThreads',count>0);
  $(k).title=count?t('discussion.threads',{count}):'';
 }
 $('ask').dataset.count=seen.length||'';
 $('ask').classList.toggle('unread',threads.some(thread=>thread.unread));
}
function timeMarkers(){
 if(!ends)return;
 const width=$('track').clientWidth;
 if(!width)return;
 const pts=entriesForPhase().map(thread=>({thread,ratio:when(thread,voices,speaker)/ends.at(-1)}));
 const pins=clusters(pts,width).map(group=>{
   const b=threadBadge(group.threads,'audioPin');
   b.dataset.fraction=group.ratio.toFixed(6);
   b.style.left=(group.ratio*100)+'%';
   if(group.threads.length===1)b.querySelector('strong').hidden=true;
   return b;
 });
 $('pins').replaceChildren(...pins);
}
new ResizeObserver(timeMarkers).observe($('track'));
function refreshMarkers(){
 chapterMarkers();timeMarkers();
 if(historyOpen)historyItems();
}
function persistThreads(){
 try{sessionStorage.setItem(threadKey,JSON.stringify(threads));rememberThreads=true}
 catch{rememberThreads=false}
 refreshMarkers();
}

let replyTo=-1;
let draftMode='question',stopMic=null,micGeneration=0;
function stopRecording(){
 micGeneration++;
 if(stopMic)stopMic();
 stopMic=null;
 $('dictate').disabled=false;
 $('micInfo').textContent='';
 on($('dictate'),false);
}
$('dictate').onclick=async()=>{
 if(stopMic){const stop=stopMic;stopMic=null;stop();return}
 const request=++micGeneration;
 $('dictate').disabled=true;
 const recognize=localSpeech?offlineDictate:dictate;
 const stop=await recognize(text=>{
   if(request!==micGeneration||!checkpoint)return;
   $('question').value=[$('question').value.trim(),text].filter(Boolean).join(' ').slice(0,6000);
   $('question').focus();
 },(status,active)=>{
   if(request!==micGeneration)return;
   $('micInfo').textContent=status;
   on($('dictate'),active);if(!active)stopMic=null;
 });
 if(request!==micGeneration){stop?.();return}
 if($('dictate').getAttribute('aria-pressed')==='true')stopMic=stop;
 $('dictate').disabled=false;
};
function point(){
 return {phase,index,view,version,p:progress(),at:time(audio.currentTime),label:steps[index].label,criterion:entries[steps[index].criterion]?.title??null,line:byId(view)?cursorLine():null,path:byId(view)?.path};
}
function createBranch(){
 return {...point(),id:Date.now().toString(36)+Math.random().toString(36).slice(2,6),title:t('discussion.newQuestion'),messages:[],decision:''};
}
function storeThread(){
 if(!threads.includes(branch))threads.push(branch);
 persistThreads();
}
function draft(kind,text=''){
 stopRecording();draftMode=kind;
 $('question').value=text;
 const settings=['title','send','hint'].map(part=>t('draft.'+kind+'.'+part));
 $('draftTitle').textContent=settings[0];$('send').textContent=settings[1];
 $('messages').classList.toggle('several',branch?.messages.filter(m=>m.by==='me').length>1);
 $('question').placeholder=settings[2];$('question').rows=kind==='export'?7:3;
 $('cancelDraft').hidden=kind==='question';$('dictate').hidden=kind==='export';
 updateSize();

}
function updateSize(){
 if(draftMode!=='export')return;
 const n=Array.from($('question').value).length;
 $('micInfo').textContent=t('draft.export.size',{size:t('draft.export.characters',{count:n})});
}
$('question').addEventListener('input',updateSize);
function showDiscussion(){
 $('threadPicker').hidden=true;$('discussionBody').hidden=false;
 $('threadTitle').textContent=t('discussion.title');
 const locationLabel=byId(branch.view)&&Number.isInteger(branch.line)?byId(branch.view).path.split('/').at(-1)+' · '+branch.line:label(branch.view)??t('scene.shot');
 $('anchor').innerHTML=icon('target')+'<span>'+stamp(branch)+' · '+escape(branch.label)+'<small>'+escape(phaseTitle(branch))+' · '+escape(locationLabel)+'</small></span>'+icon('return');
 const kind=sendToAgent?'agent':'manual';
 // The last idea opens a draft to finish. The other two are sent as they are.
 const empty='<div class="intro"><b>'+t('discussion.'+kind+'.title')+'</b><p>'+t('discussion.'+kind+'.text')+'</p></div>'+
  ['origin','verify','improve'].map(key=>'<button class="idea"'+(key==='improve'?' data-unfinished':'')+'>'+t('idea.'+key)+'</button>').join('');
 $('messages').innerHTML=branch.messages.length?renderMessagesAndDecision():empty;
 $('messages').scrollTop=$('messages').scrollHeight;
 $('branchTools').hidden=!branch.messages.length;
 $('branchTools').classList.toggle('multi',branch.messages.filter(m=>m.by==='me').length>1);
 attachDecision();
}
function renderMessagesAndDecision(){
 return renderMessages()+
  (branch.decision?'<div class="message decision"><b>'+t('outcome.saved')+'</b><p>'+escape(branch.decision)+'</p><button id="exportDecision">'+icon('copy')+t('outcome.export')+'</button></div>':'');
}
function attachDecision(){
 if($('exportDecision'))$('exportDecision').onclick=()=>{draft('export',contextText(true));$('question').focus()};
}
function deliveryChanged(thread,answered=false){
 const open=branch===thread&&!$('discussion').hidden&&!$('discussionBody').hidden;
 if(answered&&!open)thread.unread=true;
 persistThreads();
 if(thread.review)drawActions();
 if(open){
   const node=$('messages');
   const nearEnd=node.scrollHeight-node.scrollTop<node.clientHeight+60;
   node.innerHTML=renderMessagesAndDecision();
   attachDecision();
   if(nearEnd)node.scrollTop=node.scrollHeight;
 }
}
function renderMessages(){
 const html=[];
 for(const [i,m] of branch.messages.entries()){
   if(m.by!=='me')continue;
   const item=(by,text,agent=false)=>'<div class="message '+by+'"><b>'+t(by==='me'?'message.me':agent?'message.agent':'message.pasted')+'</b><p>'+escape(text)+'</p></div>';
   const answers=branch.messages.filter(a=>a.parent===i&&a.by==='reply');
   html.push('<section class="exchange" data-question="'+i+'">'+item(m.by,m.text)+
     answers.map(a=>item(a.by,a.text,a.agent)).join('')+(sendToAgent?agentActions(m,i):'')+

     '<div class="messageLinks"><button data-export="'+i+'">'+t('discussion.export')+'</button><button data-answer="'+i+'">'+t(answers.length?'discussion.another':'discussion.paste')+'</button></div></section>');
 }
 return html.join('');
}
function showThreads(items=threads,name=t('discussion.all')){
 $('threadTitle').textContent=name;
 $('threadPicker').hidden=false;$('discussionBody').hidden=true;stopRecording();
 const heading=t(rememberThreads?'threads.kept':'threads.volatile');
 $('threadPicker').innerHTML='<p>'+heading+'</p>'+items.slice().reverse().map(item=>'<button data-thread="'+item.id+'"><b>'+escape(item.title)+'</b><small>'+phaseTitle(item)+' · '+stamp(item)+' · '+escape(item.label)+(item.decision?' · '+t('threads.outcome'):'')+'</small></button>').join('')+(items.length?'':'<p>'+t('threads.empty')+'</p>');
}
function openDiscussion(t){
 showSummary(false);
 if(checkpoint&&!t){if($('discussion').hidden){$('discussion').hidden=false;on($('ask'),true);showDiscussion()}else leaveDiscussion(false);return}
 pause();toggleHistory(false);
 if(!checkpoint){
   checkpoint={...point(),manual,follow,scale,x,y,extraAbove,extraBelow,center:currentWindow?.center,scroll:editor.scrollDOM.scrollTop,preferred,treeOpen,criteria,chapters};
   if(narrow())treeOpen=criteria=chapters=false;
 }
 branch=t??createBranch();
 if(branch.unread){branch.unread=false;persistThreads()}
 $('discussion').hidden=false;on($('ask'),true);
 panels();draft('question');showDiscussion();controls();
 $('question').focus();
}
function restorePoint(t){
 if(t.phase!==phase)load(t.phase,speaker,t.index,t.p);else go(t.index,false,t.p);
 if(t.view!==view||t.version!==version)content(t.view,t.version);
 if(byId(view)&&Number.isInteger(t.line)&&t.line!==cursorLine())code(byId(view),false,t.line);
}
function leaveDiscussion(play,restore=true){
 if(!checkpoint)return;
 const old=checkpoint;checkpoint=branch=null;
 stopRecording();$('discussion').hidden=true;on($('ask'),false);
 treeOpen=old.treeOpen;criteria=old.criteria;chapters=old.chapters;preferred=old.preferred;
 panels();
 if(restore){
   if(play){if(phase!==old.phase)load(old.phase,speaker,old.index,old.p);go(old.index,true,old.p)}
   else{
     restorePoint(old);manual=old.manual;
     if(!old.follow&&!stage.hidden){follow=false;scale=old.scale;x=old.x;y=old.y;place()}
     if(!stage.hidden)renderFrame();
     else {
       if(old.extraAbove||old.extraBelow||old.center!==currentWindow.center){
         extraAbove=old.extraAbove;extraBelow=old.extraBelow;code(byId(old.view),false,old.center+1,old.line);
       }
       const current=++renderSerial;
       requestAnimationFrame(()=>{if(current===renderSerial)editor.scrollDOM.scrollTop=old.scroll});
     }
   }
 }
 controls();
}
$('ask').onclick=()=>openDiscussion();
$('quit').onclick=()=>leaveDiscussion(false);
$('continue').onclick=()=>leaveDiscussion(true);
$('threads').onclick=()=>{if($('threadPicker').hidden)showThreads();else showDiscussion()};
$('newThread').onclick=()=>openDiscussion(createBranch());
$('threadPicker').onclick=e=>{const b=e.target.closest('[data-thread]');if(b)jumpThread(threads.find(t=>t.id===b.dataset.thread))};
$('anchor').onclick=()=>{
 const old=checkpoint,thread=branch;
 checkpoint=null;restorePoint(thread);checkpoint=old;branch=thread;panels();controls();
};

function contextText(onlyDecision=false,i=branch.messages.findLastIndex(m=>m.by==='me')){
 const revision=branch.version==='before'?data.base:branch.version==='diff'?data.base+' → '+data.head:data.head;
 // A walkthrough without a task has no criteria to name.
 const lead=[t('context.lead',{project:data.project,task:data.task,phase:phaseTitle(branch)}),stamp(branch)+' · '+branch.label,
  ...(entries.length?[t('context.criterion',{value:branch.criterion??t('criteria.unlinked')})]:[]),t('context.revision',{value:revision})];
 if(branch.path)lead.push(t('context.fragment',{value:branch.path+'#L'+branch.line}));
 if(onlyDecision)lead.push(t('context.outcome',{value:branch.decision}),t('context.outcome.ask'));
 else lead.push(t('context.question',{value:branch.messages[i].text}),t('context.question.ask'));
 return lead.join('\n');
}
$('messages').addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return;
 if(b.dataset.dispatch!==undefined&&sendToAgent){sendToAgent(branch,Number(b.dataset.dispatch));return}
 if(b.dataset.answer!==undefined){startReply(+b.dataset.answer);return}
 if(b.dataset.export!==undefined){draft('export',contextText(false,+b.dataset.export));$('question').focus();return}
 if(b.classList.contains('idea')){
   $('question').value=b.textContent;
   if(b.dataset.unfinished!==undefined){$('question').value+=' — ';$('question').focus()}
   else $('compose').requestSubmit();
 }
});
$('decide').onclick=()=>{draft('decision',branch.decision);$('question').focus()};
function startReply(i){
 replyTo=i;draft('reply');$('draftTitle').textContent=t('draft.reply.to',{text:branch.messages[i].text.slice(0,65)});$('question').focus();
}
$('addReply').onclick=()=>startReply(branch.messages.findLastIndex(m=>m.by==='me'));
$('toAgent').onclick=()=>{draft('export',contextText());$('question').focus()};
$('cancelDraft').onclick=()=>draft('question');
$('question').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('compose').requestSubmit()}};
$('compose').onsubmit=async e=>{
 e.preventDefault();const value=$('question').value.trim();if(!value)return;
 if(draftMode==='export'){
   try{await navigator.clipboard.writeText(value);draft('question');$('micInfo').textContent=t('status.copied')}
   catch{$('question').select();$('micInfo').textContent=t('status.copyManually')}
   return;
 }
 if(draftMode==='decision')branch.decision=value;
 else if(draftMode==='reply')branch.messages.push({by:'reply',text:value,parent:replyTo});
 else{
   if(!branch.messages.length)branch.title=value.slice(0,64);
   branch.messages.push({by:'me',text:value});
   
 }
 const original=draftMode==='reply'?replyTo:-1;
 storeThread();draft('question');showDiscussion();
 if(original>=0)all('#messages [data-question="'+original+'"] .reply').at(-1)?.scrollIntoView({block:'nearest'});
 if(!rememberThreads)$('micInfo').textContent=t('status.noStorage');else if(branch.decision)$('micInfo').textContent=t('status.outcomeSaved');else if(sendToAgent)$('micInfo').textContent=t('status.questionSaved');else if(branch.messages.at(-1)?.by==='me')$('micInfo').textContent=t('status.takeQuestion');
 $('question').focus();
};
$('cc').addEventListener('click',()=>prefs.set('cc',!$('caption').hidden));
$('meaning').hidden=!prefs.get('explain',true);
if(!prefs.get('cc',true))$('cc').click();
preferred=prefs.get('scene',preferred)==='page'?'page':'clip';
const playheadKey='dash-review.position.'+data.id;
function rememberPlayhead(){
 try{
  const {phase,index,p}=checkpoint||point();
  sessionStorage.setItem(playheadKey,JSON.stringify({phase,index,p}));
 }catch{}
}
function previousPlayhead(){
 try{
  const t=JSON.parse(sessionStorage.getItem(playheadKey));
  if(t&&available.includes(t.phase)&&Number.isInteger(t.index)&&data.steps[t.phase][t.index]&&
     Number.isFinite(t.p)&&t.p>=0&&t.p<=1)return t;
 }catch{}
 return null;
}
const requested=location.hash.slice(1);
const saved=previousPlayhead();
refreshLibrary();
panels();
const resumed=saved&&!available.includes(requested);
if(resumed)load(saved.phase,savedVoice,saved.index,saved.p);
else load(available.includes(requested)?requested:available.at(-1),savedVoice);
// A first visit gets the hint. A return to a place further in gets a line that says so and a way to the start.
if(!prefs.get('hint',0))notice('first',()=>strip(icon,t('hint.first'),[['help',t('hint.more')],['seen',t('hint.close')]]));
else if(resumed&&(saved.index>0||saved.p>.02))notice('resumed',()=>strip(icon,t('hint.resumed',
 {phase:t('phase.'+saved.phase),n:saved.index+1,count:data.steps[saved.phase].length}),[['restart',t('hint.restart')]],t('close')));
// An address ending in #brief, #result or #summary makes the browser focus the switch of that name. Nobody has
// pressed a key yet, so its focus ring waits for the first key: Tab then goes on from that switch as usual.
if(['brief','result','summary'].includes(requested)){
 document.documentElement.dataset.quiet='';
 for(const kind of ['keydown','pointerdown'])window.addEventListener(kind,()=>delete document.documentElement.dataset.quiet,{once:true,capture:true});
}
window.addEventListener('pagehide',rememberPlayhead);
if(location.hash==='#settings')navigate('settings');
if(location.hash==='#summary')showSummary(true);
window.addEventListener('hashchange',()=>{
 if(location.hash==='#settings'){navigate('settings');return}
 if(location.hash==='#summary'){navigate('home');showSummary(true);return}
 if(['#brief','#result'].includes(location.hash)){navigate('home');load(location.hash.slice(1),speaker)}
});
