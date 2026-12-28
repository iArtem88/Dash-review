// Help for a first visit: the panel behind the "?" button and the strip shown under the header.
// This file only words and draws them. What they describe lives in player.js.
import {t} from './i18n.js';

// `summary` tells whether this walkthrough has a Summary, `agent` whether it is connected to an agent session,
// `served` whether it was opened from the local server, `editor` whether a link to the editor is set up.
export function helpPanel({icon,summary,agent,served,editor,engine}) {
    const key=(caps,text)=>'<li><span>'+caps.map(cap=>'<kbd>'+cap+'</kbd>').join(' ')+'</span>'+text+'</li>';
    const how=(sign,title,text)=>'<li>'+icon(sign)+'<div><b>'+title+'</b><p>'+text+'</p></div></li>';
    const status=(sign,state,title,text)=>'<li><span class="sumState is-'+state+'">'+icon(sign)+'<span>'+title+'</span></span><p>'+text+'</p></li>';
    return '<div class="helpGrid"><section><h3>'+t('help.keys')+'</h3><ul class="helpKeys">'+
        key([t('help.key.spaceName')],t('help.key.space'))+
        key(['←','→'],t('help.key.arrows'))+
        key(['Q'],t('help.key.ask'))+
        key(['?'],t('help.key.help'))+
        key(['Esc'],t('help.key.escape'))+'</ul>'+
        '<h3>'+t('help.privacy')+'</h3><p>'+t('help.privacy.file')+'</p><p>'+t(served?'help.privacy.served':'help.privacy.offline')+'</p></section>'+
        '<section><h3>'+t('help.how')+'</h3><ul class="helpHow">'+
        how('chat',t('help.line'),t('help.line.text'))+
        how('code',t('help.versions'),t('help.versions.text'))+
        how('folder',t('help.files'),t('help.files.text'))+
        how('external',t('help.editor'),t(editor?'help.editor.ready':'help.editor.text'))+
        how('copy',t('help.agent'),t(agent?'help.agent.linked':'help.agent.text'))+
        how('gear',t('help.settings'),t('help.settings.text'))+'</ul></section></div>'+
        (summary?'<section><h3>'+t('help.summary')+'</h3><p>'+t('help.summary.text')+'</p><ul class="helpStates">'+
        status('check','confirmed',t('summary.status.confirmed'),t('help.status.confirmed'))+
        status('ask','unverified',t('summary.status.unverified'),t('help.status.unverified'))+
        status('half','partial',t('summary.status.partial'),t('help.status.partial'))+
        status('differ','differs',t('summary.status.differs'),t('help.status.differs'))+
        status('cross','failed',t('summary.status.failed'),t('help.status.failed'))+
        status('dash','missing',t('summary.status.missing'),t('help.status.missing'))+'</ul>'+
        // The developer's own decisions: what they are for and where they are kept.
        '<h3>'+t('help.accept')+'</h3><p>'+t('help.accept.text')+(agent?' '+t('help.accept.agent'):'')+'</p></section>':'')+
        // The version of the engine that built this file, when the file says so. It is a fixed pattern, not free text.
        (/^\d+\.\d+\.\d+[\w.-]*$/.test(engine??'')?'<p class="helpVersion">Dash Review '+engine+'</p>':'');
}

// The line under the header: `text` is ready HTML, `actions` are [name, label] buttons, and `close` is the label
// of a closing cross for a line that has no button of its own to dismiss it.
export function strip(icon,text,actions,close) {
    return icon('ask')+'<p>'+text+'</p>'+actions.map(([name,label])=>
        '<button type="button" data-strip="'+name+'">'+label+'</button>').join('')+
        (close?'<button type="button" data-strip="close" title="'+close+'" aria-label="'+close+'">'+icon('close')+'</button>':'');
}
