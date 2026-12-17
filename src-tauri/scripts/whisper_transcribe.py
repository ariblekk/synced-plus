import argparse
import json
import sys


def emit_progress(stage: str, message: str, progress: float | None = None) -> None:
    payload = {"stage": stage, "message": message}
    if progress is not None:
        payload["progress"] = round(progress, 3)
    sys.stderr.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stderr.flush()


def load_model(model_size: str, requested_device: str):
    from faster_whisper import WhisperModel

    def _try_load(device: str, compute_type: str):
        emit_progress("loading", f"Loading Whisper '{model_size}' on {device} ({compute_type})...")
        return WhisperModel(model_size, device=device, compute_type=compute_type), device

    if requested_device == "cpu":
        return _try_load("cpu", "int8")

    if requested_device == "cuda":
        return _try_load("cuda", "float16")

    # Auto mode: prefer CUDA if available, fall back to CPU int8 cleanly.
    try:
        return _try_load("cuda", "float16")
    except Exception as exc:
        emit_progress("fallback", f"CUDA unavailable ({exc}), falling back to CPU...")
        return _try_load("cpu", "int8")


def main() -> int:
    parser = argparse.ArgumentParser(description="Transcribe audio with word-level timestamps using faster-whisper.")
    parser.add_argument("audio_path", help="Path to the input audio file")
    parser.add_argument("--model", default="small", help="Whisper model size (tiny, base, small, medium, large-v3-turbo, large-v3)")
    parser.add_argument("--language", default="auto", help="Language code (e.g. id, en, ja) or 'auto'")
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"], help="Inference device")
    parser.add_argument("--vad-filter", action="store_true", help="Enable Silero VAD filter (off by default for music)")
    parser.add_argument("--no-word-timestamps", action="store_true", help="Disable word-level timestamps")
    args = parser.parse_args()

    try:
        model, active_device = load_model(args.model, args.device)
    except ImportError:
        emit_progress("error", "faster-whisper is not installed. Run: pip install faster-whisper")
        return 2
    except Exception as exc:
        emit_progress("error", f"Failed to load Whisper model: {exc}")
        return 1

    language = None if args.language in ("", "auto", None) else args.language
    word_timestamps = not args.no_word_timestamps

    emit_progress("transcribing", "Transcribing audio...")

    try:
        segments_iter, info = model.transcribe(
            args.audio_path,
            language=language,
            word_timestamps=word_timestamps,
            vad_filter=args.vad_filter,
            condition_on_previous_text=False,
        )

        duration = float(getattr(info, "duration", 0.0) or 0.0)
        segments_out = []

        for seg in segments_iter:
            text = (seg.text or "").strip()
            if not text:
                continue

            words_out = []
            if word_timestamps and seg.words:
                for w in seg.words:
                    w_text = (w.word or "").strip()
                    if not w_text:
                        continue
                    words_out.append({
                        "word": w_text,
                        "start": round(float(w.start), 3),
                        "end": round(float(w.end), 3),
                    })

            seg_start = round(float(seg.start), 3)
            seg_end = round(float(seg.end), 3)
            segments_out.append({
                "start": seg_start,
                "end": seg_end,
                "text": text,
                "words": words_out,
            })

            if duration > 0:
                pct = min(0.99, max(0.0, float(seg.end) / duration))
                emit_progress("transcribing", f"Transcribing... {int(pct * 100)}%", pct)

        result = {
            "language": getattr(info, "language", language or "unknown"),
            "language_probability": round(float(getattr(info, "language_probability", 0.0) or 0.0), 4),
            "duration": round(duration, 3),
            "device": active_device,
            "model": args.model,
            "segments": segments_out,
        }

        emit_progress("done", f"Done ({len(segments_out)} lines detected).", 1.0)
        sys.stdout.write(json.dumps(result, ensure_ascii=False))
        sys.stdout.flush()
        return 0
    except Exception as exc:
        emit_progress("error", f"Transcription failed: {exc}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
