"""Batch driver for a host-installed CPU voice. Read JSON and emit framed WAV."""
import hashlib
import importlib.metadata
import io
import json
import resource
import struct
import sys
import wave
from pathlib import Path


def digest(path):
    state = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1 << 20), b""):
            state.update(block)
    return state.hexdigest()


def run():
    # Limit address space before loading the native runtime or synthesizing a sentence.
    soft, hard = resource.getrlimit(resource.RLIMIT_AS)
    cap = 4 * 1024**3
    if soft == resource.RLIM_INFINITY or soft > cap:
        resource.setrlimit(resource.RLIMIT_AS, (cap, hard))
    request = json.load(sys.stdin.buffer)
    libs = Path(request["libs"])
    model = Path(request["model"])
    config = Path(str(model) + ".json")
    if digest(model) != request["weights"] or digest(config) != request["config"]:
        return 2
    sys.path.insert(0, str(libs))
    if importlib.metadata.version("piper-tts") != request["version"]:
        return 3
    from piper_tts import PiperVoice

    voice = PiperVoice.load(model, use_cuda=False)
    rate = voice.config.sample_rate
    remaining = 64 * 1024 * 1024
    for line in request["lines"]:
        stream = io.BytesIO()
        audible = False
        with wave.open(stream, "wb") as target:
            target.setparams((1, 2, rate, 0, "NONE", "NONE"))
            for chunk in voice.synthesize(line):
                pcm = chunk.audio_int16_bytes
                if len(pcm) % 2 or stream.tell() + len(pcm) > remaining:
                    return 4
                audible = audible or any(pcm)
                target.writeframesraw(pcm)
            if not audible:
                return 5
            target.writeframesraw(bytes(2 * round(rate * 0.3)))
        wav = stream.getbuffer()
        remaining -= len(wav)
        if remaining < 0:
            return 4
        sys.stdout.buffer.write(struct.pack("<I", len(wav)))
        sys.stdout.buffer.write(wav)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(run())
    except ImportError:
        sys.exit(3)
    except Exception:
        sys.exit(1)
