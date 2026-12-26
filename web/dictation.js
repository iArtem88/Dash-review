const language = 'ru-RU';
const unavailable = 'Локальная диктовка на русском недоступна. Введите вопрос вручную.';
const noSpeech = 'Речь не распознана. Повторите вопрос или введите его вручную.';
const errors = {
    'not-allowed': 'Нет доступа к микрофону. Проверьте разрешения или введите вопрос вручную.',
    'audio-capture': 'Микрофон недоступен. Введите вопрос вручную.',
    'no-speech': noSpeech,
    'aborted': 'Диктовка остановлена.',
};

// One question per click. Never install a pack or switch to remote recognition.
export async function dictate(onText, onState) {
    const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
    let recognition;
    let finished = false;
    let stopping = false;
    let received = false;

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
            return finish('Локальный пакет русского языка пока недоступен. Введите вопрос вручную.');
        }
        if (status !== 'available' || recognition.processLocally !== true) return finish(unavailable);

        recognition.onstart = () => {
            if (!finished && !stopping) onState('Говорите. Распознавание идёт на устройстве.', true);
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
        recognition.onerror = event => finish(errors[event.error] ?? unavailable);
        recognition.onend = () => finish(received ? 'Проверьте текст вопроса.' : noSpeech);
        onState('Запуск микрофона…', true);
        recognition.start();
        return stop;
    } catch (error) {
        return finish(error?.name === 'NotAllowedError' ? errors['not-allowed'] : unavailable);
    }
}
