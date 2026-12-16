import { GoogleGenAI } from '@google/genai';
import type { IncomingMessage, ServerResponse } from 'http';

const TTS_MODEL = 'gemini-3.8-flash-tts';
const VOICE_NAME = 'Kore';
const VOICE_STYLE =
  'Soft, calm, warm, silky young Tanzanian female voice speaking fluent Swahili at a relaxed, unhurried, smooth pace. Gentle, poised, and trustworthy tone with subtle natural breaths and soothing comma pauses — never over-excited, rushed, or loud; effortlessly engaging so the listener feels relaxed and hooked.';

const audioCache = new Map<string, Buffer>();

type VercelRequest = IncomingMessage & {
  method?: string;
  body?: unknown;
};

type VercelResponse = ServerResponse & {
  status: (code: number) => VercelResponse;
  json: (payload: unknown) => void;
  send: (body: Buffer | string) => void;
};

async function readJsonBody(req: VercelRequest): Promise<{ text?: unknown }> {
  if (typeof req.body === 'string') {
    const trimmed = req.body.trim();
    return trimmed ? (JSON.parse(trimmed) as { text?: unknown }) : {};
  }
  if (req.body && typeof req.body === 'object') {
    return req.body as { text?: unknown };
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? (JSON.parse(raw) as { text?: unknown }) : {};
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const rawText = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!rawText || rawText.length > 1500) {
      res.status(400).json({ error: 'Maandishi ya sauti si sahihi.' });
      return;
    }

    const cleanText = rawText
      .replace(/<breath>/gi, ',')
      .replace(/\s+,/g, ',')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (!cleanText) {
      res.status(400).json({ error: 'Maandishi ya sauti si sahihi.' });
      return;
    }

    const cacheKey = `${VOICE_NAME}:${cleanText}`;
    const cached = audioCache.get(cacheKey);
    if (cached) {
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.status(200).send(cached);
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(503).json({
        error: 'GEMINI_API_KEY haipo kwenye seva. Tafadhali iweke kwenye Settings > Secrets.',
      });
      return;
    }

    const ai = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const response = await ai.models.generateContent({
      model: TTS_MODEL,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: cleanText,
              speechMetadata: {
                style: VOICE_STYLE,
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: VOICE_NAME,
            },
          },
        },
      },
    });

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) {
      res.status(500).json({ error: 'Haikuweza kutengeneza sauti kutoka Gemini TTS.' });
      return;
    }

    const wavBuffer = Buffer.from(base64Audio, 'base64');
    audioCache.set(cacheKey, wavBuffer);

    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.status(200).send(wavBuffer);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Hitilafu ya kutengeneza sauti ya mwongozo.';
    res.status(500).json({ error: message });
  }
}
