/**
 * Free tools for making a piece's pictures and video by hand (the Manual tab). Every link was opened before it was
 * added; the free plans were checked on 22 October 2026 and change often, so each note says what the free plan gives
 * and any catch that matters to a business (watermarks, public pictures, business use).
 */
export const TOOLS_CHECKED = 'October 2026';

export const MANUAL_TOOLS = {
  picture: [
    { name: 'Google Gemini', url: 'https://gemini.google.com/app', free: 'Free', note: 'Strong with people, pets and short headlines' },
    { name: 'ChatGPT', url: 'https://chatgpt.com/', free: 'Free, a few a day', note: 'Good at spelling the headline right' },
    { name: 'Ideogram', url: 'https://ideogram.ai/', free: 'Free, about 10 a day', note: 'Best at posters and lettering; free pictures are public' },
    { name: 'Microsoft Designer', url: 'https://designer.microsoft.com/image-creator', free: 'Free with a Microsoft account', note: 'Quick; slower once the daily boosts are used' },
    { name: 'Leonardo AI', url: 'https://app.leonardo.ai/', free: 'Free daily credits', note: 'Many photo and illustration styles' },
    { name: 'Adobe Firefly', url: 'https://firefly.adobe.com/', free: 'Free monthly credits', note: 'Made to be safe for business use' },
    { name: 'Canva', url: 'https://www.canva.com/ai-image-generator/', free: 'Free plan', note: 'You can also add your own text and logo there' },
  ],
  clip: [
    { name: 'Google Flow', url: 'https://labs.google/fx/tools/flow', free: 'Free daily credits', note: 'Best quality (Veo); a few short clips a day, with a watermark' },
    { name: 'Pika', url: 'https://pika.art/', free: 'Free, 80 credits a month', note: 'Free clips may be used for business' },
    { name: 'Kling', url: 'https://kling.ai/app/', free: 'Free daily credits', note: 'Very realistic; check its plan before using free clips for business' },
    { name: 'Hailuo', url: 'https://hailuoai.video/', free: 'Free trial credits', note: 'Smooth, natural motion' },
  ],
  finish: [
    { name: 'CapCut', url: 'https://www.capcut.com/', free: 'Free', note: 'Join the clips, add the voiceover, captions and music from its library' },
    { name: 'Canva video', url: 'https://www.canva.com/video-editor/', free: 'Free plan', note: 'Join the clips with your brand fonts and logo' },
  ],
};
