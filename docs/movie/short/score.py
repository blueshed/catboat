"""The 35-second original score and foley. All notes, taps and page sounds are synthesised here."""

import subprocess
import wave
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfilt

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "build" / "short"
OUT.mkdir(parents=True, exist_ok=True)
rate = 48000
duration = 35
rng = np.random.default_rng(63)
music = np.zeros((rate * duration, 2))
foley = np.zeros_like(music)
tau = 2 * np.pi


def put(track, at, sound, pan=0):
    i = round(at * rate)
    n = min(len(sound), len(track) - i)
    track[i : i + n] += sound[:n, None] * np.sqrt([1 - pan, 1 + pan])


def freq(note):
    midi = 12 * (int(note[-1]) + 1) + "C D EF G A B".index(note[0]) + note.count("#")
    return 440 * 2 ** ((midi - 69) / 12)


def note(at, name, level, pan, style="piano", sustain=1):
    f = freq(name)
    bass = style == "bass"
    felt = style == "piano"
    decay = (0.61 if felt else 0.29 if bass else 0.22) * sustain
    t = np.arange(int(rate * min(4, 6 * decay))) / rate
    phase = tau * f * (t + (0.00012 if bass else 0.000029) * (1 - np.exp(-t * 54)))
    y = np.zeros_like(t)
    # Damp the higher strings first. A slightly detuned second string gives the keys a beating decay.
    overtones = [1, 0.49, 0.24, 0.105, 0.04, 0.045] if felt or bass else [1, 0.14, 0.012, 0.09, 0.018]
    for k, gain in enumerate(overtones, 1):
        x = phase * k * (1 + 0.000115 * k * k)
        y += gain * (0.69 * np.sin(x) + 0.31 * np.sin(x * 1.0019)) * np.exp(-t * (1 + 0.48 * (k - 1)) / decay)
    y *= 1 - np.exp(-t * (140 if felt else 345))
    y[-500:] *= np.linspace(1, 0, 500)
    put(music, at, y * level, pan)


def paper(at, length, cutoff, level, pan, attack=0.002):
    t = np.arange(round(rate * length)) / rate
    noise = sosfilt(butter(2, cutoff, btype="bandpass", fs=rate, output="sos"), rng.normal(size=len(t)))
    y = noise * np.exp(-6 * t / length) * (1 - np.exp(-t / attack))
    put(foley, at, level * y / np.max(abs(y)), pan)


def click(at, pan, volume=1, pitch=1):
    t = np.arange(int(rate * 0.105)) / rate
    y = np.sin(tau * pitch * (580 * t + 3 * (1 - np.exp(-140 * t)))) * np.exp(-110 * t)
    y += 0.75 * np.sin(tau * pitch * 2180 * t) * np.exp(-212 * t)
    put(foley, at, y * 0.062 * volume, pan)
    paper(at, 0.045, [1250, 6700], 0.055 * volume, pan)
    paper(at + 0.043, 0.033, [700, 3300], 0.027 * volume, pan)


