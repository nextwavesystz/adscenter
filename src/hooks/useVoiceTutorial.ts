import { useCallback, useEffect, useRef, useState } from 'react';
import { unlockAudio } from '../utils/sound';

export interface VoiceCue<TTarget extends string = string> {
  atSeconds: number;
  target: TTarget | null;
  label: string;
}

export interface VoiceTutorialScript<TTarget extends string = string> {
  id: string;
  title: string;
  speechText: string;
  audioUrl?: string;
  cues?: VoiceCue<TTarget>[];
}

export type VoiceTutorialStatus =
  | 'idle'
  | 'loading'
  | 'playing'
  | 'needs-tap'
  | 'paused'
  | 'error';

const voiceBlobCache = new Map<string, string>();
const inFlightVoiceRequests = new Map<string, Promise<string>>();

export async function loadVoiceTutorialUrl(script: {
  id: string;
  speechText: string;
  audioUrl?: string;
}): Promise<string> {
  const cached = voiceBlobCache.get(script.id);
  if (cached) return cached;

  const existing = inFlightVoiceRequests.get(script.id);
  if (existing) return existing;

  const promise = (async () => {
    if (script.audioUrl) {
      try {
        const staticRes = await fetch(script.audioUrl);
        const contentType = staticRes.headers.get('content-type') || '';
        if (staticRes.ok && contentType.includes('audio')) {
          const blob = await staticRes.blob();
          if (blob.size > 1000) {
            const objectUrl = URL.createObjectURL(blob);
            voiceBlobCache.set(script.id, objectUrl);
            return objectUrl;
          }
        }
      } catch {
        // Fall back to Gemini TTS endpoint
      }
    }

    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: script.speechText }),
    });

    if (!res.ok) {
      let message = 'Imeshindikana kupakia sauti ya mwongozo.';
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody?.error) message = errBody.error;
      } catch {
        // Ignore parse error
      }
      throw new Error(message);
    }

    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    voiceBlobCache.set(script.id, objectUrl);
    return objectUrl;
  })();

  inFlightVoiceRequests.set(script.id, promise);
  try {
    return await promise;
  } finally {
    inFlightVoiceRequests.delete(script.id);
  }
}

function matchCueForTime<TTarget extends string>(
  cues: VoiceCue<TTarget>[] | undefined,
  seconds: number,
): VoiceCue<TTarget> | null {
  if (!cues || cues.length === 0) return null;
  let matched = cues[0];
  for (let i = 0; i < cues.length; i += 1) {
    if (seconds >= cues[i].atSeconds) {
      matched = cues[i];
    }
  }
  return matched;
}

