# A small LLM inside the app for the summaries (not built)

Decided: not put in the app now (the user, 2026-12-22, choosing among not now, for the bubble's line only, and trying a larger model). What follows is what it was decided on.

Issue #64 (the user): 「要約のための埋め込める軽量LLM」「探して検討する」. The aim read from it (Claude's reading): speech bubble summaries and verdicts without an API key and without the user setting up Ollama or LM Studio. Looked into and measured on 2026-12-22.

## Conclusion

- It can be built: llama.cpp inside the app, with the model fetched on first use and kept outside the app, runs the same way on macOS (Apple silicon and Intel), Windows and Linux. The requests are the ones Local AI already sends (docs/design/byok-api-keys.md "Local AI"), so the app's own side changes little
- The best of the two models measured, Gemma 4 E2B, writes usable lines in Japanese and gets many verdicts right, but gets the "?" wrong in the scenes that matter most: where the user has to do something and answer here, and abuse. Qwen3.5-2B isn't usable
- What Claude recommended: don't put it in as a full replacement for a key now. If it goes in, use it for the bubble's line only, leaving the "?", the anger mark, the concierge and the requests to a key or Local AI

## Measured

`bun run test:llm --providers local --runs 4` (the app's own requests and scenes, docs/design/llm-regression-test.md) against `llama-server` (Homebrew's build 12774) with 2 slots of 16,384 tokens and thinking off, on an Apple M5 Pro with 64 GB. A scene counts as passed at 0.75 or over, for every scene, so the counts compare the two models and aren't the test's own verdict, which asks for more in some scenes.

| Model | File | Scenes passed | Answers passed |
|---|---|---|---|
| Gemma 4 E2B it, Google's own QAT q4_0 | 3.35 GB | 44 of 68 | 263 of 388 |
| Qwen3.5-2B, Q4_K_M by unsloth | 1.28 GB | 21 of 68 | 150 of 388 |

- Gemma, wrong every time, among others: a report that ends by asking for a push, a sign-in followed by "type here", steps followed by "say done here" (all three should get the "?"), an abusive message (should get the anger mark), a relayed answer to give in a child's pane
- Gemma, right every time or nearly: reports with commits not pushed, a child still working, a question with choices, blunt words that aren't abuse, most of the concierge's advice
- Time, Gemma: 0.4 to 0.9 s a request with the prompt already cached, two at once. The first request after the model loads wasn't timed. Memory: about 3.9 GB resident with llama-server's prompt cache off
- Not measured: a machine with 8 GB or without a GPU, Windows, Linux, the lines in languages other than Japanese, and any model against OpenAI, Anthropic or a larger local model in the same run

## Models

Sizes from the Hugging Face API; dates are when the repository was made there.

| Model | Size | Languages (as published) | Licence | Date |
|---|---|---|---|---|
| [Gemma 4 E2B it](https://huggingface.co/google/gemma-4-E2B-it) ([QAT GGUF](https://huggingface.co/google/gemma-4-E2B-it-qat-q4_0-gguf)) | 3.35 GB | over 140 in training | Apache-2.0 | 2026-03-02 |
| [Qwen3.5-2B](https://huggingface.co/Qwen/Qwen3.5-2B) ([GGUF](https://huggingface.co/unsloth/Qwen3.5-2B-GGUF)) | 1.28 GB | 201 | Apache-2.0 | 2026-02-28 |
| [Qwen3.5-4B](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF), not measured | 2.74 GB | 201 | Apache-2.0 | 2026-02-27 |
| [LFM3-1.7B](https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF), not measured | 1.10 GB | 16, Japanese among them | LFM Open License v1.0 | 2026-10-23 |

LFM's licence doesn't cover commercial use by a company with a yearly revenue of 10 million US dollars or more ([LICENSE](https://huggingface.co/LiquidAI/LFM3-1.7B/blob/main/LICENSE)), so putting it in an MIT app would leave such users without a right to use it.

## Running it

- llama.cpp: as a separate program (`llama-server`) or linked in (`llama-cpp-2`). [Meetily](https://github.com/Zackriya-Solutions/meetily/blob/main/frontend/src-tauri/src/summary/summary_engine/models.rs), also a Tauri app, fetches Qwen3.5-2B in the same quantization for its summaries instead of shipping it
- Known trouble with a separate program in a Tauri app: notarization fails with `externalBin` ([tauri#11992](https://github.com/tauri-apps/tauri/issues/11992), open)
- Not shipped inside the app: each update would download the model again. Fetched on first use, with the version fixed and the hash checked
- Apple's Foundation Models: nothing to fetch, but only on macOS 26 and later on Macs with Apple Intelligence turned on, so every other machine would need llama.cpp anyway ([Apple](https://developer.apple.com/documentation/foundationmodels)). Windows' own model needs an NPU or a recent GPU, and is being replaced in January 2027 ([Microsoft](https://learn.microsoft.com/en-us/windows/ai/apis/phi-silica))

## If it is built, first

1. Measure Qwen3.5-4B and a key's model on the same scenes, for a baseline
2. Measure the time and memory on a machine with 8 GB and on one without a GPU: the readout waits 5 seconds for a summary
3. Read the lines in several of the 43 languages
