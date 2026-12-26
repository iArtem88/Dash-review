// A user gesture is required to submit. Reloading only reads existing receipts.
const options={mode:'same-origin',credentials:'omit',redirect:'error',cache:'no-store'};
const states={
    sending:'Отправляем вопрос…',
    queued:'В очереди. Попросите агента забрать вопросы, если он сейчас не ждёт их.',
    received:'Агент получил вопрос',
    offline:'Связь прервалась. Можно проверить доставку ещё раз.',
    rejected:'Вопрос отклонён. Проверьте текст и привязку к строке.'
};
const isTicket=id=>typeof id==='string' && /^[a-f0-9-]{36}$/.test(id);
export function agentActions(question,i){
    const state=question.delivery;
    if(state==='answered')return '';
    const status=Object.hasOwn(states,state)?'<small role="status">'+states[state]+'</small>':'';
    const button=(!state||state==='offline')?'<button type="button" data-dispatch="'+i+'">'+
        (state?'Повторить доставку':'Отправить агенту')+'</button>':'';
    return '<div class="agentActions">'+status+button+'</div>';
}

export function connectAgent({story,threads,stamp,changed}){
    const active=new Set();
    async function exchange(thread,index,send){
        const question=thread.messages[index];
        if(!question||question.by!=='me'||active.has(question)||question.delivery==='answered')return;
        if(!isTicket(question.ticket)){
            if(!send)return;
            question.ticket=crypto.randomUUID();
            question.second=Number(stamp(thread).toFixed(3));
        }
        active.add(question);
        if(send){question.delivery='sending';changed(thread)}
        let again=false;
        try{
            const request=question.ticket;
            const response=send?await fetch('questions',{
                ...options,method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(10000),
                body:JSON.stringify({request,story,thread:thread.id,question:question.text,
                    phase:thread.phase,chapter:thread.index,version:thread.version,
                    view:thread.view,line:thread.line,second:question.second})
            }):await fetch('questions/'+request,{...options,signal:AbortSignal.timeout(10000)});
            if(response.status===400){question.delivery='rejected';changed(thread);return}
            if(!response.ok)throw Error();
            const {state,answer}=await response.json();
            if(state==='answered'&&typeof answer==='string'){
                question.delivery=state;
                thread.messages.push({by:'reply',agent:true,parent:index,text:answer});
                changed(thread,true);
            }else if(['queued','received'].includes(state)){
                if(question.delivery!==state){question.delivery=state;changed(thread)}
                again=true;
            }else throw Error();
        }catch{
            question.delivery='offline';changed(thread);
        }finally{active.delete(question)}
        if(again)setTimeout(()=>exchange(thread,index,false),document.hidden?8000:1600);
    }
    for(const t of threads)t.messages.forEach((m,i)=>{
        if(['sending','queued','received','offline'].includes(m.delivery))exchange(t,i,false);
    });
    return (thread,index)=>exchange(thread,index,true);
}
