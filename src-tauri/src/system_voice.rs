// The system voice as audio in memory, so the page can play it louder than speechSynthesis allows (docs/design/readout-voice.md
// "Louder than the system voice allows"). macOS only: AVSpeechSynthesizer's writeUtterance:toBufferCallback:, with the
// voice, rate and pitch WebKit's speechSynthesis picks, so it is the same voice. Windows and Linux answer `unsupported`.
// Nothing is written to a file.

/// The longest wait for one utterance a caller can ask for: the worker takes requests one at a time, so a huge timeout
/// would hold every later readout behind it (Claude's own decision)
const MAX_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn timeout_of(timeout_ms: u64) -> std::time::Duration {
    std::time::Duration::from_millis(timeout_ms).min(MAX_TIMEOUT)
}

/// A WAV file (RIFF, 16-bit PCM, mono) in memory
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn wav_mono_i16(samples: &[i16], sample_rate: u32) -> Vec<u8> {
    let data_len = (samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + data_len as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // mono
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&(sample_rate * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    for s in samples {
        out.extend_from_slice(&s.to_le_bytes());
    }
    out
}

/// A float sample as 16-bit PCM
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn f32_to_i16(x: f32) -> i16 {
    (x.clamp(-1.0, 1.0) * i16::MAX as f32).round() as i16
}

#[cfg(target_os = "macos")]
mod mac {
    use std::sync::mpsc::{channel, Receiver, Sender};
    use std::sync::{Arc, Condvar, Mutex, OnceLock};
    use std::time::{Duration, Instant};

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{define_class, msg_send, sel, AnyThread, DefinedClass};
    use objc2_avf_audio::{
        AVAudioBuffer, AVAudioCommonFormat, AVAudioPCMBuffer, AVSpeechBoundary, AVSpeechSynthesisVoice,
        AVSpeechSynthesizer, AVSpeechSynthesizerDelegate, AVSpeechUtterance, AVSpeechUtteranceDefaultSpeechRate,
    };
    use objc2_foundation::NSString;

    use super::{f32_to_i16, wav_mono_i16};

    struct Request {
        text: String,
        lang: String,
        timeout: Duration,
        reply: Sender<Result<Vec<u8>, String>>,
    }

    #[derive(Default)]
    struct Collected {
        samples: Vec<i16>,
        rate: u32,
        /// The empty buffer came: nothing follows it
        done: bool,
        /// didFinishSpeechUtterance came
        finished: bool,
    }

    type Shared = Arc<(Mutex<Collected>, Condvar)>;

    /// macOS 27.3 stopped sending the empty buffer that ends an utterance; only didFinishSpeechUtterance tells the end
    /// there. Whether every earlier macOS sends it after the last buffer isn't known, so audio still coming after it is
    /// taken until none has come for this long
    const QUIET_AFTER_FINISH: Duration = Duration::from_millis(100);

    struct FinishIvars {
        collected: Shared,
        /// Address of the utterance waited for, so a late notice about a timed-out one doesn't end the next
        utterance: usize,
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "TomarigiSpeechFinishDelegate"]
        #[ivars = FinishIvars]
        struct FinishDelegate;

        unsafe impl NSObjectProtocol for FinishDelegate {}

        unsafe impl AVSpeechSynthesizerDelegate for FinishDelegate {
            #[unsafe(method(speechSynthesizer:didFinishSpeechUtterance:))]
            fn did_finish(&self, _synth: &AVSpeechSynthesizer, utterance: &AVSpeechUtterance) {
                let ivars = self.ivars();
                if utterance as *const AVSpeechUtterance as usize != ivars.utterance {
                    return;
                }
                let (lock, changed) = &*ivars.collected;
                lock.lock().unwrap().finished = true;
                changed.notify_all();
            }
        }
    );

    impl FinishDelegate {
        fn new(collected: Shared, utterance: &AVSpeechUtterance) -> Retained<Self> {
            let utterance = utterance as *const AVSpeechUtterance as usize;
            let this = Self::alloc().set_ivars(FinishIvars { collected, utterance });
            unsafe { msg_send![super(this), init] }
        }
    }

    /// The synthesizer lives on a thread of its own for the app's life, since the callback never comes if it is released
    /// mid-utterance. Requests are taken one at a time. The buffers are always delivered on the main thread (measured:
    /// called from another thread, none came while the main thread slept and all came on it while it ran its run loop),
    /// which the app's event loop keeps running; this thread only waits for them
    fn worker() -> &'static Mutex<Sender<Request>> {
        static WORKER: OnceLock<Mutex<Sender<Request>>> = OnceLock::new();
        WORKER.get_or_init(|| {
            let (tx, rx) = channel::<Request>();
            std::thread::Builder::new()
                .name("system-voice".into())
                .spawn(move || run(rx))
                .expect("spawn system-voice thread");
            Mutex::new(tx)
        })
    }

    fn run(rx: Receiver<Request>) {
        let synth = unsafe { AVSpeechSynthesizer::new() };
        let supported = synth.respondsToSelector(sel!(writeUtterance:toBufferCallback:));
        for req in rx {
            let result = if supported { synthesize(&synth, &req) } else { Err("unsupported".into()) };
            let _ = req.reply.send(result);
        }
    }

    fn synthesize(synth: &Retained<AVSpeechSynthesizer>, req: &Request) -> Result<Vec<u8>, String> {
        let collected: Shared = Arc::new((Mutex::new(Collected::default()), Condvar::new()));
        // Both are held until the end of this function: the synthesizer keeps its delegate weakly, and the delegate
        // tells its utterance by address
        let (_utterance, _delegate) = unsafe {
            // WebKit's choice (PlatformSpeechSynthesizerCocoa.mm): the voice for the utterance's lang, or for the
            // current language code when lang is empty; rate 1 is the default rate, pitch 1, and the volume full
            let lang = if req.lang.is_empty() {
                AVSpeechSynthesisVoice::currentLanguageCode()
            } else {
                NSString::from_str(&req.lang)
            };
            let voice = AVSpeechSynthesisVoice::voiceWithLanguage(Some(&lang));
            let utterance = AVSpeechUtterance::speechUtteranceWithString(&NSString::from_str(&req.text));
            utterance.setVoice(voice.as_deref());
            utterance.setRate(AVSpeechUtteranceDefaultSpeechRate);
            utterance.setPitchMultiplier(1.0);
            utterance.setVolume(1.0);
            let sink = collected.clone();
            let callback = RcBlock::new(move |buffer: std::ptr::NonNull<AVAudioBuffer>| {
                let buffer: &AVAudioBuffer = buffer.as_ref();
                let (lock, ended) = &*sink;
                let mut c = lock.lock().unwrap();
                let Some(pcm) = buffer.downcast_ref::<AVAudioPCMBuffer>() else { return };
                let frames = pcm.frameLength() as usize;
                if frames == 0 {
                    c.done = true;
                    ended.notify_all();
                    return;
                }
                let format = buffer.format();
                c.rate = format.sampleRate() as u32;
                // Only the first channel: the system voices are mono
                match format.commonFormat() {
                    AVAudioCommonFormat::PCMFormatInt16 => {
                        let ch = pcm.int16ChannelData();
                        if !ch.is_null() {
                            let data = std::slice::from_raw_parts((*ch).as_ptr(), frames);
                            c.samples.extend_from_slice(data);
                        }
                    }
                    AVAudioCommonFormat::PCMFormatFloat32 => {
                        let ch = pcm.floatChannelData();
                        if !ch.is_null() {
                            let data = std::slice::from_raw_parts((*ch).as_ptr(), frames);
                            c.samples.extend(data.iter().map(|x| f32_to_i16(*x)));
                        }
                    }
                    _ => {}
                }
            });
            let delegate = FinishDelegate::new(collected.clone(), &utterance);
            synth.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
            synth.writeUtterance_toBufferCallback(&utterance, RcBlock::as_ptr(&callback));
            (utterance, delegate)
        };
        let deadline = Instant::now() + req.timeout;
        let (lock, ended) = &*collected;
        let mut c = lock.lock().unwrap();
        while !c.done {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                drop(c);
                unsafe { synth.stopSpeakingAtBoundary(AVSpeechBoundary::Immediate) };
                return Err("timeout".into());
            }
            if c.finished {
                let had = c.samples.len();
                c = ended.wait_timeout_while(c, left.min(QUIET_AFTER_FINISH), |c| !c.done).unwrap().0;
                if c.samples.len() == had {
                    break;
                }
            } else {
                c = ended.wait_timeout(c, left).unwrap().0;
            }
        }
        if c.samples.is_empty() || c.rate == 0 {
            return Err("empty".into());
        }
        Ok(wav_mono_i16(&c.samples, c.rate))
    }

    pub(super) fn synthesize_blocking(text: String, lang: String, timeout: Duration) -> Result<Vec<u8>, String> {
        let (reply, answer) = channel();
        worker()
            .lock()
            .map_err(|_| "worker".to_string())?
            .send(Request { text, lang, timeout, reply })
            .map_err(|_| "worker".to_string())?;
        // The worker answers within the timeout; the extra second covers requests queued ahead of this one
        answer.recv_timeout(timeout * 2 + Duration::from_secs(1)).map_err(|_| "timeout".to_string())?
    }

    pub(super) fn available() -> bool {
        let synth = unsafe { AVSpeechSynthesizer::new() };
        synth.respondsToSelector(sel!(writeUtterance:toBufferCallback:))
    }
}