# Four beats a bar at 96 bpm. A descending answer to the two rising notes follows the cat.
bars = [
    ("D3", "F#3 A3 E4", "A4 D5 - F#4"),
    ("G2", "B3 D4 A4", "- B4 A4 -"),
    ("F#2", "A3 D4 E4", "F#4 - E4 -"),
    ("B2", "D4 F#4 A4", "- D5 - A4"),
    ("E3", "G3 B3 D4", "G4 E4 - -"),
    ("A2", "G3 B3 D4", "- - E4 A4"),
    ("D3", "F#3 A3 E4", "F#4 - D5 -"),
    ("G2", "B3 D4 F#4", "- A4 - B4"),
    ("A2", "E3 B3 D4", "A4 - - -"),
    ("D3", "F#3 A3 E4", "- A4 D5 -"),
    ("F#2", "A3 D4 E4", "F#4 - - E4"),
    ("G2", "B3 D4 A4", "- D5 - -"),
    ("A2", "A3 D4 E4", "E4 A4 - -"),
    ("D3", "F#3 A3 D4", "- - - -"),
]
for bar, (low, chord, melody) in enumerate(bars):
    at = 2.5 * bar
    note(at + 0.02, low, 0.046, -0.09, "bass", 1.43)
    if bar not in [2, 8, 9, 13]:
        note(at + 1.56, low, 0.024, 0.1, "bass", 0.87)
    for k, key in enumerate(chord.split()):
        note(at + 0.047 + 0.034 * k, key, 0.019, (-0.32, 0.23, 0.35)[k], "piano", 1.13 if bar != 8 else 0.66)
        if bar not in [0, 2, 7, 8, 9, 12, 13]:
            note(at + 1.29 + 0.02 * k, key, 0.011, (0.33, -0.27, 0.13)[k])
    for j, key in enumerate(melody.split()):
        if key != "-":
            note(at + 0.07 + 0.625 * j, key, 0.016 if j else 0.021, 0.28 if j % 2 else -0.27, "wood", 1.27)

for when, side in [(2.16, -0.3), (15.27, 0.3), (19.28, -0.3), (29.67, 0.2)]:
    paper(when, 0.56, [380, 2800], 0.018, side, 0.19)
    note(when, "A4", 0.019, side, "wood")
    note(when + 0.18, "D5", 0.018, -side, "wood")
    land = when + (0.74 if when < 29 else 1.1)
    click(land, -side, 0.34, 0.45)
    click(land + 0.07, -side, 0.21, 0.5)

for at in (1.42, 1.54, 1.61, 1.71, 1.78, 1.86, 1.96, 2.03, 2.14, *np.linspace(11.82, 13.25, 17)):
    click(at + rng.uniform(-0.02, 0.02), -0.31, rng.uniform(0.21, 0.39), rng.uniform(0.62, 1.07))
for at in [2.42, 13.45, 15.37, 22.04, 28.92]:
    click(at, -0.27)
for at in (5.74, 11.06, 15.52, 22.24, 29.77):
    paper(at, 0.57, [370, 3600], 0.021, -0.24, 0.32)
for at, pan in [(2.56, 0.44), (14.05, -0.29), (19.91, 0.4), (28.99, 0.14)]:
    note(at, "D5", 0.035, pan, "wood", 0.9)
    note(at + 0.097, "F#5", 0.026, pan, "wood")
for j, n in enumerate(["D4", "F#4", "A4", "E5"]):
    note(22.19 + 0.17 * j, n, 0.036, -0.55 + j * 0.32, "wood", 1.95)
for j, n in enumerate(["A4", "F#4", "D5"]):
    note(33.43 + 0.18 * j, n, 0.023, 0.26 - 0.18 * j, "piano", 1.4)

# A short stereo room for the instruments only. Leave the words close and centred.
room = music.copy()
for delay, amount in [(0.027, 0.084), (0.051, 0.053), (0.082, 0.042), (0.131, 0.021), (0.181, 0.016)]:
    offset = round(rate * delay)
    room[offset:] += music[:-offset, ::-1] * amount
voice = np.frombuffer(
    subprocess.check_output(
        [
            "ffmpeg",
            "-loglevel",
            "error",
            "-i",
            str(HERE / "voice.flac"),
            "-f",
            "f32le",
            "-ar",
            str(rate),
            "-ac",
            "1",
            "-",
        ]
    ),
    dtype="<f4",
)
assert len(voice) == len(music)
mix = 0.94 * voice[:, None] + 0.75 * room + foley
mix[-rate // 2 :] *= np.linspace(1, 0, rate // 2)[:, None]
mix = np.tanh(mix * 0.94)
with wave.open(str(OUT / "mix.wav"), "wb") as out:
    out.setparams((2, 2, rate, len(mix), "NONE", ""))
    out.writeframes((mix * 32767).astype("<i2").tobytes())
