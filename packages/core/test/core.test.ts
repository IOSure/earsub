import { describe, expect, it } from 'vitest';
import {
  base64ToBytes,
  buildAnthropicRequest,
  buildDatedFilenameBase,
  buildGeminiLiveTranslateSetupMessage,
  buildGeminiLiveTranslateWsUrl,
  buildGeminiTtsRequest,
  buildVolcengineCloneUploadRequest,
  buildVolcengineFlashAsrRequest,
  buildVolcengineTts30Request,
  buildVolcengineV1Request,
  buildVolcengineV3Request,
  bytesToBase64,
  cleanTitleSlug,
  computeAdaptivePlaybackRate,
  DEFAULT_SETTINGS,
  detectDefaultTargetLanguage,
  detectVolcengineLanguageCode,
  diagnoseError,
  EDGE_TTS_VOICES,
  estimateGeminiLiveTranslateCost,
  estimateUsageCost,
  executeResilientBatchTranslation,
  extractGeminiAudioFromResponse,
  generateSecMsGec,
  isChatAudioModel,
  isVolcengineTts30,
  LLM_PRESETS,
  mapTargetLanguageToGeminiLiveCode,
  mergeSubtitleCues,
  TARGET_LANGUAGES,
  parseBatchTranslationOutput,
  parseBilibiliJson,
  parseOpenAiVerboseJson,
  parseVolcengineFlashAsrResponse,
  parseVolcengineTts30ResponseText,
  parseVolcengineV3ResponseText,
  parseVttOrSrt,
  parseYouTubeJson3,
  parseYouTubeXml,
  resolveGeminiLiveApiKey,
} from '../src/index.js';

describe('@earsub/core subtitle parser & merger', () => {
  it('parses WebVTT and removes rolling duplicates & noise tags', () => {
    const vtt = `WEBVTT

00:00:01.000 --> 00:00:03.000
[Music] Hello everyone,

00:00:03.000 --> 00:00:05.500
Hello everyone, welcome back to the show.

00:00:06.000 --> 00:00:08.500
Today we build <i>EarSub</i>!
`;
    const cues = parseVttOrSrt(vtt);
    expect(cues).toHaveLength(3);
    expect(cues[0].text).toBe('Hello everyone,');
    expect(cues[1].text).toBe('welcome back to the show.');
    expect(cues[2].text).toBe('Today we build EarSub!');
  });

  it('parses YouTube JSON3, YouTube XML, and Bilibili JSON', () => {
    const ytJson = parseYouTubeJson3({
      events: [
        { tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'Hi ' }, { utf8: 'there.' }] },
      ],
    });
    expect(ytJson).toEqual([{ start: 1, end: 3, text: 'Hi there.' }]);

    const ytXml = parseYouTubeXml(
      '<transcript><text start="2.5" dur="1.5">AI &amp; Dubbing</text></transcript>',
    );
    expect(ytXml).toEqual([{ start: 2.5, end: 4, text: 'AI & Dubbing' }]);

    const ytSrv3 = parseYouTubeXml(
      '<timedtext format="3"><body><p t="1500" d="2200"><s>Hello </s><s>srv3!</s></p></body></timedtext>',
    );
    expect(ytSrv3).toEqual([{ start: 1.5, end: 3.7, text: 'Hello srv3!' }]);

    const bili = parseBilibiliJson({
      body: [{ from: 0.5, to: 3.2, content: '欢迎来到B站' }],
    });
    expect(bili).toEqual([{ start: 0.5, end: 3.2, text: '欢迎来到B站' }]);
  });

  it('merges fragmented cues into natural spoken segments and respects pauses', () => {
    const cues = [
      { start: 0, end: 1.5, text: 'In this video' },
      { start: 1.5, end: 3.0, text: 'we are going to explore' },
      { start: 3.0, end: 4.8, text: 'how voice synthesis works.' },
      { start: 7.0, end: 9.0, text: 'First, let us check the audio pipeline.' },
    ];
    const merged = mergeSubtitleCues(cues);
    expect(merged).toHaveLength(2);
    expect(merged[0].sourceText).toBe(
      'In this video we are going to explore how voice synthesis works.',
    );
    expect(merged[0].start).toBe(0);
    expect(merged[0].end).toBe(4.8);
    expect(merged[1].sourceText).toBe('First, let us check the audio pipeline.');
  });

  it('computes adaptive playback rate within safe bounds', () => {
    // Fits comfortably at 1.0x
    expect(
      computeAdaptivePlaybackRate({
        audioDurationSec: 3.5,
        segmentStartSec: 0,
        segmentEndSec: 4,
        nextSegmentStartSec: 5,
      }),
    ).toBe(1);

    // Slightly overflows -> smooth micro-speedup
    const rate = computeAdaptivePlaybackRate({
      audioDurationSec: 5.5,
      segmentStartSec: 0,
      segmentEndSec: 4,
      nextSegmentStartSec: 4.5,
      maxAdaptiveSpeed: 1.45,
    });
    expect(rate).toBeGreaterThan(1.1);
    expect(rate).toBeLessThanOrEqual(1.45);

    // Huge overflow -> clamped to maxAdaptiveSpeed
    expect(
      computeAdaptivePlaybackRate({
        audioDurationSec: 12,
        segmentStartSec: 0,
        segmentEndSec: 3,
        nextSegmentStartSec: 3.1,
        maxAdaptiveSpeed: 1.45,
      }),
    ).toBe(1.45);
  });
});