export function useVoiceTutorial<TTarget extends string = string>() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playTokenRef = useRef(0);
  const activeScriptRef = useRef<VoiceTutorialScript<TTarget> | null>(null);
  const synthTimersRef = useRef<number[]>([]);

  const [isOpen, setIsOpen] = useState(false);
  const [status, setStatus] = useState<VoiceTutorialStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [activeCue, setActiveCue] = useState<VoiceCue<TTarget> | null>(null);
  const [activeScriptId, setActiveScriptId] = useState<string | null>(null);

  const clearSynthFallback = useCallback(() => {
    synthTimersRef.current.forEach((id) => window.clearTimeout(id));
    synthTimersRef.current = [];
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore speech synthesis cancel error
      }
    }
  }, []);

  const speakBrowserFallback = useCallback(
    (script: VoiceTutorialScript<TTarget>, token: number): boolean => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        return false;
      }
      try {
        clearSynthFallback();
        const clean = script.speechText
          .replace(/<breath>/gi, ', ')
          .replace(/\s{2,}/g, ' ')
          .trim();
        const utterance = new SpeechSynthesisUtterance(clean);
        utterance.lang = 'sw-TZ';
        utterance.rate = 0.94;
        const voices = window.speechSynthesis.getVoices();
        const swVoice =
          voices.find((v) => v.lang.toLowerCase().startsWith('sw')) ||
          voices.find((v) => /female|samantha|victoria|zira|karen/i.test(v.name));
        if (swVoice) utterance.voice = swVoice;

        utterance.onend = () => {
          if (token !== playTokenRef.current) return;
          clearSynthFallback();
          setActiveCue(null);
          setStatus('paused');
        };
        utterance.onerror = () => {
          if (token !== playTokenRef.current) return;
          clearSynthFallback();
          setActiveCue(null);
          setStatus('error');
        };

        if (script.cues && script.cues.length > 0) {
          setActiveCue(script.cues[0]);
          script.cues.slice(1).forEach((cue) => {
            const tId = window.setTimeout(() => {
              if (token !== playTokenRef.current) return;
              setActiveCue(cue);
            }, Math.round(cue.atSeconds * 1000));
            synthTimersRef.current.push(tId);
          });
        }

        window.speechSynthesis.speak(utterance);
        setError(null);
        setStatus('playing');
        return true;
      } catch {
        return false;
      }
    },
    [clearSynthFallback],
  );

  const stop = useCallback(() => {
    playTokenRef.current += 1;
    clearSynthFallback();
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.ontimeupdate = null;
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
    }
    setActiveCue(null);
    setStatus('idle');
  }, [clearSynthFallback]);

  const close = useCallback(() => {
    stop();
    setIsOpen(false);
    setError(null);
    activeScriptRef.current = null;
    setActiveScriptId(null);
  }, [stop]);

  const attachSync = useCallback(
    (
      audio: HTMLAudioElement,
      script: VoiceTutorialScript<TTarget>,
      token: number,
      allowApiFallback: boolean,
    ) => {
      audio.ontimeupdate = () => {
        if (token !== playTokenRef.current) return;
        const cue = matchCueForTime(script.cues, audio.currentTime);
        setActiveCue((prev) =>
          prev?.target === cue?.target && prev?.label === cue?.label ? prev : cue,
        );
      };

      audio.onended = () => {
        if (token === playTokenRef.current) {
          setActiveCue(null);
          setStatus('paused');
        }
      };

      audio.onerror = async () => {
        if (token !== playTokenRef.current) return;
        if (allowApiFallback) {
          try {
            const url = await loadVoiceTutorialUrl({
              id: script.id,
              speechText: script.speechText,
            });
            if (token !== playTokenRef.current) return;
            audio.src = url;
            attachSync(audio, script, token, false);
            await audio.play();
            if (token === playTokenRef.current) setStatus('playing');
            return;
          } catch (err) {
            if (token !== playTokenRef.current) return;
            if (speakBrowserFallback(script, token)) return;
            const msg = err instanceof Error ? err.message : 'Sauti imeshindwa kucheza.';
            setActiveCue(null);
            setStatus('error');
            setError(msg);
            return;
          }
        }
        if (speakBrowserFallback(script, token)) return;
        setActiveCue(null);
        setStatus('error');
        setError('Sauti imeshindwa kucheza. Jaribu tena.');
      };
    },
    [speakBrowserFallback],
  );

  const play = useCallback(
    async (script: VoiceTutorialScript<TTarget>) => {
      unlockAudio();
      stop();
      const token = playTokenRef.current;
      activeScriptRef.current = script;
      setActiveScriptId(script.id);
      setIsOpen(true);
      setError(null);
      setActiveCue(script.cues?.[0] ?? null);

      const audio = audioRef.current;
      if (!audio) return;

      const cached = voiceBlobCache.get(script.id);
      const immediateSrc = cached || script.audioUrl;

      if (immediateSrc) {
        if (audio.getAttribute('src') !== immediateSrc) {
          audio.src = immediateSrc;
        }
        audio.currentTime = 0;
        attachSync(audio, script, token, !cached);
        setStatus('loading');

        try {
          const playPromise = audio.play();
          if (playPromise !== undefined) {
            await playPromise;
          }
          if (token === playTokenRef.current) {
            setStatus('playing');
          }
        } catch (err) {
          if (token !== playTokenRef.current) return;
          if (err instanceof DOMException && err.name === 'NotAllowedError') {
            setStatus('needs-tap');
            return;
          }
          if (speakBrowserFallback(script, token)) return;
          const msg = err instanceof Error ? err.message : 'Sauti imeshindwa kucheza.';
          setStatus('error');
          setError(msg);
        }
        return;
      }

      setStatus('loading');
      try {
        const src = await loadVoiceTutorialUrl(script);
        if (token !== playTokenRef.current) return;

        if (audio.getAttribute('src') !== src) {
          audio.src = src;
        }
        audio.currentTime = 0;
        attachSync(audio, script, token, false);

        const playPromise = audio.play();
        if (playPromise !== undefined) {
          await playPromise;
        }
        if (token === playTokenRef.current) {
          setStatus('playing');
        }
      } catch (err) {
        if (token !== playTokenRef.current) return;
        if (err instanceof DOMException && err.name === 'NotAllowedError') {
          setStatus('needs-tap');
          return;
        }
        if (speakBrowserFallback(script, token)) return;
        const msg = err instanceof Error ? err.message : 'Sauti imeshindwa kucheza.';
        setStatus('error');
        setError(msg);
      }
    },
    [attachSync, speakBrowserFallback, stop],
  );

  const toggle = useCallback(
    (script: VoiceTutorialScript<TTarget>) => {
      if (isOpen && activeScriptId === script.id && (status === 'playing' || status === 'loading')) {
        stop();
        setStatus('paused');
        return;
      }
      void play(script);
    },
    [activeScriptId, isOpen, play, status, stop],
  );

  const replayCurrent = useCallback(() => {
    const current = activeScriptRef.current;
    if (current) {
      void play(current);
    }
  }, [play]);

  useEffect(() => {
    if (status !== 'needs-tap') return;

    let started = false;
    const handleGesture = () => {
      if (started) return;
      unlockAudio();
      const audio = audioRef.current;
      if (!audio) return;
      audio
        .play()
        .then(() => {
          started = true;
          cleanup();
          setStatus('playing');
        })
        .catch(() => {
          // Wait for next interaction in tap sequence
        });
    };

    const cleanup = () => {
      window.removeEventListener('pointerup', handleGesture, { capture: true });
      window.removeEventListener('touchend', handleGesture, { capture: true });
      window.removeEventListener('click', handleGesture, { capture: true });
      window.removeEventListener('keydown', handleGesture, { capture: true });
    };

    window.addEventListener('pointerup', handleGesture, { capture: true });
    window.addEventListener('touchend', handleGesture, { capture: true, passive: true });
    window.addEventListener('click', handleGesture, { capture: true });
    window.addEventListener('keydown', handleGesture, { capture: true });

    return cleanup;
  }, [status]);

  useEffect(() => {
    return () => {
      playTokenRef.current += 1;
      clearSynthFallback();
      if (audioRef.current) {
        audioRef.current.pause();
      }
    };
  }, [clearSynthFallback]);

  return {
    audioRef,
    isOpen,
    status,
    error,
    activeCue,
    activeScriptId,
    play,
    stop,
    close,
    toggle,
    replayCurrent,
  };
}
