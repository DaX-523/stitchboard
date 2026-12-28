/** The public demo site. On Vercel it is on unless PUBLIC_SITE=0, so that forgetting the setting is the safe mistake. */
export const isPublic = () => (process.env.PUBLIC_SITE ? process.env.PUBLIC_SITE !== '0' : !!process.env.VERCEL);

/** Keys from this server are never used on the public site, whatever else is set. */
export const serverKeys = () => !isPublic() && process.env.ALLOW_SERVER_KEYS === '1';

/** The companies a visitor's key may be sent to. Mastra knows many more, and some of them read other settings of the server. */
export const PUBLIC_PROVIDERS = ['openrouter', 'google', 'openai', 'anthropic', 'groq'];

/** Longest text one block may take in or hand on. Without this, a few text blocks that repeat {{input}} could fill the memory. */
export const maxText = () => (isPublic() ? 20_000 : 200_000);

/** Longest one request may work. A slow model would otherwise hold a server for minutes. */
export const maxSeconds = () => (isPublic() ? 60 : 280);

/** Most tests in one go. */
export const maxTests = () => (isPublic() ? 10 : 20);

export const KEEP_HOURS = 24;