/// For verification, debug builds only: TOMARIGI_SYSTEM_VOICE_CHECK="<lang>|<text>" synthesizes one line through the same
/// path as a readout once the app runs, twice (the first loads the voice), and logs how long each took, its length and
/// its peak (`[system-voice] check`). The buffers come only while the app's event loop runs, which `cargo test` doesn't have
#[cfg(debug_assertions)]
pub(crate) fn check_from_env() {
    let Ok(spec) = std::env::var("TOMARIGI_SYSTEM_VOICE_CHECK") else { return };
    let (lang, text) = spec.split_once('|').unwrap_or(("", spec.as_str()));
    let (lang, text) = (lang.to_string(), text.to_string());
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(2));
        for round in 1..=2 {
            let started = std::time::Instant::now();
            #[cfg(target_os = "macos")]
            let result = mac::synthesize_blocking(text.clone(), lang.clone(), std::time::Duration::from_secs(10));
            #[cfg(not(target_os = "macos"))]
            let result: Result<Vec<u8>, String> = Err("unsupported".into());
            let ms = started.elapsed().as_millis();
            let line = match result {
                Ok(wav) => {
                    let samples: Vec<i16> = wav[44..].chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]])).collect();
                    let peak = samples.iter().map(|s| s.unsigned_abs()).max().unwrap_or(0) as f64 / 32768.0;
                    let rate = u32::from_le_bytes(wav[24..28].try_into().unwrap_or([0; 4])).max(1);
                    format!(
                        "[system-voice] check round={round} ms={ms} seconds={:.2} rate={rate} peak_db={:.1}",
                        samples.len() as f64 / rate as f64,
                        20.0 * peak.max(1e-9).log10()
                    )
                }
                Err(e) => format!("[system-voice] check round={round} ms={ms} error={e}"),
            };
            crate::append_log(&line);
        }
    });
}

