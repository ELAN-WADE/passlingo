import { useEffect, useRef, useState } from 'react';
import { motion, useScroll, useTransform } from 'framer-motion';
import {
  ArrowLeftRight,
  ArrowRight,
  Bookmark,
  ChevronDown,
  Download,
  FileText,
  Mic,
  MicOff,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  PRESET_VOICES,
  SUPPORTED_LANGUAGES,
  type AppTab,
  type SavedPhraseDTO,
} from '../types';
import { apiFetch } from '../utils/api';
import {
  downloadTranscriptPdf,
  downloadTranscriptTxt,
  type TranscriptEntry,
} from '../utils/exportTranscript';
import {
  computeRms,
  downsampleTo16k,
  float32ToPcm16Base64,
  Pcm24kPlayer,
} from '../utils/pcmAudio';

interface InterpreterViewProps {
  onNavigateTab: (tab: AppTab) => void;
}

const INTERPRETER_HERO_IMG = '/src/assets/images/interpreter_human_headphones_1798552928502.jpg';
const EVENTS_PROMO_IMG = '/src/assets/images/tickets_gala_atmosphere_1798549207755.jpg';

const QUICK_SCENARIOS = [
  { label: 'Airport check-in', langA: 'en', langB: 'es' },
  { label: 'Tokyo transit', langA: 'en', langB: 'ja' },
  { label: 'Lagos venue desk', langA: 'en', langB: 'yo' },
  { label: 'Lisbon hotel', langA: 'en', langB: 'pt' },
];

function getLangLabel(code: string): string {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code)?.label ?? code.toUpperCase();
}

