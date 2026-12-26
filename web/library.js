import {historyItem,historyWords} from './history.js';

export const languages=['en','ru','uk'];
// The page is served without the player's catalogue, so its words live here.
// English is the fallback for a missing key.
export const words={
    en:{...historyWords.en,
        'title':'Library · Dash Review','heading':'Library','language':'Interface language',
        'origin.local':'Local library','origin.agent':'Agent session','origin.offline':'No connection',
        'refresh':'Refresh','loading':'Reading the library…',
        'search':'Search the library','search.hint':'Title, task or file',
        'project':'Project','project.all':'All projects',
        'filter':'Filter','filter.all':'All walkthroughs','filter.brief':'With a task','filter.result':'With a result',
        'filter.started':'Started','filter.threads':'With discussions',
        'empty.title':'The library has no walkthroughs yet',
        'empty.text':'Finished Dash Review HTML files appear here once you add them to the library folder.',
        'empty.auto':'The list refreshes by itself while this tab is open.',
        'none.title':'No matches','none.reset':'Reset search and filters',
        'entries':'Walkthroughs','more':'Show more','open':'Open HTML',
        'error.stale':'The list could not be refreshed. Showing the last available data.',
        'error.down':'The library is unavailable. Check that the local server is running.'},
    ru:{...historyWords.ru,
        'title':'Библиотека · Dash Review','heading':'Библиотека','language':'Язык интерфейса',
        'origin.local':'Локальная библиотека','origin.agent':'Сессия агента','origin.offline':'Нет связи',
        'refresh':'Обновить','loading':'Читаем каталог…',
        'search':'Поиск в библиотеке','search.hint':'Название, задача или файл',
        'project':'Проект','project.all':'Все проекты',
        'filter':'Фильтр','filter.all':'Все разборы','filter.brief':'С задачей','filter.result':'С результатом',
        'filter.started':'Начатые','filter.threads':'С обсуждениями',
        'empty.title':'В библиотеке пока нет разборов',
        'empty.text':'Готовые HTML-файлы Dash Review появятся здесь, когда вы добавите их в каталог библиотеки.',
        'empty.auto':'Пока вкладка открыта, список обновляется автоматически.',
        'none.title':'Совпадений нет','none.reset':'Сбросить поиск и фильтры',
        'entries':'Разборы','more':'Показать ещё','open':'Открыть HTML',
        'error.stale':'Не удалось обновить список. Показаны последние доступные данные.',
        'error.down':'Каталог недоступен. Проверьте, запущен ли локальный сервер.'},
    uk:{...historyWords.uk,
        'title':'Бібліотека · Dash Review','heading':'Бібліотека','language':'Мова інтерфейсу',
        'origin.local':'Локальна бібліотека','origin.agent':'Сесія агента','origin.offline':'Немає зв’язку',
        'refresh':'Оновити','loading':'Читаємо каталог…',
        'search':'Пошук у бібліотеці','search.hint':'Назва, завдання або файл',
        'project':'Проєкт','project.all':'Усі проєкти',
        'filter':'Фільтр','filter.all':'Усі розбори','filter.brief':'Із завданням','filter.result':'З результатом',
        'filter.started':'Розпочаті','filter.threads':'З обговореннями',
        'empty.title':'У бібліотеці поки немає розборів',
        'empty.text':'Готові HTML-файли Dash Review з’являться тут, коли ви додасте їх до каталогу бібліотеки.',
        'empty.auto':'Поки вкладка відкрита, список оновлюється автоматично.',
        'none.title':'Збігів немає','none.reset':'Скинути пошук і фільтри',
        'entries':'Розбори','more':'Показати ще','open':'Відкрити HTML',
        'error.stale':'Не вдалося оновити список. Показано останні доступні дані.',
        'error.down':'Каталог недоступний. Перевірте, чи запущено локальний сервер.'}
};

// The saved choice is shared with the player, which stores it under the same key.
const languageKey='dash-review2.lang';
function initialLanguage(){
    try {
        const saved=JSON.parse(localStorage.getItem(languageKey));
        if(languages.includes(saved))return saved;
    } catch {}
    for(const tag of navigator.languages??[]){
        const code=String(tag).toLowerCase().split('-')[0];
        if(languages.includes(code))return code;
    }
    return 'en';
}

