# Accuracy and speed of Whisper sizes on real recorded speech (LibriSpeech), clean and with noise, via whisper.cpp.
import glob, os, subprocess, sys, time, json
import numpy as np, soundfile as sf, jiwer
import io
from datasets import load_dataset, Audio
from whisper_normalizer.english import EnglishTextNormalizer
norm = EnglishTextNormalizer()
ds = load_dataset("hf-internal-testing/librispeech_asr_dummy", "clean", split="validation").cast_column("audio", Audio(decode=False))
os.makedirs("clips/clean", exist_ok=True); os.makedirs("clips/noisy", exist_ok=True)
rng = np.random.default_rng(7)
refs = {}
for i, row in enumerate(ds.select(range(40))):
    au = row["audio"]
    a, sr = sf.read(io.BytesIO(au["bytes"]) if au.get("bytes") else au["path"], dtype="float32")
    assert sr == 16000, sr
    sf.write(f"clips/clean/{i:02}.wav", a, 16000, subtype="PCM_16")
    p = np.mean(a**2); noise = rng.normal(0, np.sqrt(p / 10**(5/10)), a.shape).astype(np.float32)  # 5 dB SNR
    sf.write(f"clips/noisy/{i:02}.wav", np.clip(a + noise, -1, 1), 16000, subtype="PCM_16")
    refs[f"{i:02}"] = row["text"]
secs = sum(sf.info(f).duration for f in glob.glob("clips/clean/*.wav"))
out = []
for model in sys.argv[1:]:
    mb = os.path.getsize(model) / 1e6
    for kind in ["clean", "noisy"]:
        files = sorted(glob.glob(f"clips/{kind}/*.wav"))
        for f in glob.glob(f"clips/{kind}/*.txt"): os.remove(f)
        t = time.time()
        args = ["whisper.cpp/build/bin/whisper-cli", "-m", model, "-t", "4", "-nt", "-np", "-otxt", "-l", "en"]
        for f in files: args += ["-f", f]
        subprocess.run(args, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        took = time.time() - t
        hyp = [norm(open(f + ".txt").read()) for f in files]
        ref = [norm(refs[os.path.basename(f)[:2]]) for f in files]
        wer = jiwer.wer(ref, hyp)
        r = {"model": os.path.basename(model), "mb": round(mb), "audio": kind, "wer_pct": round(100 * wer, 2), "seconds_per_audio_second": round(took / secs, 3)}
        print(json.dumps(r), flush=True); out.append(r)
        if kind == "noisy":
            for f, h in list(zip(files, hyp))[:3]: print("  ", os.path.basename(model), "|", h, "| ref:", norm(refs[os.path.basename(f)[:2]]))