export function InterpreterView({ onNavigateTab }: InterpreterViewProps) {
  const [langA, setLangA] = useState('en');
  const [langB, setLangB] = useState('es');
  const [voiceName, setVoiceName] = useState('');
  const [activeDirection, setActiveDirection] = useState<'A_TO_B' | 'B_TO_A'>('A_TO_B');
  const [status, setStatus] = useState<'idle' | 'connecting' | 'live' | 'switching' | 'error'>('idle');
  const [statusMessage, setStatusMessage] = useState('Ready to interpret live speech.');
  const [mutedPlayback, setMutedPlayback] = useState(false);
  const [micLevel, setMicLevel] = useState(0);

  const [entries, setEntries] = useState<TranscriptEntry[]>([]);
  const [liveSourceText, setLiveSourceText] = useState('');
  const [liveTargetText, setLiveTargetText] = useState('');

  const [savedPhrases, setSavedPhrases] = useState<SavedPhraseDTO[]>([]);
  const [phraseFeedback, setPhraseFeedback] = useState<string | null>(null);

  const heroRef = useRef<HTMLElement | null>(null);
  const { scrollYProgress: heroScroll } = useScroll({
    target: heroRef,
    offset: ['start end', 'end start'],
  });
  const heroImgY = useTransform(heroScroll, [0, 1], [-14, 18]);

  const wsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const playerRef = useRef<Pcm24kPlayer>(new Pcm24kPlayer());

  const directionRef = useRef(activeDirection);
  const langARef = useRef(langA);
  const langBRef = useRef(langB);
  const mutedRef = useRef(mutedPlayback);
  const liveSourceRef = useRef('');
  const liveTargetRef = useRef('');

  useEffect(() => {
    directionRef.current = activeDirection;
  }, [activeDirection]);
  useEffect(() => {
    langARef.current = langA;
  }, [langA]);
  useEffect(() => {
    langBRef.current = langB;
  }, [langB]);
  useEffect(() => {
    mutedRef.current = mutedPlayback;
  }, [mutedPlayback]);

  useEffect(() => {
    apiFetch<{ phrases: SavedPhraseDTO[] }>('/api/phrases')
      .then((res) => setSavedPhrases(res.phrases))
      .catch(() => {
        // non-blocking initial load
      });
  }, []);

  useEffect(() => {
    return () => {
      void stopSession();
    };
  }, []);

  const flashFeedback = (msg: string) => {
    setPhraseFeedback(msg);
    setTimeout(() => setPhraseFeedback(null), 2800);
  };

  const commitCurrentTurn = (dir: 'A_TO_B' | 'B_TO_A') => {
    const src = liveSourceRef.current.trim();
    const dst = liveTargetRef.current.trim();
    if (!src && !dst) return;
    const sourceLang = dir === 'A_TO_B' ? langARef.current : langBRef.current;
    const targetLang = dir === 'A_TO_B' ? langBRef.current : langARef.current;
    setEntries((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        direction: dir,
        sourceLang,
        targetLang,
        sourceText: src || '...',
        translatedText: dst || '...',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ]);
    liveSourceRef.current = '';
    liveTargetRef.current = '';
    setLiveSourceText('');
    setLiveTargetText('');
  };

  const cleanupMedia = () => {
    if (processorRef.current) {
      processorRef.current.onaudioprocess = null;
      processorRef.current.disconnect();
      processorRef.current = null;
    }
    if (inputCtxRef.current && inputCtxRef.current.state !== 'closed') {
      void inputCtxRef.current.close();
    }
    inputCtxRef.current = null;
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setMicLevel(0);
  };

  const stopSession = async () => {
    commitCurrentTurn(directionRef.current);
    cleanupMedia();
    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'stop' }));
        }
        wsRef.current.close();
      } catch {
        // ignore close errors
      }
      wsRef.current = null;
    }
    await playerRef.current.close();
    setStatus('idle');
    setStatusMessage('Session stopped. Ready when you are.');
  };

  const startSession = async (dir: 'A_TO_B' | 'B_TO_A' = activeDirection) => {
    setStatus('connecting');
    setStatusMessage('Requesting microphone and connecting live interpreter...');
    directionRef.current = dir;
    setActiveDirection(dir);

    let mediaStream: MediaStream;
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch {
      setStatus('error');
      setStatusMessage(
        'Microphone access was denied or unavailable. Allow microphone permission in your browser to start live speech translation.',
      );
      return;
    }

    streamRef.current = mediaStream;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/live-translate`);
    wsRef.current = ws;

    const sourceCode = dir === 'A_TO_B' ? langARef.current : langBRef.current;
    const targetCode = dir === 'A_TO_B' ? langBRef.current : langARef.current;

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: 'start',
          sourceLanguageCode: sourceCode,
          targetLanguageCode: targetCode,
          voiceName: voiceName || undefined,
        }),
      );

      try {
        const inputCtx = new AudioContext({ sampleRate: 16000 });
        inputCtxRef.current = inputCtx;
        const sourceNode = inputCtx.createMediaStreamSource(mediaStream);
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;

        processor.onaudioprocess = (event) => {
          const channel = event.inputBuffer.getChannelData(0);
          setMicLevel(computeRms(channel));
          if (ws.readyState !== WebSocket.OPEN) return;
          const resampled = downsampleTo16k(channel, inputCtx.sampleRate);
          const base64 = float32ToPcm16Base64(resampled);
          ws.send(JSON.stringify({ audio: base64 }));
        };

        sourceNode.connect(processor);
        processor.connect(inputCtx.destination);
      } catch (err) {
        setStatus('error');
        setStatusMessage(
          err instanceof Error ? err.message : 'Could not initialize browser audio capture.',
        );
      }
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          type?: string;
          text?: string;
          audio?: string;
          message?: string;
        };

        if (msg.type === 'ready') {
          setStatus('live');
          const curSource =
            directionRef.current === 'A_TO_B' ? langARef.current : langBRef.current;
          const curTarget =
            directionRef.current === 'A_TO_B' ? langBRef.current : langARef.current;
          setStatusMessage(
            `Listening in ${getLangLabel(curSource)} and playing ${getLangLabel(curTarget)}.`,
          );
          return;
        }

        if (msg.type === 'inputTranscript' && msg.text) {
          liveSourceRef.current = `${liveSourceRef.current}${msg.text}`;
          setLiveSourceText(liveSourceRef.current);
          return;
        }

        if (msg.type === 'outputTranscript' && msg.text) {
          liveTargetRef.current = `${liveTargetRef.current}${msg.text}`;
          setLiveTargetText(liveTargetRef.current);
          return;
        }

        if (msg.type === 'audio' && msg.audio && !mutedRef.current) {
          playerRef.current.enqueueBase64(msg.audio);
          return;
        }

        if (msg.type === 'interrupted') {
          playerRef.current.stopAll();
          return;
        }

        if (msg.type === 'turnComplete') {
          commitCurrentTurn(directionRef.current);
          return;
        }

        if (msg.type === 'error') {
          setStatus('error');
          setStatusMessage(msg.message || 'Live translation encountered a server error.');
          return;
        }

        if (msg.type === 'closed') {
          if (wsRef.current === ws) {
            setStatus('idle');
            setStatusMessage('Translation stream closed.');
          }
        }
      } catch {
        // ignore malformed frame
      }
    };

    ws.onerror = () => {
      setStatus('error');
      setStatusMessage('WebSocket connection error reaching the translation bridge.');
    };

    ws.onclose = () => {
      cleanupMedia();
    };
  };

  const handleSwitchDirection = (nextDir: 'A_TO_B' | 'B_TO_A') => {
    if (nextDir === activeDirection) return;
    commitCurrentTurn(activeDirection);
    setActiveDirection(nextDir);
    directionRef.current = nextDir;

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      setStatus('switching');
      const sourceCode = nextDir === 'A_TO_B' ? langA : langB;
      const targetCode = nextDir === 'A_TO_B' ? langB : langA;
      setStatusMessage(`Switching to ${getLangLabel(sourceCode)} → ${getLangLabel(targetCode)}...`);
      wsRef.current.send(
        JSON.stringify({
          type: 'switchTarget',
          sourceLanguageCode: sourceCode,
          targetLanguageCode: targetCode,
          voiceName: voiceName || undefined,
        }),
      );
    }
  };

  const handleSwapLanguages = () => {
    const prevA = langA;
    const prevB = langB;
    setLangA(prevB);
    setLangB(prevA);
    langARef.current = prevB;
    langBRef.current = prevA;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      commitCurrentTurn(activeDirection);
      const sourceCode = activeDirection === 'A_TO_B' ? prevB : prevA;
      const targetCode = activeDirection === 'A_TO_B' ? prevA : prevB;
      setStatus('switching');
      wsRef.current.send(
        JSON.stringify({
          type: 'switchTarget',
          sourceLanguageCode: sourceCode,
          targetLanguageCode: targetCode,
          voiceName: voiceName || undefined,
        }),
      );
    }
  };

  const handleSaveLatestTurn = async () => {
    const latest = entries[entries.length - 1];
    if (!latest) return;
    setPhraseFeedback(null);
    try {
      const res = await apiFetch<{ phrase: SavedPhraseDTO }>('/api/phrases', {
        method: 'POST',
        body: JSON.stringify({
          sourceLang: latest.sourceLang,
          targetLang: latest.targetLang,
          sourceText: latest.sourceText,
          translatedText: latest.translatedText,
        }),
      });
      setSavedPhrases((prev) => [res.phrase, ...prev]);
      flashFeedback('Saved phrase to travel notebook.');
    } catch (err) {
      flashFeedback(err instanceof Error ? err.message : 'Could not save phrase.');
    }
  };

  const handleDeletePhrase = async (id: string) => {
    try {
      await apiFetch(`/api/phrases/${id}`, { method: 'DELETE' });
      setSavedPhrases((prev) => prev.filter((p) => p.id !== id));
    } catch {
      // ignore delete error
    }
  };

  const hasTranscript = entries.length > 0 || Boolean(liveSourceText.trim() || liveTargetText.trim());

  const buildExportPayload = () => ({
    langALabel: getLangLabel(langA),
    langBLabel: getLangLabel(langB),
    entries,
    liveEntry:
      liveSourceText.trim() || liveTargetText.trim()
        ? {
            sourceLang: activeDirection === 'A_TO_B' ? langA : langB,
            targetLang: activeDirection === 'A_TO_B' ? langB : langA,
            sourceText: liveSourceText,
            translatedText: liveTargetText,
          }
        : undefined,
  });

  const handleExportTxt = () => {
    downloadTranscriptTxt(buildExportPayload(), getLangLabel);
    flashFeedback('Transcript exported as .txt file.');
  };

  const handleExportPdf = () => {
    downloadTranscriptPdf(buildExportPayload(), getLangLabel);
    flashFeedback('Transcript exported as PDF.');
  };

  const isRunning = status === 'live' || status === 'connecting' || status === 'switching';
  const speakingLabelA = activeDirection === 'A_TO_B';

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      {/* Clean Editorial Human Interpreter Hero (no text overlapping portrait) */}
      <section
        ref={heroRef}
        className="overflow-hidden rounded-[2rem] bg-[#141210] shadow-[0_24px_60px_rgba(17,17,17,0.16)]"
      >
        <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_0.95fr] items-stretch">
          {/* Portrait on top on mobile, cleanly framed right column on desktop */}
          <div className="relative order-1 lg:order-2 aspect-[16/10] lg:aspect-auto lg:min-h-[300px] overflow-hidden">
            <motion.img
              src={INTERPRETER_HERO_IMG}
              alt="Smiling traveler wearing matte-black headphones speaking naturally in a sunlit airport lounge"
              referrerPolicy="no-referrer"
              style={{ y: heroImgY }}
              className="absolute inset-0 h-[112%] w-full -top-[6%] object-cover object-[72%_18%]"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none hidden lg:block absolute inset-y-0 left-0 w-24 bg-gradient-to-r from-[#141210] to-transparent"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none lg:hidden absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#141210] to-transparent"
            />
          </div>

          {/* Crisp Typography & Quick Presets — Clean Open Space */}
          <div className="order-2 lg:order-1 flex flex-col justify-center gap-6 px-6 pt-4 pb-10 sm:px-9 sm:pt-7 sm:pb-12 lg:py-10 lg:pr-4">
            <div className="max-w-lg text-white">
              <h1 className="text-3xl font-bold tracking-tight text-white text-balance sm:text-4xl">
                Real-time two-way interpretation.
              </h1>
              <p className="mt-3 text-sm sm:text-base text-white/75 leading-relaxed">
                Speak naturally between two languages with translated audio playback and side-by-side
                live captions for travel, venues, and check-in desks.
              </p>
            </div>

            <div className="flex flex-wrap lg:flex-nowrap items-center gap-1.5 sm:gap-2 text-xs">
              <span className="whitespace-nowrap font-medium text-white/60 mr-0.5">Presets:</span>
              {QUICK_SCENARIOS.map((preset) => {
                const selected = langA === preset.langA && langB === preset.langB;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setLangA(preset.langA);
                      setLangB(preset.langB);
                      setActiveDirection('A_TO_B');
                    }}
                    className={`rounded-full px-3 py-1.5 text-[11px] sm:text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                      selected
                        ? 'bg-[#D93829] text-white shadow-[0_6px_18px_rgba(217,56,41,0.4)]'
                        : 'bg-white/10 text-white/90 hover:bg-white/18'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Glassmorphism Interpreter Studio Card */}
      <section
        aria-label="Interpreter controls"
        className="glass-light relative z-10 mt-5 sm:mt-6 rounded-[2rem] p-5 sm:p-6"
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_auto_1fr_220px] md:items-end">
          <div>
            <label htmlFor="lang-a" className="block text-xs font-semibold text-neutral-500">
              Language A
            </label>
            <div className="relative mt-1.5">
              <select
                id="lang-a"
                value={langA}
                onChange={(e) => setLangA(e.target.value)}
                className="w-full appearance-none rounded-full border border-neutral-200/80 bg-white/85 pl-4 pr-9 py-2.5 text-sm font-semibold text-[#111111] focus:border-[#D93829] focus:bg-white focus:outline-none"
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label} ({l.nativeName})
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-500" />
            </div>
          </div>

          <button
            type="button"
            onClick={handleSwapLanguages}
            aria-label="Swap languages"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[#111111] text-white shadow-md hover:bg-[#D93829] transition-colors justify-self-start md:justify-self-center"
          >
            <ArrowLeftRight className="h-4 w-4" />
          </button>

          <div>
            <label htmlFor="lang-b" className="block text-xs font-semibold text-neutral-500">
              Language B
            </label>
            <div className="relative mt-1.5">
              <select
                id="lang-b"
                value={langB}
                onChange={(e) => setLangB(e.target.value)}
                className="w-full appearance-none rounded-full border border-neutral-200/80 bg-white/85 pl-4 pr-9 py-2.5 text-sm font-semibold text-[#111111] focus:border-[#D93829] focus:bg-white focus:outline-none"
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label} ({l.nativeName})
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-500" />
            </div>
          </div>

          <div>
            <label htmlFor="voice-preset" className="block text-xs font-semibold text-neutral-500">
              Playback voice
            </label>
            <div className="relative mt-1.5">
              <select
                id="voice-preset"
                value={voiceName}
                onChange={(e) => setVoiceName(e.target.value)}
                className="w-full appearance-none rounded-full border border-neutral-200/80 bg-white/85 pl-4 pr-9 py-2.5 text-sm font-medium text-[#111111] focus:border-[#D93829] focus:bg-white focus:outline-none"
              >
                {PRESET_VOICES.map((v) => (
                  <option key={v.id || 'mirror'} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-500" />
            </div>
          </div>
        </div>

        {/* Side-by-side live caption panes */}
        <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div
            data-testid="caption-pane-a"
            className={`flex min-h-[260px] flex-col rounded-2xl border p-5 backdrop-blur-md transition-colors ${
              speakingLabelA
                ? 'border-[#D93829]/45 bg-[#D93829]/[0.04] ring-1 ring-[#D93829]/15'
                : 'border-neutral-200/70 bg-white/60'
            }`}
          >
            <div className="flex items-center justify-between gap-2 border-b border-neutral-200/70 pb-3.5">
              <div>
                <h2 className="text-lg font-bold text-[#111111]">{getLangLabel(langA)}</h2>
                <p className="text-xs text-neutral-500">
                  {speakingLabelA ? 'Active speaker input' : 'Translated output captions'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleSwitchDirection('A_TO_B')}
                aria-pressed={speakingLabelA}
                className={`rounded-full px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  speakingLabelA
                    ? 'bg-[#D93829] text-white shadow-sm'
                    : 'border border-neutral-200 bg-white text-[#111111] hover:bg-neutral-50'
                }`}
              >
                Speak {getLangLabel(langA)}
              </button>
            </div>

            <div className="mt-4 flex-1 space-y-3 overflow-y-auto text-sm leading-relaxed">
              {entries.length === 0 && !liveSourceText && !liveTargetText && (
                <p className="text-neutral-500">
                  {speakingLabelA
                    ? `Spoken ${getLangLabel(langA)} phrases will appear here in real time once you start the interpreter.`
                    : `Translations into ${getLangLabel(langA)} will appear here alongside spoken audio.`}
                </p>
              )}

              {entries.map((entry) => {
                const text =
                  entry.direction === 'A_TO_B' ? entry.sourceText : entry.translatedText;
                return (
                  <div key={`a-${entry.id}`} className="border-b border-neutral-200/60 pb-2.5 last:border-0">
                    <div className="flex items-center justify-between text-xs text-neutral-400 tabular-nums">
                      <span>{entry.direction === 'A_TO_B' ? 'Spoken' : 'Translated'}</span>
                      <span>{entry.timestamp}</span>
                    </div>
                    <p className="mt-1 text-[#111111]">{text}</p>
                  </div>
                );
              })}

              {(liveSourceText || liveTargetText) && (
                <div className="rounded-xl bg-white p-3 text-[#111111] border border-neutral-200">
                  <span className="text-xs font-semibold text-[#D93829]">Live · </span>
                  <span>{speakingLabelA ? liveSourceText : liveTargetText}</span>
                </div>
              )}
            </div>
          </div>

          <div
            data-testid="caption-pane-b"
            className={`flex min-h-[260px] flex-col rounded-2xl border p-5 backdrop-blur-md transition-colors ${
              !speakingLabelA
                ? 'border-[#D93829]/45 bg-[#D93829]/[0.04] ring-1 ring-[#D93829]/15'
                : 'border-neutral-200/70 bg-white/60'
            }`}
          >
            <div className="flex items-center justify-between gap-2 border-b border-neutral-200/70 pb-3.5">
              <div>
                <h2 className="text-lg font-bold text-[#111111]">{getLangLabel(langB)}</h2>
                <p className="text-xs text-neutral-500">
                  {!speakingLabelA ? 'Active speaker input' : 'Translated output captions'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleSwitchDirection('B_TO_A')}
                aria-pressed={!speakingLabelA}
                className={`rounded-full px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  !speakingLabelA
                    ? 'bg-[#D93829] text-white shadow-sm'
                    : 'border border-neutral-200 bg-white text-[#111111] hover:bg-neutral-50'
                }`}
              >
                Speak {getLangLabel(langB)}
              </button>
            </div>

            <div className="mt-4 flex-1 space-y-3 overflow-y-auto text-sm leading-relaxed">
              {entries.length === 0 && !liveSourceText && !liveTargetText && (
                <p className="text-neutral-500">
                  {!speakingLabelA
                    ? `Spoken ${getLangLabel(langB)} phrases will appear here in real time once you start the interpreter.`
                    : `Translations into ${getLangLabel(langB)} will appear here alongside spoken audio.`}
                </p>
              )}

              {entries.map((entry) => {
                const text =
                  entry.direction === 'A_TO_B' ? entry.translatedText : entry.sourceText;
                return (
                  <div key={`b-${entry.id}`} className="border-b border-neutral-200/60 pb-2.5 last:border-0">
                    <div className="flex items-center justify-between text-xs text-neutral-400 tabular-nums">
                      <span>{entry.direction === 'B_TO_A' ? 'Spoken' : 'Translated'}</span>
                      <span>{entry.timestamp}</span>
                    </div>
                    <p className="mt-1 text-[#111111]">{text}</p>
                  </div>
                );
              })}

              {(liveSourceText || liveTargetText) && (
                <div className="rounded-xl bg-white p-3 text-[#111111] border border-neutral-200">
                  <span className="text-xs font-semibold text-[#D93829]">Live · </span>
                  <span>{!speakingLabelA ? liveSourceText : liveTargetText}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Action bar including PDF & TXT transcript export */}
        <div className="mt-6 flex flex-col gap-4 border-t border-neutral-200/70 pt-5 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {isRunning ? (
              <button
                type="button"
                onClick={() => void stopSession()}
                className="inline-flex items-center gap-2 rounded-full bg-[#111111] px-5 py-2.5 text-sm font-semibold text-white hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0"
              >
                <MicOff className="h-4 w-4" />
                Stop session
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void startSession(activeDirection)}
                className="inline-flex items-center gap-2 rounded-full bg-[#D93829] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_8px_22px_rgba(217,56,41,0.32)] hover:bg-[#BE2F22] transition-colors whitespace-nowrap shrink-0"
              >
                <Mic className="h-4 w-4" />
                Start live interpretation
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setMutedPlayback((m) => !m);
                if (!mutedPlayback) playerRef.current.stopAll();
              }}
              aria-label={mutedPlayback ? 'Unmute translated audio' : 'Mute translated audio'}
              className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-white/90 px-3.5 py-2.5 text-xs font-semibold text-[#111111] hover:bg-white transition-colors whitespace-nowrap shrink-0"
            >
              {mutedPlayback ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              {mutedPlayback ? 'Audio muted' : 'Audio on'}
            </button>

            <button
              type="button"
              disabled={entries.length === 0}
              onClick={() => void handleSaveLatestTurn()}
              className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-white/90 px-3.5 py-2.5 text-xs font-semibold text-[#111111] hover:bg-white disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              <Bookmark className="h-4 w-4" />
              Save turn
            </button>

            <button
              type="button"
              disabled={!hasTranscript}
              onClick={handleExportPdf}
              title={hasTranscript ? 'Download transcript as PDF' : 'Start a conversation to export transcript'}
              className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-[#111111] px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-[#D93829] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Export PDF
            </button>

            <button
              type="button"
              disabled={!hasTranscript}
              onClick={handleExportTxt}
              title={hasTranscript ? 'Download transcript as text file' : 'Start a conversation to export transcript'}
              className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-white/90 px-3.5 py-2.5 text-xs font-semibold text-[#111111] hover:bg-white disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              <FileText className="h-3.5 w-3.5" />
              Export TXT
            </button>

            <button
              type="button"
              disabled={!hasTranscript}
              onClick={() => {
                setEntries([]);
                liveSourceRef.current = '';
                liveTargetRef.current = '';
                setLiveSourceText('');
                setLiveTargetText('');
              }}
              className="rounded-full px-3 py-2.5 text-xs font-semibold text-neutral-500 hover:bg-neutral-100 hover:text-[#111111] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              Clear
            </button>
          </div>

          <div className="flex items-center gap-3 text-xs">
            {isRunning && (
              <div className="flex items-center gap-1.5" aria-label="Microphone input level">
                <div className="h-1.5 w-20 overflow-hidden rounded-full bg-neutral-200">
                  <div
                    className="h-full bg-[#D93829] transition-all duration-75"
                    style={{ width: `${Math.round(micLevel * 100)}%` }}
                  />
                </div>
              </div>
            )}
            <span
              role="status"
              className={
                status === 'error'
                  ? 'text-[#D93829] font-semibold'
                  : status === 'live'
                    ? 'text-emerald-700 font-semibold'
                    : 'text-neutral-500'
              }
            >
              {status === 'live' && 'Live · '}
              {status === 'error' && 'Error · '}
              {statusMessage}
            </span>
          </div>
        </div>
        {phraseFeedback && (
          <p className="mt-2.5 text-xs font-semibold text-emerald-700">{phraseFeedback}</p>
        )}
      </section>

      {/* Saved phrasebook + Lush Photography Events Cross-Link */}
      <div className="mt-10 grid grid-cols-1 gap-8 lg:grid-cols-[1.5fr_1fr] items-stretch">
        <section className="glass-light rounded-[2rem] p-6">
          <div className="flex items-baseline justify-between border-b border-neutral-200/70 pb-3">
            <h2 className="text-lg font-bold text-[#111111]">Saved travel phrases</h2>
            <span className="text-xs font-medium text-neutral-500 tabular-nums">
              {savedPhrases.length} saved
            </span>
          </div>

          {savedPhrases.length === 0 ? (
            <p className="mt-4 text-sm text-neutral-500 leading-relaxed">
              No saved phrases yet. Run a live translation turn and click Save turn to store useful
              airport, hotel, or conference phrases in SQLite.
            </p>
          ) : (
            <ul className="divide-y divide-neutral-200/70">
              {savedPhrases.map((phrase) => (
                <li key={phrase.id} className="flex items-start justify-between gap-4 py-3.5">
                  <div className="min-w-0">
                    <p className="text-xs text-neutral-400">
                      {getLangLabel(phrase.sourceLang)} → {getLangLabel(phrase.targetLang)}
                    </p>
                    <p className="mt-1 text-sm text-[#111111]">{phrase.sourceText}</p>
                    <p className="mt-0.5 text-sm font-semibold text-[#D93829]">
                      {phrase.translatedText}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeletePhrase(phrase.id)}
                    aria-label={`Delete saved phrase ${phrase.sourceText}`}
                    className="rounded-full p-2 text-neutral-400 hover:bg-neutral-100 hover:text-[#D93829] transition-colors shrink-0"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="group relative overflow-hidden rounded-[2rem] bg-[#111111] p-6 text-white shadow-[0_18px_46px_rgba(17,17,17,0.18)] flex flex-col justify-end min-h-[240px]">
          <img
            src={EVENTS_PROMO_IMG}
            alt="Evening cultural festival courtyard with warm lantern bokeh"
            referrerPolicy="no-referrer"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.05]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/92 via-black/58 to-black/25"
          />
          <div className="relative z-10">
            <h2 className="font-display text-xl font-bold text-white">Explore Passlingo events</h2>
            <p className="mt-1.5 text-sm text-white/80 leading-relaxed">
              Book global summits and cultural nights with atomic reservations, perforated QR passes,
              and FIFO waitlists.
            </p>
            <div className="mt-5 space-y-2.5">
              <button
                type="button"
                onClick={() => onNavigateTab('events')}
                className="flex w-full items-center justify-between rounded-full bg-[#D93829] px-4 py-3 text-sm font-semibold text-white shadow-[0_8px_22px_rgba(217,56,41,0.38)] hover:bg-[#BE2F22] transition-colors"
              >
                <span>Browse global events</span>
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('lab')}
                className="flex w-full items-center justify-between rounded-full border border-white/25 bg-white/12 px-4 py-3 text-sm font-semibold text-white backdrop-blur-xl hover:bg-white/20 transition-colors"
              >
                <span>Open architecture lab</span>
                <ArrowRight className="h-4 w-4 text-white/80" />
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
