'use client';

import { useEffect, useState } from 'react';
import { Mic, MicOff, Volume2, VolumeX } from 'lucide-react';

interface SpeechRecognitionAlternative {
  transcript: string;
}
interface SpeechRecognitionResult {
  0: SpeechRecognitionAlternative;
}
interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResult>;
}
interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechCtor = new () => SpeechRecognitionInstance;

export function VoiceControls({
  onTranscript,
  ttsEnabled,
  onToggleTts,
}: {
  onTranscript: (text: string) => void;
  ttsEnabled: boolean;
  onToggleTts: () => void;
}) {
  const [supported, setSupported] = useState(false);
  const [ttsSupported, setTtsSupported] = useState(false);
  const [listening, setListening] = useState(false);

  useEffect(() => {
    const win = window as unknown as {
      SpeechRecognition?: SpeechCtor;
      webkitSpeechRecognition?: SpeechCtor;
    };
    setSupported(Boolean(win.SpeechRecognition || win.webkitSpeechRecognition));
    setTtsSupported(typeof window !== 'undefined' && 'speechSynthesis' in window);
  }, []);

  function startListening() {
    const win = window as unknown as {
      SpeechRecognition?: SpeechCtor;
      webkitSpeechRecognition?: SpeechCtor;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) return;

    const rec = new Ctor();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;

    setListening(true);
    rec.onresult = (event) => {
      const text = event.results?.[0]?.[0]?.transcript;
      if (text) onTranscript(text);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  }

  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        disabled={!supported || listening}
        onClick={startListening}
        title={
          supported
            ? 'Voice ordering (en-IN / Hinglish speech-to-text)'
            : 'Voice input is not supported in this browser; use text input.'
        }
        className={`p-2 rounded-lg border text-xs transition ${
          !supported
            ? 'bg-stone-50 border-stone-200 text-stone-400 cursor-not-allowed'
            : listening
              ? 'bg-red-50 border-red-300 text-red-600 animate-pulse'
              : 'bg-white border-stone-200 text-stone-700 hover:bg-stone-50'
        }`}
      >
        {supported ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
      </button>

      {ttsSupported && (
        <button
          type="button"
          onClick={onToggleTts}
          title={ttsEnabled ? 'Disable spoken responses' : 'Enable spoken responses'}
          className={`p-2 rounded-lg border text-xs transition ${
            ttsEnabled
              ? 'bg-orange-50 border-orange-300 text-orange-700'
              : 'bg-white border-stone-200 text-stone-500 hover:bg-stone-50'
          }`}
        >
          {ttsEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
        </button>
      )}
    </div>
  );
}
