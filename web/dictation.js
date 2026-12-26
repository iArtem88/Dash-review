import {t,speechLanguage} from './i18n.js';

const errors = {
    'not-allowed': 'dictation.denied',
    'audio-capture': 'dictation.noMic',
    'no-speech': 'dictation.noSpeech',
    'aborted': 'dictation.stopped',
};

// One question per click. Never install a pack or switch to remote recognition.
export async function dictate(onText, onState) {
    const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
    let recognition;
    let finished = false;
    let stopping = false;
    let received = false;
    // Questions are dictated in the interface language.
    const language = speechLanguage();
    const unavailable = t('dictation.unavailable');

    function finish(message) {
        if (!finished) {
            finished = true;
            onState(message, false);
        }
        return stop;
    }

    function stop() {
        if (finished || stopping) return;
        stopping = true;
        recognition.stop(); // Allow a final result from audio already captured.
    }

    try {
        if (typeof Recognition?.available !== 'function') return finish(unavailable);
        recognition = new Recognition();
        // Setting an unknown JS property would silently leave remote recognition enabled.
        if (!('processLocally' in recognition)) return finish(unavailable);
        recognition.processLocally = true;
        recognition.lang = language;
        recognition.continuous = false;
        recognition.interimResults = false;
        const status = await Recognition.available({langs: [language], processLocally: true});
        if (status === 'downloadable' || status === 'downloading') {
            return finish(t('dictation.noPack'));
        }
        if (status !== 'available' || recognition.processLocally !== true) return finish(unavailable);

        recognition.onstart = () => {
            if (!finished && !stopping) onState(t('dictation.listening'), true);
        };
        recognition.onresult = event => {
            if (finished || received) return;
            const result = event.results[event.resultIndex ?? 0];
            const text = result?.isFinal && result[0]?.transcript.trim();
            if (text) {
                received = true;
                onText(text);
            }
        };
        recognition.onerror = event => finish(Object.hasOwn(errors, event.error) ? t(errors[event.error]) : unavailable);
        recognition.onend = () => finish(t(received ? 'dictation.check' : 'dictation.noSpeech'));
        onState(t('dictation.starting'), true);
        recognition.start();
        return stop;
    } catch (error) {
        return finish(error?.name === 'NotAllowedError' ? t('dictation.denied') : unavailable);
    }
}
