const RATE = 16000;
const LIMIT = 25;
const PCM = 'audio/pcm; rate=16000; channels=1; format=s16le';
let busy = false;

async function recognize(blob) {
    if (!blob?.size) return '';
    const context = new OfflineAudioContext(1, 1, RATE);
    const audio = await context.decodeAudioData(await blob.arrayBuffer());
    const samples = Math.min(audio.length, RATE * LIMIT);
    if (!samples) return '';
    const pcm = new DataView(new ArrayBuffer(samples * 2));
    const channels = Array.from({length: audio.numberOfChannels}, (_, i) => audio.getChannelData(i));
    for (let i = 0; i < samples; i++) {
        let value = 0;
        for (const channel of channels) value += channel[i];
        value = Math.max(-1, Math.min(1, value / channels.length));
        pcm.setInt16(i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
    }
    const res = await fetch(new URL('dictate', location.href), {
        method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error',
        headers: {'Content-Type': PCM}, body: pcm.buffer, signal: AbortSignal.timeout(30000)
    });
    if (!res.ok) throw new Error('Local recognition failed');
    return (await res.json()).text.trim();
}

export async function offlineDictate(onText, onState) {
    if (busy) return null;
    if (location.protocol !== 'http:' || location.hostname !== '127.0.0.1'
        || !/^\/[a-f0-9]{48}\/[^/]+\.html$/.test(location.pathname)) {
        onState('Откройте страницу по ссылке из локального сервера.', false);
        return null;
    }
    if (!navigator.userActivation?.isActive || document.hidden) {
        onState('Нажмите кнопку микрофона для записи.', false);
        return null;
    }
    busy = true;
    let stream, recorder, timer, blob, cancelled = false;
    const release = () => {
        clearTimeout(timer);
        stream?.getTracks().forEach(track => track.stop());
        document.removeEventListener('visibilitychange', hide);
        window.removeEventListener('pagehide', hide);
    };
    function stop() {
        if (recorder.state === 'recording') recorder.stop();
        release();
    }
    function hide() {
        cancelled = true;
        stop();
    }
    try {
        stream = await navigator.mediaDevices.getUserMedia({audio: {channelCount: 1}});
        if (document.hidden) {
            release();
            busy = false;
            onState('Запись отменена.', false);
            return null;
        }
        recorder = new MediaRecorder(stream, {mimeType: 'audio/webm;codecs=opus'});
        recorder.ondataavailable = event => { blob = event.data; };
        recorder.onerror = hide;
        recorder.onstop = async () => {
            release();
            try {
                if (cancelled) return onState('Запись отменена.', false);
                onState('Распознаю на этом компьютере…', false);
                const text = await recognize(blob);
                if (text) onText(text);
                onState(text ? 'Проверьте вопрос перед отправкой.' : 'Речь не распознана. Попробуйте ещё раз.', false);
            } catch {
                onState('Не удалось распознать речь. Проверьте локальный сервер.', false);
            } finally {
                blob = null;
                busy = false;
            }
        };
        recorder.start();
        timer = setTimeout(stop, LIMIT * 1000);
        document.addEventListener('visibilitychange', hide);
        window.addEventListener('pagehide', hide);
        onState('Говорите до 25 секунд. Нажмите ещё раз, чтобы закончить.', true);
        return stop;
    } catch (err) {
        release();
        busy = false;
        onState(err.name === 'NotAllowedError'
            ? 'Разрешите доступ к микрофону в настройках сайта.'
            : 'Микрофон недоступен. Введите вопрос с клавиатуры.', false);
        return null;
    }
}
