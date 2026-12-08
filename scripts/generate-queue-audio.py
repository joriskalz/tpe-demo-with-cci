"""Generate the German and English ACS queue prompts using Azure Speech."""
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
import os
import subprocess
from urllib.request import Request, urlopen
import wave
from xml.sax.saxutils import escape

audio = Path(__file__).resolve().parents[1] / "public" / "audio"
endpoint = os.environ["QUEUE_SPEECH_ENDPOINT"]
token = subprocess.check_output(["az", "account", "get-access-token", "--resource",
                                 "https://cognitiveservices.azure.com/", "--query", "accessToken", "-o", "tsv"], text=True).strip()
prompts = [
    ("queue.wav", "de-DE", "Harper", "Sie sind als Nächstes an der Reihe. Bitte bleiben Sie in der Leitung.", True),
    ("queue-en.wav", "en-GB", "Emily", "You’re next in line. Please stay on the line.", True),
    ("kein-agent.wav", "de-DE", "Harper", "Zurzeit ist kein Mitarbeiter erreichbar. Bitte rufen Sie später erneut an.", False),
    ("unavailable-en.wav", "en-GB", "Emily", "Our team is unavailable at the moment. Please call again later.", False),
]

def read_pcm(source):
    with wave.open(source, "rb") as wav:
        if wav.getparams()[:3] != (1, 2, 16000):
            raise ValueError("Expected 16 kHz, 16-bit mono PCM")
        return wav.readframes(wav.getnframes())

def synthesize(prompt):
    filename, locale, speaker, text, music = prompt
    voice = f"{locale}-{speaker}:MAI-Voice-2.1-Flash"
    ssml = (f'<speak version="1.0" xml:lang="{locale}" xmlns="http://www.w3.org/2001/10/synthesis" '
            f'xmlns:mstts="http://www.w3.org/2001/mstts"><voice name="{voice}">'
            f'<mstts:express-as style="customer_call_center">{escape(text)}</mstts:express-as></voice></speak>')
    request = Request(endpoint.rstrip("/") + "/tts/cognitiveservices/v1", data=ssml.encode(), headers={
        "Authorization": "Bearer " + token, "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": "riff-16khz-16bit-mono-pcm", "User-Agent": "TPE-CCI-Demo",
    })
    with urlopen(request, timeout=45) as response:
        frames = read_pcm(BytesIO(response.read()))
    if music:
        frames += read_pcm(str(audio / "hold.wav"))
    return filename, frames

with ThreadPoolExecutor(max_workers=2) as pool:
    files = list(pool.map(synthesize, prompts))
for filename, frames in files:
    with wave.open(str(audio / filename), "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        wav.writeframes(frames)
    print(filename, round(len(frames) / 32000, 2), "s")
