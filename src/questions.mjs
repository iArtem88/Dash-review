import {checkSecrets} from './git.mjs';
import {t} from './messages.mjs';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const ensure = condition => { if(!condition) throw Error(t('questions.binding')); };
function message(text,limit) {
    ensure(typeof text==='string' && text.trim() && text.length<=limit &&
        !/[\x00-\x08\x0b-\x1f\x7f]/u.test(text));
    checkSecrets(text);
    return text.trim();
}

// Only keep references and questions. Full files and recorded media stay in the HTML.
export class Questions {
    #stories = new Map();
    #requests = new Map();
    #notify;
    register(data) {
        const {id,steps,head,base,task,project}=data;
        const sizes = Object.fromEntries(Object.entries(data.sources).map(([path,s])=>[
            path, [s.previous,s.current].map(v=>v===null ? 0 : v.replace(/\n$/,'').split('\n').length)
        ]));
        this.#stories.set(id,{steps,head,base,task,project,sizes,files:data.files});
    }
    submit(input) {
        const {story,request,question,phase,chapter,version,view,line,thread,second}=input;
        const storyData=this.#stories.get(story);
        ensure(storyData && typeof request==='string' && uuid.test(request) &&
            typeof thread==='string' && /^[a-z0-9]{1,42}$/.test(thread));
        ensure(['brief','result'].includes(phase) && Number.isInteger(chapter) &&
            Number.isFinite(second) && second>=0 && second<=901);
        const step=storyData.steps[phase][chapter];
        ensure(step && ['before','after','diff'].includes(version) && (phase!=='brief'||version==='before'));
        const file=storyData.files.find(f=>f.id===view);
        if(file){
            const counts=storyData.sizes[file.path];
            ensure(Number.isInteger(line) && line>0 && line<=counts[version==='before'?0:1]);
            if(version==='diff')ensure(counts[0] && counts[1]);
        }else ensure(step.target.screen && ['clip','page'].includes(view) && line==null);
        const body={request,story,thread,project:storyData.project,task:storyData.task,
            phase,chapter:chapter+1,title:step.label,second,version,
            revision:version==='before'?storyData.base:storyData.head,
            base:version==='diff'?storyData.base:undefined,path:file?.path,line:line??undefined,
            question:message(question,6000)};
        const previous=this.#requests.get(request);
        if(previous){
            ensure(JSON.stringify(previous.body)===JSON.stringify(body));
            return this.status(request);
        }
        if(this.#requests.size>=256)throw Error(t('questions.limit'));
        this.#requests.set(request,{body,state:'queued'});
        this.#notify?.();
        return this.status(request);
    }
    status(request) {
        const item=this.#requests.get(request);
        if(item)return {state:item.state,answer:item.answer};
    }
    answer(request,text) {
        const item=this.#requests.get(request);
        ensure(item && item.state==='received');
        item.answer=message(text,16000);
        item.state='answered';
        return {state:item.state};
    }
    async next(seconds=0,signal) {
        ensure(Number.isInteger(seconds) && seconds>=0 && seconds<=45);
        if(this.#notify)throw Error(t('questions.waiting'));
        const pending=()=>[...this.#requests.values()].find(v=>v.state==='queued');
        if(!pending() && seconds && !signal?.aborted){
            await new Promise(resolve=>{
                const done=()=>{
                    clearTimeout(timer);
                    signal?.removeEventListener('abort',done);
                    this.#notify=undefined;
                    resolve();
                };
                const timer=setTimeout(done,seconds*1000);
                this.#notify=done;
                signal?.addEventListener('abort',done,{once:true});
            });
        }
        if(signal?.aborted)return {state:'cancelled'};
        const item=pending();
        if(!item)return {state:'empty'};
        item.state='received';
        return {state:item.state,...item.body};
    }
    outstanding(){
        return [...this.#requests.values()].filter(v=>v.state==='received').map(v=>v.body);
    }
}
