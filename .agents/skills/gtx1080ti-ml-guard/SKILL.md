---
name: gtx1080ti-ml-guard
description: >-
  Hardware safety and optimization rules for running local neural networks (Qwen3-TTS,
  MMS_FA forced alignment, Silero models) on NVIDIA GeForce GTX 1080 Ti (11 GB VRAM,
  Pascal SM 6.1) on Windows without UAC prompts or CUDA crashes.
---

# GTX 1080 Ti (Pascal SM 6.1) Local ML Guard

Apply these rules whenever installing Python ML packages or running CUDA inference on this workstation (**GTX 1080 Ti, 11 GB VRAM, Compute Capability 6.1**).

## 1. Precision & Attention Hard Rules
- **STRICT BAN on `torch.bfloat16`**: Pascal SM 6.1 has no native BF16 tensor cores and fails or emulates slowly.
- **STRICT BAN on `flash-attn`**: FlashAttention 2 requires Ampere SM 8.0+; never install or compile `flash-attn`.
- **Use `cu124` PyTorch wheels**: `pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu124`.
- **Attention backend**: load models with `dtype=torch.float16` and `attn_implementation="sdpa"` (fallback `"eager"`).
- **Pascal `fp16` Logit Overflow Fix (Verified Empirically on Qwen3-TTS)**:
  - Models trained in `bfloat16` (exponent up to `1e38`) can overflow `float16` (`max 65504`) inside autoregressive logits, triggering `TensorCompare.cu:110 Assertion input[0] != 0 failed` in `torch.multinomial`.
  - **Fix**: keep audio tokenizer/decoder in `torch.float16` + `sdpa`, and upcast `model.model.talker.to(torch.float32)`. Peak VRAM stays around **~4.1 GB** (well below the 7.5 GB ceiling) with zero NaN asserts!

## 2. Sequential VRAM Budget (`< 7.5 GB` Peak)
- Never keep `Qwen3-TTS` and `torchaudio.pipelines.MMS_FA` resident in GPU VRAM simultaneously.
- After completing TTS synthesis, explicitly run:
  ```python
  del model
  gc.collect()
  torch.cuda.empty_cache()
  ```
- Only after VRAM is freed, load `MMS_FA` (or run `silero-stress` strictly on CPU).

## 3. Fast User-Space Downloads (Zero UAC / Zero Stalls)
- Always use portable `.research\bin\uv.exe` for Python installs (`uv pip install --python .research\.venv-tts\Scripts\python.exe ...`) instead of slow single-threaded `pip`.
- For HuggingFace downloads on this network:
  - Set `HF_HUB_DISABLE_XET=1` (avoids Xet CAS stalls) and `HF_HUB_DOWNLOAD_TIMEOUT=180`.
  - Pre-cache weights via `huggingface_hub.snapshot_download(model_id)` with resumable HTTP `Range:` retries before calling `from_pretrained()`.
- Keep `.research\.venv-tts` isolated and ignored via `.gitignore`.

## 4. Executable Guard Script
```powershell
python .agents/skills/gtx1080ti-ml-guard/scripts/check_pascal_env.py
```