function start(){
    const $=id=>document.getElementById(id);
    const pageSize=40;
    const input=$('search'),project=$('project'),filter=$('filter');
    let items=[], storage, shown=pageSize, busy=false, timer, ready=false;
    let lang=initialLanguage(), date, origin='origin.local', notice='loading';
    try {
        storage=sessionStorage;
        if(JSON.parse(localStorage.getItem('dash-review2.theme'))==='review')
            document.documentElement.classList.add('review');
    } catch {}

    const t=key=>words[lang][key]??words.en[key]??key;
    // One sign per counter of the outcome, so that it is never told by colour alone.
    const marks={confirmed:'✓',problems:'!',unverified:'?'};
    // Replaces only the element's own text, so the icon or counter inside it stays.
    function setText(element,text){
        const own=[...element.childNodes].find(child=>child.nodeType===3&&child.data.trim());
        if(own)own.data=own.data.replace(/^(\s*)[^]*?(\s*)$/,(all,before,after)=>before+text+after);
        else element.append(text);
    }
    function describe(item){
        const info=historyItem(item,storage,lang);
        return {item,info,search:[item.name,info.title,info.context].join(' ').toLocaleLowerCase()};
    }
    function projects(names){
        const prior=project.value;
        project.replaceChildren(new Option(t('project.all'),''),
            ...[...names].sort((a,b)=>a.localeCompare(b,lang)).map(s=>new Option(s,s)));
        if(names.has(prior))project.value=prior;
    }
    // Static text of the page and everything already drawn. Runs again when the language changes.
    function labels(){
        document.documentElement.lang=lang;
        document.title=t('title');
        date=new Intl.DateTimeFormat(lang,{day:'numeric',month:'short',year:'numeric'});
        for(const element of document.querySelectorAll('[data-t]'))setText(element,t(element.dataset.t));
        for(const element of document.querySelectorAll('[data-t-aria]'))element.setAttribute('aria-label',t(element.dataset.tAria));
        for(const element of document.querySelectorAll('[data-t-placeholder]'))element.placeholder=t(element.dataset.tPlaceholder);
        $('language').value=lang;
        $('origin').textContent=t(origin);
        $('notice').textContent=t(notice);
        items=items.map(({item})=>describe(item));
        projects(new Set(items.map(({item})=>item.summary?.project).filter(Boolean)));
    }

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
        link.append(node('strong',info.title),node('small',info.progress||t('open')));
        row.append(link);
        if(summary){
            const phases=node('div',null,'phases');
            for(const key of ['brief','result']){
                if(!summary[key])continue;
                const label=t('phase.'+key);
                const phase=node('a',label+' · '+summary[key]);
                phase.href=name+'#'+key;
                phase.setAttribute('aria-label',label+' · '+info.title);
                phases.append(phase);
            }
            // The Summary of the walkthrough with its outcome: files built before the Summary have none.
            if(summary.outcome){
                const link=node('a',t('summary.title'),'outcome');
                link.href=name+'#summary';
                for(const {kind,count,label} of info.outcome){
                    const mark=node('span',marks[kind]+' '+count,'is-'+kind);
                    mark.title=label;
                    link.append(mark);
                }
                link.setAttribute('aria-label',[t('summary.title')+' · '+info.title,...info.outcome.map(part=>part.label)].join(', '));
                phases.append(link);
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
            items=list.map(describe);
            projects(new Set(list.map(item=>item.summary?.project).filter(Boolean)));
            origin=response.headers.get('X-DashReview-Agent')==='mcp'?'origin.agent':'origin.local';
            $('origin').textContent=t(origin);
            $('origin').classList.remove('offline');
            $('notice').hidden=true;
            render();
            ready=true;
        } catch {
            origin='origin.offline';
            $('origin').textContent=t(origin);
            $('origin').classList.add('offline');
            $('empty').hidden=true;
            notice=ready?'error.stale':'error.down';
            $('notice').textContent=t(notice);
            $('notice').hidden=false;
        } finally {
            busy=$('refresh').disabled=false;
            if(!items.length&&!document.hidden)timer=setTimeout(refresh,5000);
        }
    }
    for(const element of [input,project,filter])element.oninput=()=>{shown=pageSize;render()};
    $('language').onchange=event=>{
        if(!languages.includes(event.target.value))return;
        lang=event.target.value;
        try {localStorage.setItem(languageKey,JSON.stringify(lang))} catch {}
        labels();
        if(ready)render();
    };
    $('refresh').onclick=refresh;
    $('more').onclick=()=>{shown+=pageSize;render()};
    $('reset').onclick=()=>{input.value=project.value='';filter.value='all';shown=pageSize;render();input.focus()};
    document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(timer);else refresh()});
    window.addEventListener('pageshow',event=>{if(event.persisted)refresh()});
    labels();
    refresh();
}
// The dictionary is also checked by the unit tests, where there is no page.
if(typeof document!=='undefined')start();