/// Whether the system voice can be synthesized into memory here, so the readout volume can go above 100% with it
#[tauri::command]
pub(crate) fn system_voice_boost_available() -> bool {
    #[cfg(target_os = "macos")]
    {
        mac::available()
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

/// One utterance of the system voice as a WAV in memory (raw bytes, not a JSON array). Errors: `unsupported`,
/// `timeout`, `empty`, `worker`. `timeout_ms` above MAX_TIMEOUT waits MAX_TIMEOUT
#[tauri::command]
pub(crate) async fn system_voice_audio(text: String, lang: String, timeout_ms: u64) -> Result<tauri::ipc::Response, String> {
    #[cfg(target_os = "macos")]
    {
        let timeout = timeout_of(timeout_ms);
        let audio = tauri::async_runtime::spawn_blocking(move || mac::synthesize_blocking(text, lang, timeout))
            .await
            .map_err(|_| "worker".to_string())??;
        Ok(tauri::ipc::Response::new(audio))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (text, lang, timeout_ms);
        Err("unsupported".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wav_header_and_data() {
        let wav = wav_mono_i16(&[0, 1, -1, i16::MAX], 22_050);
        assert_eq!(wav.len(), 44 + 8);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(u32::from_le_bytes(wav[4..8].try_into().unwrap()), 36 + 8);
        assert_eq!(&wav[8..16], b"WAVEfmt ");
        assert_eq!(u16::from_le_bytes(wav[20..22].try_into().unwrap()), 1);
        assert_eq!(u16::from_le_bytes(wav[22..24].try_into().unwrap()), 1);
        assert_eq!(u32::from_le_bytes(wav[24..28].try_into().unwrap()), 22_050);
        assert_eq!(u32::from_le_bytes(wav[28..32].try_into().unwrap()), 44_100);
        assert_eq!(&wav[36..40], b"data");
        assert_eq!(u32::from_le_bytes(wav[40..44].try_into().unwrap()), 8);
        assert_eq!(i16::from_le_bytes(wav[46..48].try_into().unwrap()), 1);
        assert_eq!(i16::from_le_bytes(wav[50..52].try_into().unwrap()), i16::MAX);
    }

    #[test]
    fn float_samples_are_clamped() {
        assert_eq!(f32_to_i16(2.0), i16::MAX);
        assert_eq!(f32_to_i16(-2.0), -i16::MAX);
        assert_eq!(f32_to_i16(0.0), 0);
    }

    #[test]
    fn timeout_is_capped() {
        assert_eq!(timeout_of(5_000), std::time::Duration::from_millis(5_000));
        assert_eq!(timeout_of(30_000), MAX_TIMEOUT);
        assert_eq!(timeout_of(u64::MAX), MAX_TIMEOUT);
    }
}
