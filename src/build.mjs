import {lstatSync, mkdirSync, openSync, closeSync, writeFileSync, renameSync, unlinkSync, linkSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {resolve,join} from 'node:path';
import {snapshot} from './git.mjs';
import {parseStory,compileStory} from './story.mjs';
import {render} from './render.mjs';
import {allowedName} from './server.mjs';
import {readInput} from './input.mjs';
import {readEvidence} from './evidence.mjs';
import {language,t} from './messages.mjs';

// `allowSecretLike` is the operator's list of paths. It is never read from the story.
export function buildStory(story,{repo,media,worktree=false,narration,evidence,allowSecretLike}) {
    const {base,head,files:paths} = story;
    const pinned = /^worktree-[a-f0-9]{64}$/.test(head);
    if (worktree && !pinned && head!=='WORKTREE')
        throw Error(t('build.worktreeHead'));
    if (!worktree && (pinned || head==='WORKTREE'))
        throw Error(t('build.worktreeOff'));
    const git = snapshot({repo,base,head,paths,worktree,allowSecretLike});
    if (pinned && head!==git.head)
        throw Error(t('build.stale'));
    // The report binds the checks the story names. Without any it is still read, only to count the failing tests
    // that the walkthrough does not show; then a report that cannot be read is no reason to stop.
    let report;
    if (story.checks?.some(c=>c.ref)) report=readEvidence(evidence);
    else try { report=readEvidence(evidence); } catch { report=undefined; }
    return compileStory(story,git,media,narration,report);
}

// The story as its author wrote it, with the measured usage of the operator when there is one.
export function readStory({input,usage}) {
    let story = parseStory(readInput(input,512*1024,t('label.story')));
    if (usage!==undefined) {
        if(story.usage)throw Error(t('build.usageTwice'));
        story=parseStory(Buffer.from(JSON.stringify({...story,usage})));
    }
    return story;
}

export function loadStory({input,repo,media,worktree,evidence,usage,allowSecretLike}) {
    return buildStory(readStory({input,usage}),{repo,media,worktree,evidence,allowSecretLike});
}

export async function publish(data, {dir,name,replace=false}) {
    const fileName = (name || data.id.slice(0,16)) + '.html';
    if (!allowedName.test(fileName) || Buffer.byteLength(fileName)>240) throw Error(t('build.name'));
    const path = resolve(dir,fileName);
    const output = await render(data);
    if (Buffer.byteLength(output)>192*1024*1024) throw Error(t('build.tooLarge'));
    mkdirSync(dir,{recursive:true,mode:0o700});
    if (!lstatSync(dir).isDirectory()) throw Error(t('build.directory'));
    const tmp = join(dir,'.'+randomUUID()+'.tmp');
    const fd=openSync(tmp,'wx',0o600);
    try {
        try { writeFileSync(fd,output); }
        finally { closeSync(fd); }
        if (replace) renameSync(tmp,path);
        else linkSync(tmp,path);
    } catch (error) {
        if (error.code==='EEXIST') throw Error(t('build.exists'));
        throw error;
    } finally {
        try { unlinkSync(tmp); } catch (e) { if(e.code!=='ENOENT')throw e; }
    }
    return path;
}

// The draft is written in the engine language and says so in `lang`: its author keeps or changes both.
export function draft({repo,base,head,paths,title,project,worktree,allowSecretLike}) {
    const lang = language();
    const git = snapshot({repo,base,head,paths,worktree,allowSecretLike});
    const result = paths.map(path=>{
        const f=git.sources[path];
        const status=git.changes.find(c=>c.path===path)?.status;
        const label=t('status.'+(({A:'added',M:'modified',D:'deleted'})[status] || 'unchanged'));
        const count=(f.current??f.previous).replace(/\n$/,'').split('\n').length;
        return {title:path.split('/').at(-1).slice(0,150),path,
            line:Math.min(count,(f.edits[0]?.[2]??0)+1),
            text:label+' · '+path,detail:t('draft.detail')};
    });
    return {version:1,lang,project,title,source:t(worktree?'draft.sourceWorktree':'draft.sourceGit'),base:git.base,head:git.head,files:paths,result};
}
