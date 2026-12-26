"""Transcribe one bounded mono PCM request using a trusted local Vosk install."""
import ctypes as c
import json
import sys
from pathlib import Path

SPEECH = Path(sys.argv[1])
RATE = 16000


class Speech:
    def __init__(self):
        lib = self.lib = c.CDLL(str(SPEECH / "vosk/libvosk.so"))
        ptr = c.c_void_p
        lib.vosk_set_log_level.argtypes = [c.c_int]
        lib.vosk_set_log_level.restype = None
        lib.vosk_model_new.argtypes = [c.c_char_p]
        lib.vosk_model_new.restype = ptr
        lib.vosk_model_free.argtypes = [ptr]
        lib.vosk_model_free.restype = None
        lib.vosk_recognizer_new.argtypes = [ptr, c.c_float]
        lib.vosk_recognizer_new.restype = ptr
        lib.vosk_recognizer_accept_waveform.argtypes = [ptr, c.c_char_p, c.c_int]
        lib.vosk_recognizer_accept_waveform.restype = c.c_int
        lib.vosk_recognizer_final_result.argtypes = [ptr]
        lib.vosk_recognizer_final_result.restype = c.c_char_p
        lib.vosk_recognizer_free.argtypes = [ptr]
        lib.vosk_recognizer_free.restype = None
        lib.vosk_set_log_level(-1)
        self.model = lib.vosk_model_new(bytes(SPEECH / "vosk-model-small-ru-0.22"))
        if not self.model:
            raise RuntimeError("Не удалось загрузить русскую модель Vosk.")

    def recognize(self, pcm):
        lib = self.lib
        rec = lib.vosk_recognizer_new(self.model, RATE)
        if not rec:
            raise RuntimeError("Не удалось инициализировать распознавание.")
        try:
            if lib.vosk_recognizer_accept_waveform(rec, pcm, len(pcm)) < 0:
                raise RuntimeError("Ошибка распознавания.")
            text = json.loads(lib.vosk_recognizer_final_result(rec))["text"]
            return json.dumps({"text": text}, ensure_ascii=False).encode()
        finally:
            lib.vosk_recognizer_free(rec)

    def close(self):
        self.lib.vosk_model_free(self.model)


if __name__ == "__main__":
    limit = RATE * 2 * 25
    pcm = sys.stdin.buffer.read(limit + 1)
    if not pcm or len(pcm) > limit or len(pcm) % 2:
        sys.exit(2)
    speech = Speech()
    try:
        sys.stdout.buffer.write(speech.recognize(pcm))
    finally:
        speech.close()
