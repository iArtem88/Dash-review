import {historyItem} from './history.js';

const $=id=>document.getElementById(id);
const pageSize=40;
const date=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',year:'numeric'});
const input=$('search'),project=$('project'),filter=$('filter');
let items=[], storage, shown=pageSize, busy=false, timer, ready=false;
try {
    storage=sessionStorage;
    if(JSON.parse(localStorage.getItem('dash-review2.theme'))==='review')
        document.documentElement.classList.add('review');
} catch {}

function node(tag,text,style) {
    const element=document.createElement(tag);
    if(style)element.className=style;
    if(text)element.textContent=text;
    return element;
}
function card({item,info}) {
    const row=node('li'),link=node('a',null,'open'),name=encodeURIComponent(item.name);
    const summary=item.summary;
    link.href=name;
    link.title=item.name;
    if(summary)link.append(node('span',info.context,'context'));
    link.append(node('strong',info.title),node('small',info.progress||'Открыть HTML'));
    row.append(link);
    if(summary){
        const phases=node('div',null,'phases');
        for(const [key,label] of [['brief','Задача'],['result','Результат']]){
            if(!summary[key])continue;
            const phase=node('a',label+' · '+summary[key]);
            phase.href=name+'#'+key;
            phase.setAttribute('aria-label',label+' · '+info.title);
            phases.append(phase);
        }
        row.append(phases);
    }
    const timestamp=node('time',date.format(new Date(item.updatedAt)));
    timestamp.dateTime=item.updatedAt;
    row.append(timestamp);
    return row;
}
function render(){
    const tokens=input.value.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    const matches=items.filter(({item,info,search})=>{
        const s=item.summary;
        if(project.value && s?.project!==project.value)return false;
        if(filter.value==='started' && !info.started)return false;
        if(filter.value==='threads' && !info.threads)return false;
        if(['brief','result','worktree'].includes(filter.value)&&!s?.[filter.value])return false;
        return tokens.every(value=>search.includes(value));
    });
    $('count').textContent=matches.length===items.length?String(items.length):matches.length+' / '+items.length;
    $('controls').hidden=items.length===0;
    $('empty').hidden=items.length!==0;
    $('none').hidden=items.length===0||matches.length!==0;
    $('entries').replaceChildren(...matches.slice(0,shown).map(card));
    $('more').hidden=matches.length<=shown;
}

async function refresh(){
    if(busy)return;
    clearTimeout(timer);
    busy=$('refresh').disabled=true;
    try {
        const response=await fetch('index.json',{cache:'no-store',mode:'same-origin',credentials:'omit',
            redirect:'error',signal:AbortSignal.timeout(10000)});
        if(!response.ok)throw Error();
        const list=await response.json();
        const names=new Set();
        items=list.map(item=>{
            const info=historyItem(item,storage);
            if(item.summary)names.add(item.summary.project);
            const search=[item.name,info.title,info.context].join(' ').toLocaleLowerCase();
            return {item,info,search};
        });
        const prior=project.value;
        project.replaceChildren(new Option('Все проекты',''),
            ...[...names].sort((a,b)=>a.localeCompare(b,'ru')).map(s=>new Option(s,s)));
        if(names.has(prior))project.value=prior;
        $('origin').textContent=response.headers.get('X-DashReview-Agent')==='mcp'?'Сессия агента':'Локальная библиотека';
        $('origin').classList.remove('offline');
        $('notice').hidden=true;
        render();
        ready=true;
    } catch {
        $('origin').textContent='Нет связи';
        $('origin').classList.add('offline');
        $('empty').hidden=true;
        $('notice').textContent=ready?'Не удалось обновить список. Показаны последние доступные данные.':
            'Каталог недоступен. Проверьте, запущен ли локальный сервер.';
        $('notice').hidden=false;
    } finally {
        busy=$('refresh').disabled=false;
        if(!items.length&&!document.hidden)timer=setTimeout(refresh,5000);
    }
}
for(const element of [input,project,filter])element.oninput=()=>{shown=pageSize;render()};
$('refresh').onclick=refresh;
$('more').onclick=()=>{shown+=pageSize;render()};
$('reset').onclick=()=>{input.value=project.value='';filter.value='all';shown=pageSize;render();input.focus()};
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(timer);else refresh()});
window.addEventListener('pageshow',event=>{if(event.persisted)refresh()});
refresh();
