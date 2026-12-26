// Use the recorded track as the clock. Without a recording keep only elapsed time.
export class Transport {
    constructor(element, onError) {
        this.element = element;
        this.onError = onError;
        this.speed = 1;
        this.position = 0;
        this.duration = 0;
        this.generation = 0;
        this.request = 0;
    }
    load(track) {
        this.pause();
        const element = this.element;
        const generation = ++this.generation;
        this.duration = track.ends.at(-1);
        this.recorded = !!track.audio;
        this.position = 0;
        this.pending = null;
        element.onended = element.onloadedmetadata = element.onerror = null;
        if (!this.recorded) {
            if (element.hasAttribute('src')) {
                element.removeAttribute('src');
                element.load();
            }
            return;
        }

        // A previous source may have queued events before its handlers were replaced.
        const active = () => this.recorded && generation === this.generation;
        element.onended = () => {
            if (!active() || !this.playing || !element.ended || element.seeking) return;
            this.playing = false;
            this.onended?.();
        };
        element.onerror = () => {
            if (active() && element.error) this.fallback();
        };
        element.onloadedmetadata = () => {
            if (!active() || !element.readyState) return;
            if (!Number.isFinite(element.duration) || element.duration <= 0 ||
                    Math.abs(this.duration - element.duration) > 0.3) {
                this.fallback();
                return;
            }
            // Only the latest pre-metadata seek should be applied on this source.
            if (this.pending != null) {
                const target = this.pending;
                this.pending = null;
                if (target !== element.currentTime) element.currentTime = target;
            }
        };
        element.defaultPlaybackRate = this.speed;
        element.src = track.audio;
        element.playbackRate = this.speed;
    }
    fallback() {
        this.pause();
        this.recorded = false;
        this.onError?.();
    }
    get volume() { return this.element.volume; }
    set volume(value) { this.element.volume = value; }
    get muted() { return this.element.muted; }
    set muted(value) { this.element.muted = value; }
    get playbackRate() { return this.speed; }
    set playbackRate(value) {
        if (!Number.isFinite(value) || value <= 0) throw RangeError('Invalid playback rate');
        this.element.playbackRate = value;
        // Rebase the timer without making the media element seek on rate changes.
        if (this.started != null) {
            const now = performance.now();
            this.position = this.timerAt(now);
            this.started = now;
        }
        this.speed = value;
    }
    timerAt(now) {
        const elapsed = this.started == null ? 0 : (now - this.started) * this.speed / 1000;
        return Math.min(this.duration,this.position + elapsed);
    }
    get currentTime() {
        if (!this.recorded) return this.timerAt(performance.now());
        // Retain the last observed position if a decode failure resets the native clock.
        const element = this.element;
        if (this.pending == null && element.readyState && !element.seeking && !element.error) {
            this.position = element.ended ? this.duration : Math.min(this.duration,element.currentTime);
        }
        return this.position;
    }
    set currentTime(t) {
        if (!Number.isFinite(t)) throw RangeError('Invalid playback position');
        this.position = Math.max(0, Math.min(this.duration,t));
        if (!this.recorded) {
            if (this.started != null) this.started = performance.now();
        } else if (!this.element.readyState) {
            this.pending = this.position;
        } else {
            this.pending = null;
            this.element.currentTime = this.position;
        }
    }
    get ended() {
        if (!this.recorded) return this.currentTime >= this.duration;
        return this.pending == null && !this.element.seeking && this.element.ended;
    }
    async play(ready) {
        const request = ++this.request;
        try {
            if (ready) await ready;
            if (request !== this.request) return;
            this.playing = true;
            if (this.recorded) await this.element.play();
            else this.started ??= performance.now();
        } catch (error) {
            if (request !== this.request) return;
            this.playing = false;
            throw error;
        }
    }
    pause() {
        ++this.request;
        this.playing = false;
        this.position = this.currentTime;
        this.started = null;
        this.element.pause();
    }
}

// Peaks of 16-bit PCM WAV read straight from base64 in small blocks, so a long
// narration track never has to be decoded as a whole.
export async function pcmPeaks(uri, size = 1024) {
    const base = uri.indexOf(',') + 1;
    const available = Math.floor((uri.length - base) * 3 / 4);
    const bytes = (from, length) => {
        const start = base + Math.floor(from / 3) * 4;
        return atob(uri.slice(start, start + Math.ceil((from % 3 + length) / 3) * 4)).slice(from % 3, from % 3 + length);
    };
    const head = bytes(0, Math.min(available, 4096));
    const word = (text, at, n) => { let v = 0; for (let i = n - 1; i >= 0; i--) v = v * 256 + text.charCodeAt(at + i); return v; };
    if (head.slice(0, 4) !== 'RIFF' || head.slice(8, 12) !== 'WAVE') return;
    let frame, at = 12, start, length;
    while (at + 8 <= head.length) {
        const id = head.slice(at, at + 4), bytesInChunk = word(head, at + 4, 4);
        if (id === 'fmt ') {
            if (word(head, at + 8, 2) !== 1 || word(head, at + 22, 2) !== 16) return;
            frame = word(head, at + 10, 2) * 2;
        } else if (id === 'data') { start = at + 8; length = Math.min(bytesInChunk, available - start); break; }
        at += 8 + bytesInChunk + bytesInChunk % 2;
    }
    if (!frame || start === undefined || length < frame) return;
    const frames = Math.floor(length / frame), samples = new Float32Array(size), step = 12000;
    for (let first = 0; first < frames; first += step) {
        const count = Math.min(step, frames - first), text = bytes(start + first * frame, count * frame);
        for (let i = 0; i < count; i++) {
            const value = (text.charCodeAt(i * frame) | text.charCodeAt(i * frame + 1) << 8) << 16 >> 16;
            const j = Math.floor((first + i) * size / frames);
            samples[j] = Math.max(samples[j], Math.abs(value) / 32768);
        }
        if (first / step % 64 === 63) await new Promise(resolve => setTimeout(resolve));
    }
    return samples;
}

// Other formats are decoded in one piece. Keep chapter ticks when a track is too large for that.
export async function peaks(uri) {
    if (!uri) return;
    if (/^data:audio\/(?:x-)?wav;base64,/.test(uri)) {
        const fast = await pcmPeaks(uri);
        if (fast) return fast;
    }
    if (uri.length > 12000000 || !globalThis.OfflineAudioContext) return;
    const context = new OfflineAudioContext(1,1,8000);
    const bytes = Uint8Array.from(atob(uri.split(',')[1]), c => c.charCodeAt(0));
    const decoded = await context.decodeAudioData(bytes.buffer);
    const signal = decoded.getChannelData(0);
    const samples = new Float32Array(1024);
    for (let i=0;i<signal.length;i++) {
        const j = Math.floor(i * samples.length / signal.length);
        samples[j] = Math.max(samples[j], Math.abs(signal[i]));
    }
    return samples;
}