describe('@earsub/core translator & TTS builders', () => {
  it('parses strict JSON, indexed items, fenced JSON, numbered fallback, and auto-splits mismatched batches', async () => {
    expect(parseBatchTranslationOutput('{"translations":["你好","世界"]}', 2)).toEqual([
      '你好',
      '世界',
    ]);
    expect(
      parseBatchTranslationOutput('{"items":[{"id":0,"text":"第一句"},{"id":1,"text":"第二句"}]}', 2),
    ).toEqual(['第一句', '第二句']);
    expect(
      parseBatchTranslationOutput('```json\n{"translations":["第一句","第二句"]}\n```', 2),
    ).toEqual(['第一句', '第二句']);
    expect(parseBatchTranslationOutput('1. 第一句\n2. 第二句', 2)).toEqual([
      '第一句',
      '第二句',
    ]);

    // Simulate an LLM merging 4 items into 3 on first call, then succeeding on split calls
    let calls = 0;
    const recovered = await executeResilientBatchTranslation({
      texts: ['A', 'B', 'C', 'D'],
      callOnce: async (sub) => {
        calls++;
        if (sub.length === 4) {
          return '{"translations":["甲","乙丙","丁"]}'; // Mismatched 3 vs 4
        }
        return JSON.stringify({
          items: sub.map((t, i) => ({ id: i, text: `译:${t}` })),
        });
      },
    });
    expect(calls).toBe(3); // 1 failed full call + 2 clean split calls
    expect(recovered).toEqual(['译:A', '译:B', '译:C', '译:D']);
  });

  it('builds valid Volcengine V1 & V3 requests and assembles V3 NDJSON chunks', () => {
    const v1 = buildVolcengineV1Request('测试语音', {
      ...DEFAULT_SETTINGS.volcengine,
      apiVersion: 'v1',
      appId: 'app-123',
      accessToken: 'tok-abc',
      cluster: 'volcano_tts',
      voiceType: 'BV001_streaming',
    });
    expect(v1.headers.Authorization).toBe('Bearer;tok-abc');
    expect(v1.body.app.appid).toBe('app-123');
    expect(v1.body.audio.voice_type).toBe('BV001_streaming');

    const v3ApiKey = buildVolcengineV3Request('测试大模型语音', {
      ...DEFAULT_SETTINGS.volcengine,
      apiVersion: 'v3',
      v3AuthMode: 'api-key',
      apiKey: 'key-xyz',
      resourceId: 'seed-tts-2.0',
      voiceType: 'zh_female_vv_uranus_bigtts',
    });
    expect(v3ApiKey.headers['X-Api-Key']).toBe('key-xyz');
    expect(v3ApiKey.headers['X-Api-Resource-Id']).toBe('seed-tts-2.0');
    expect(v3ApiKey.body.req_params.speaker).toBe('zh_female_vv_uranus_bigtts');

    const chunk1 = bytesToBase64(new Uint8Array([1, 2, 3]));
    const chunk2 = bytesToBase64(new Uint8Array([4, 5]));
    const ndjson = [
      JSON.stringify({ code: 0, data: chunk1 }),
      JSON.stringify({ code: 0, data: chunk2 }),
      JSON.stringify({ code: 20000000, message: 'OK', data: null }),
    ].join('\n');
    const mergedBytes = parseVolcengineV3ResponseText(ndjson);
    expect(Array.from(mergedBytes)).toEqual([1, 2, 3, 4, 5]);
    expect(Array.from(base64ToBytes(bytesToBase64(mergedBytes)))).toEqual([1, 2, 3, 4, 5]);

    // Doubao Seed TTS 3.0 (voice.cn-beijing.volces.com streaming JSONL)
    expect(isVolcengineTts30(DEFAULT_SETTINGS.volcengine)).toBe(true);
    expect(
      isVolcengineTts30({
        ...DEFAULT_SETTINGS.volcengine,
        resourceId: 'seed-tts-2.0',
        voiceType: 'zh_female_vv_uranus_bigtts',
      }),
    ).toBe(false);
    expect(
      isVolcengineTts30({
        ...DEFAULT_SETTINGS.volcengine,
        resourceId: 'seed-icl-2.0',
        customVoiceType: 'S_demo12345',
      }),
    ).toBe(false);

    const tts30 = buildVolcengineTts30Request(
      '你好，豆包 3.0 测试',
      {
        ...DEFAULT_SETTINGS.volcengine,
        apiKey: 'volc-30-key',
        resourceId: 'doubao-seed-tts-3.0',
        voiceType: 'multi_male_shenyeboke_v3_uranus_bigtts',
      },
      'zh-CN',
    );
    expect(tts30.url).toBe(
      'https://voice.cn-beijing.volces.com/api/v3/text-to-speech/multi_male_shenyeboke_v3_uranus_bigtts/streaming',
    );
    expect(tts30.headers['X-Api-Key']).toBe('volc-30-key');
    expect(tts30.body.model_id).toBe('doubao-seed-tts-3.0');
    expect(tts30.body.language_code).toBe('zh');
    expect(tts30.body.output_format.sample_rate).toBe(24000);

    const jsonl30 = [
      JSON.stringify({ event: 'ready', session_id: 'sess-1' }),
      JSON.stringify({ event: 'audio', audio: chunk1 }),
      JSON.stringify({ event: 'audio', audio: chunk2 }),
      JSON.stringify({ event: 'final', is_final: true, reason: 'TTS_STREAM_FINAL_REASON_CLOSED' }),
    ].join('\n');
    expect(Array.from(parseVolcengineTts30ResponseText(jsonl30))).toEqual([1, 2, 3, 4, 5]);
    expect(() =>
      parseVolcengineTts30ResponseText(
        JSON.stringify({ event: 'error', error: { code: 'invalid_parameters', message: 'bad lang' } }),
      ),
    ).toThrow(/invalid_parameters/);
  });

  it('generates deterministic Sec-MS-GEC v2 token (16-hex CS64 + 64-hex SHA256)', async () => {
    const tokenA = await generateSecMsGec(1700000100);
    const tokenB = await generateSecMsGec(1700000250); // Same 300s window (1700000100..1700000399)
    const tokenC = await generateSecMsGec(1700000400); // Next 300s window
    expect(tokenA).toMatch(/^[0-9A-F]{16}-[0-9A-F]{64}$/);
    expect(tokenA).toBe(tokenB);
    expect(tokenA).not.toBe(tokenC);
  });

  it('builds native Anthropic Claude request and verifies latest budget defaults', () => {
    expect(DEFAULT_SETTINGS.playback.showLiveCaption).toBe(true);
    expect(DEFAULT_SETTINGS.llm.model).toBe('gpt-6-luna');

    const presetIds = LLM_PRESETS.map((p) => p.id);
    expect(presetIds).toEqual(['openai', 'claude', 'gemini', 'deepseek', 'qwen', 'custom']);

    const req = buildAnthropicRequest({
      texts: ['Hello world'],
      durationsSec: [2.4],
      targetLanguage: 'zh-CN',
      config: {
        ...DEFAULT_SETTINGS.llm,
        presetId: 'claude',
        protocol: 'anthropic',
        baseUrl: 'https://api.anthropic.com/v1',
        apiKey: 'sk-ant-test',
        model: 'claude-haiku-5-5',
      },
    });
    expect(req.url).toBe('https://api.anthropic.com/v1/messages');
    expect(req.headers['x-api-key']).toBe('sk-ant-test');
    expect(req.headers['anthropic-version']).toBe('2023-06-01');
    expect(req.body.model).toBe('claude-haiku-5-5');
    expect('temperature' in req.body).toBe(false);
    expect(req.body.messages[0].content).toContain('"durationSec":2.4');
  });

  it('parses OpenAI ASR verbose JSON and builds/parses Volcengine Flash ASR', () => {
    const oaiCues = parseOpenAiVerboseJson(
      {
        language: 'en',
        segments: [
          { start: 0.5, end: 3.1, text: 'Welcome to EarSub Studio.' },
          { start: 3.2, end: 6.0, text: 'Now with offline ASR.' },
        ],
      },
      600,
    );
    expect(oaiCues).toEqual([
      { start: 600.5, end: 603.1, text: 'Welcome to EarSub Studio.' },
      { start: 603.2, end: 606, text: 'Now with offline ASR.' },
    ]);

    const volcReq = buildVolcengineFlashAsrRequest({
      audioBytes: new Uint8Array([10, 20, 30]),
      config: {
        authMode: 'api-key',
        apiKey: 'volc-asr-key',
        appId: '',
        accessToken: '',
        resourceId: 'volc.bigasr.auc_turbo',
      },
    });
    expect(volcReq.headers['X-Api-Key']).toBe('volc-asr-key');
    expect(volcReq.headers['X-Api-Resource-Id']).toBe('volc.bigasr.auc_turbo');
    expect(volcReq.headers['X-Api-Sequence']).toBe('-1');

    const volcCues = parseVolcengineFlashAsrResponse(
      {
        result: {
          utterances: [
            { start_time: 1200, end_time: 4500, text: 'Testing Doubao Flash ASR.' },
          ],
        },
      },
      300,
    );
    expect(volcCues).toEqual([
      { start: 301.2, end: 304.5, text: 'Testing Doubao Flash ASR.' },
    ]);

    const diag = diagnoseError('LLM HTTP 401: Incorrect API key provided: sk-secret1234567890');
    expect(diag.category).toBe('auth');
    expect(diag.fatalForBatch).toBe(true);
    expect(diag.rawSanitized).not.toContain('sk-secret1234567890');
    expect(diag.rawSanitized).toContain('sk-***');

    const clone20 = buildVolcengineCloneUploadRequest({
      audioBytes: new Uint8Array([1, 2, 3, 4]),
      audioFormat: 'wav',
      sampleText: 'Hello everyone, welcome back to the podcast.',
      config: {
        enabled: true,
        generation: 'icl-2.0',
        speakerId: 'S_demo12345',
        appId: 'app-999',
        accessToken: 'tok-999',
      },
    });
    expect(clone20.headers['Resource-Id']).toBe('seed-icl-2.0');
    expect(clone20.headers.Authorization).toBe('Bearer;tok-999');
    expect(clone20.body.model_type).toBe(4);
    expect(clone20.body.language).toBe(1);
    expect(clone20.ttsResourceId).toBe('seed-icl-2.0');
    expect(detectVolcengineLanguageCode('欢迎收听今天的科技播客')).toBe(0);

    const cost = estimateUsageCost({
      asrProvider: 'local-whisper',
      asrMinutes: 10,
      translatorMode: 'openai',
      llmModel: 'gpt-6-luna',
      llmInputTokens: 3000,
      llmOutputTokens: 2000,
      ttsMode: 'volcengine',
      ttsChars: 2000,
      cloneTrainCount: 1,
    });
    expect(cost.asrCostCny).toBe(0);
    expect(cost.llmCostCny).toBeGreaterThan(0);
    expect(cost.llmCostCny).toBeLessThan(0.05);
    expect(cost.ttsCostCny).toBeCloseTo(0.6, 2);
    expect(cost.cloneNoteZh).toContain('1 次');

    // Gemini 3.8 TTS request & audio extraction + OpenAI gpt-audio-mini detection
    expect(isChatAudioModel('gpt-audio-mini')).toBe(true);
    expect(isChatAudioModel('tts-1')).toBe(false);

    const gemReq = buildGeminiTtsRequest(
      '你好，测试 Gemini 3.8 语音',
      DEFAULT_SETTINGS.geminiTts,
      'AIza-demo',
    );
    expect(gemReq.url).toContain('/v1beta/interactions');
    expect(gemReq.headers['x-goog-api-key']).toBe('AIza-demo');
    expect(gemReq.body.model).toBe('gemini-3.8-flash-lite-tts');
    expect(gemReq.body.generation_config.speech_config[0].voice).toBe('Kore');

    const fakePcm = new Uint8Array([0, 1, 2, 3, 4, 5]);
    const extracted = extractGeminiAudioFromResponse({
      steps: [
        {
          type: 'model_output',
          content: [{ type: 'audio', mime_type: 'audio/l16;rate=24000', data: bytesToBase64(fakePcm) }],
        },
      ],
    });
    expect(extracted.mimeType).toBe('audio/wav');
    expect(extracted.audioBytes.byteLength).toBe(44 + fakePcm.byteLength);

    // Dated concise Chinese title formatting
    expect(cleanTitleSlug('标题：《不露脸AI做YouTube自动化月入百万！》')).toBe(
      '不露脸AI做YouTube自动化月入百万',
    );
    const dated = buildDatedFilenameBase(
      '不露脸AI做YouTube自动化复盘',
      new Date(2026, 11, 1),
    );
    expect(dated).toBe('2026-12-01 不露脸AI做YouTube自动化复盘');
    expect(buildDatedFilenameBase(dated, new Date(2026, 11, 1))).toBe(dated);

    // Local MLX clone cost must be ¥0
    const mlxCost = estimateUsageCost({
      asrProvider: 'soft-subtitles',
      asrMinutes: 0,
      translatorMode: 'openai',
      llmModel: 'gpt-6-luna',
      llmInputTokens: 1000,
      llmOutputTokens: 1000,
      ttsMode: 'volcengine',
      ttsChars: 2000,
      cloneTrainCount: 0,
      cloneProvider: 'local-mlx',
    });
    expect(mlxCost.ttsCostCny).toBe(0);
    expect(mlxCost.cloneNoteZh).toContain('MLX');
  });

  it('builds Gemini 4 Live Translate setup payload, resolves keys, and estimates linear audio cost', () => {
    expect(mapTargetLanguageToGeminiLiveCode('zh-CN')).toBe('zh-Hans');
    expect(mapTargetLanguageToGeminiLiveCode('en-US')).toBe('en');
    expect(mapTargetLanguageToGeminiLiveCode('ja-JP')).toBe('ja');

    // Key resolution priority: liveTranslate.apiKey > geminiTts.apiKey > gemini llm.apiKey
    const withLlmGemini = {
      ...structuredClone(DEFAULT_SETTINGS),
      llm: { ...DEFAULT_SETTINGS.llm, presetId: 'gemini', apiKey: 'AIza-llm' },
    };
    expect(resolveGeminiLiveApiKey(withLlmGemini)).toBe('AIza-llm');

    const withTtsGemini = {
      ...withLlmGemini,
      geminiTts: { ...DEFAULT_SETTINGS.geminiTts, apiKey: 'AIza-tts' },
    };
    expect(resolveGeminiLiveApiKey(withTtsGemini)).toBe('AIza-tts');

    const withOwnKey = {
      ...withTtsGemini,
      liveTranslate: { ...DEFAULT_SETTINGS.liveTranslate, apiKey: 'AIza-live' },
    };
    expect(resolveGeminiLiveApiKey(withOwnKey)).toBe('AIza-live');
    expect(buildGeminiLiveTranslateWsUrl('AIza-live')).toContain(
      'BidiGenerateContent?key=AIza-live',
    );

    // Clone mode omits speechConfig so model preserves speaker's voice
    const cloneSetup = buildGeminiLiveTranslateSetupMessage(DEFAULT_SETTINGS);
    expect(cloneSetup.setup.model).toBe('models/gemini-4-live-translate');
    expect(cloneSetup.setup.generationConfig.translationConfig.targetLanguageCode).toBe('zh-Hans');
    expect(cloneSetup.setup.generationConfig.speechConfig).toBeUndefined();
    expect(cloneSetup.setup.contextWindowCompression.slidingWindow).toEqual({});

    // Preset mode injects prebuiltVoiceConfig + resumption handle
    const presetSettings = {
      ...structuredClone(DEFAULT_SETTINGS),
      targetLanguage: 'ja-JP' as const,
      liveTranslate: {
        ...DEFAULT_SETTINGS.liveTranslate,
        voiceMode: 'preset' as const,
        presetVoice: 'zh-cn-techagent-1',
      },
    };
    const presetSetup = buildGeminiLiveTranslateSetupMessage(presetSettings, 'handle-abc');
    expect(presetSetup.setup.generationConfig.translationConfig.targetLanguageCode).toBe('ja');
    expect(
      presetSetup.setup.generationConfig.speechConfig?.voiceConfig.prebuiltVoiceConfig.voiceName,
    ).toBe('zh-cn-techagent-1');
    expect(presetSetup.setup.sessionResumption.handle).toBe('handle-abc');

    // Linear 1-minute cost: 1,500 in ($3.50/1M) + 1,500 out ($21.00/1M) = $0.03675 ≈ ¥0.2664
    const oneMinCost = estimateGeminiLiveTranslateCost(1500, 1500);
    expect(oneMinCost.usd).toBeCloseTo(0.03675, 4);
    expect(oneMinCost.cny).toBeCloseTo(0.2664, 3);

    // Global 15-language coverage & browser auto-detection
    expect(TARGET_LANGUAGES.length).toBeGreaterThanOrEqual(15);
    expect(detectDefaultTargetLanguage('en-GB')).toBe('en-US');
    expect(detectDefaultTargetLanguage('zh-CN')).toBe('zh-CN');
    expect(detectDefaultTargetLanguage('zh-TW')).toBe('zh-TW');
    expect(detectDefaultTargetLanguage('ja')).toBe('ja-JP');
    expect(detectDefaultTargetLanguage('pt-BR')).toBe('pt-BR');
    expect(detectDefaultTargetLanguage('es-MX')).toBe('es-ES');
    for (const lang of TARGET_LANGUAGES) {
      expect(mapTargetLanguageToGeminiLiveCode(lang.code).length).toBeGreaterThanOrEqual(2);
      expect(EDGE_TTS_VOICES.some((v) => v.id === lang.defaultEdgeVoice)).toBe(true);
    }
  });
});
