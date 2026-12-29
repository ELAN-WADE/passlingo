import type { Server } from 'node:http';
import { GoogleGenAI, LiveServerMessage, Modality } from '@google/genai';
import { WebSocketServer, type WebSocket } from 'ws';

// Dedicated module-scope v1beta client for Gemini Live API (gemini-4-live-translate).
const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const SUPPORTED_VOICES = new Set(['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir', 'Aoede']);
const SUPPORTED_LANG_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,4})?$/;

interface LiveClientMessage {
  type?: 'start' | 'switchTarget' | 'stop';
  targetLanguageCode?: string;
  sourceLanguageCode?: string;
  voiceName?: string;
  audio?: string;
}

export function attachLiveTranslateBridge(server: Server): void {
  const wss = new WebSocketServer({ server, path: '/live-translate' });

  wss.on('connection', (clientWs: WebSocket) => {
    let activeSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let activeTarget = '';
    let activeSource = '';
    let sessionChain = Promise.resolve();
    let closed = false;

    const sendJson = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === clientWs.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const closeActiveSession = async () => {
      if (!activeSession) return;
      const toClose = activeSession;
      activeSession = null;
      try {
        toClose.close();
      } catch {
        // ignore close race
      }
    };

    const connectSession = async (targetCode: string, sourceCode: string, voiceName?: string) => {
      if (!process.env.GEMINI_API_KEY) {
        sendJson({
          type: 'error',
          message: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
        });
        return;
      }

      if (!SUPPORTED_LANG_RE.test(targetCode)) {
        sendJson({ type: 'error', message: `Invalid target language code: ${targetCode}` });
        return;
      }

      await closeActiveSession();
      if (closed) return;

      activeTarget = targetCode;
      activeSource = sourceCode;

      const config: Parameters<typeof liveAi.live.connect>[0]['config'] = {
        responseModalities: [Modality.AUDIO],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        translationConfig: {
          targetLanguageCode: targetCode,
          echoTargetLanguage: false,
        },
      };

      if (voiceName && SUPPORTED_VOICES.has(voiceName)) {
        config.speechConfig = {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName },
          },
        };
      }

      try {
        const session = await liveAi.live.connect({
          model: 'gemini-4-live-translate',
          config,
          callbacks: {
            onmessage: (message: LiveServerMessage) => {
              const content = message.serverContent;
              if (!content) return;

              if (content.inputTranscription?.text) {
                sendJson({
                  type: 'inputTranscript',
                  text: content.inputTranscription.text,
                  sourceLanguageCode: activeSource,
                  targetLanguageCode: activeTarget,
                });
              }

              if (content.outputTranscription?.text) {
                sendJson({
                  type: 'outputTranscript',
                  text: content.outputTranscription.text,
                  sourceLanguageCode: activeSource,
                  targetLanguageCode: activeTarget,
                });
              }

              for (const part of content.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  sendJson({
                    type: 'audio',
                    audio: part.inlineData.data,
                  });
                }
              }

              if (content.interrupted) {
                sendJson({ type: 'interrupted' });
              }

              if (content.turnComplete) {
                sendJson({
                  type: 'turnComplete',
                  sourceLanguageCode: activeSource,
                  targetLanguageCode: activeTarget,
                });
              }
            },
            onerror: (err: unknown) => {
              const message =
                err instanceof Error ? err.message : 'Live translation session encountered an error.';
              sendJson({ type: 'error', message });
            },
            onclose: () => {
              if (!closed && activeSession === session) {
                activeSession = null;
                sendJson({ type: 'closed' });
              }
            },
          },
        });

        if (closed) {
          session.close();
          return;
        }
        activeSession = session;
        sendJson({
          type: 'ready',
          sourceLanguageCode: activeSource,
          targetLanguageCode: activeTarget,
        });
      } catch (err: unknown) {
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to open live translation stream with Gemini.';
        sendJson({ type: 'error', message });
      }
    };

    clientWs.on('message', (raw) => {
      let msg: LiveClientMessage;
      try {
        msg = JSON.parse(raw.toString()) as LiveClientMessage;
      } catch {
        sendJson({ type: 'error', message: 'Invalid WebSocket JSON frame.' });
        return;
      }

      if (msg.type === 'start' || msg.type === 'switchTarget') {
        const target = msg.targetLanguageCode ?? 'es';
        const source = msg.sourceLanguageCode ?? 'en';
        sessionChain = sessionChain.then(() => connectSession(target, source, msg.voiceName));
        return;
      }

      if (msg.type === 'stop') {
        sessionChain = sessionChain.then(() => closeActiveSession());
        return;
      }

      if (typeof msg.audio === 'string' && msg.audio.length > 0 && activeSession) {
        try {
          activeSession.sendRealtimeInput({
            audio: {
              data: msg.audio,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : 'Failed sending audio frame.';
          sendJson({ type: 'error', message });
        }
      }
    });

    clientWs.on('close', () => {
      closed = true;
      void closeActiveSession();
    });
  });
}
