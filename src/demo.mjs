// `dash-review demo`: a finished walkthrough of a sample task, built from a throwaway repository.
// Nothing of the user's is read. The sample lives in examples/demo/.
import {spawn} from 'node:child_process';
import {mkdtempSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildStory, publish} from './build.mjs';
import {parseStory} from './story.mjs';
import {language} from './messages.mjs';
import {demoRepo} from '../examples/demo/repo.mjs';
import {demoEvidence, demoStory} from '../examples/demo/story.mjs';

export async function buildDemo({dir, lang = language(), speech}) {
    // The engine refuses paths with links, and on macOS the temporary directory is one: use its real path.
    const work = mkdtempSync(join(realpathSync(tmpdir()), 'dash-review-demo-report-'));
    const {repo, head} = demoRepo();
    try {
        const evidence = join(work, 'report.json');
        writeFileSync(evidence, JSON.stringify(demoEvidence(head)));
        const story = parseStory(Buffer.from(JSON.stringify(demoStory(lang))));
        let data = buildStory(story, {repo, evidence});
        if (speech) data = await speech(data);
        return await publish(data, {dir, name: 'demo-' + lang, replace: true});
    } finally {
        rmSync(repo, {recursive: true, force: true});
        rmSync(work, {recursive: true, force: true});
    }
}

// Opens a file or an address with the system's default application. Returns false when there is nothing to open it with.
export function openInBrowser(target, platform = process.platform, env = process.env) {
    if (env.DASH_REVIEW_CONTAINER === '1' || env.DASH_REVIEW_NO_OPEN === '1') return false;
    const [command, args] = platform === 'win32' ? ['cmd', ['/c', 'start', '""', '"' + target + '"']]
        : platform === 'darwin' ? ['open', [target]] : ['xdg-open', [target]];
    if (platform !== 'win32' && platform !== 'darwin' && !env.DISPLAY && !env.WAYLAND_DISPLAY) return false;
    try {
        const child = spawn(command, args, {stdio: 'ignore', detached: true, windowsVerbatimArguments: platform === 'win32'});
        child.on('error', () => {});
        child.unref();
        return true;
    } catch { return false; }
}
