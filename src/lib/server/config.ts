// Read env lazily via process.env so the same modules work inside SvelteKit,
// in tsx scripts (migrate/seed) and in vitest.

const env = (k: string) => process.env[k] ?? '';

// Vite sets import.meta.env.PROD in the production server bundle. Hosts such as
// Netlify Functions don't set NODE_ENV=production at runtime, so relying on
// NODE_ENV alone would run production in development mode (OTPs on screen,
// /dev/outbox open, insecure cookies). Scripts and tests have no Vite env.
const builtForProduction = (import.meta as { env?: { PROD?: boolean } }).env?.PROD === true;

export const MIN_SECRET_LENGTH = 32;
let warnedShortSecret = false;

export const config = {
	get isProd() {
		return process.env.NODE_ENV === 'production' || builtForProduction;
	},
	get appSecret(): string {
		const s = env('APP_SECRET');
		if (s && s !== 'change-me-to-a-long-random-string') {
			// Short secrets are guessable offline (finding N12). Warn rather than refuse,
			// so an existing deployment keeps running while the owner rotates it.
			if (s.length < MIN_SECRET_LENGTH && this.isProd && !warnedShortSecret) {
				warnedShortSecret = true;
				console.error(`[security] APP_SECRET is shorter than ${MIN_SECRET_LENGTH} characters. Rotate it: see README, "APP_SECRET rotation".`);
			}
			return s;
		}
		if (this.isProd) throw new Error('APP_SECRET must be set in production');
		return 'dev-only-insecure-secret-do-not-use-in-production';
	},
	get publicUrl() {
		const vercel = env('VERCEL_PROJECT_PRODUCTION_URL'); // set by Vercel, without https://
		return (env('PUBLIC_APP_URL') || env('URL') || (vercel ? `https://${vercel}` : '') || 'http://localhost:5173').replace(/\/$/, '');
	},
	get smsDriver() {
		return env('SMS_DRIVER') || 'console';
	},
	/**
	 * Whether people can sign in with a code sent by text. Needs Termii in
	 * production; in development the code is shown on screen. Without it,
	 * people sign in with one-time links their estate manager sends them.
	 */
	get smsLoginEnabled() {
		if (!this.isProd) return true;
		return this.smsDriver === 'termii' && !!this.termii.apiKey;
	},
	termii: {
		get apiKey() {
			return env('TERMII_API_KEY');
		},
		get senderId() {
			return env('TERMII_SENDER_ID') || 'OpenSesma';
		},
		get channel() {
			return env('TERMII_CHANNEL') || 'dnd';
		}
	},
	vapid: {
		get publicKey() {
			return env('VAPID_PUBLIC_KEY');
		},
		get privateKey() {
			return env('VAPID_PRIVATE_KEY');
		},
		get subject() {
			return env('VAPID_SUBJECT') || 'mailto:admin@example.com';
		}
	},
	get devShowOtp() {
		return !this.isProd && env('DEV_SHOW_OTP') !== 'false';
	},
	/** Country calling codes allowed to receive OTPs (comma-separated digits). */
	get allowedCountryCodes(): string[] {
		return (env('ALLOWED_COUNTRY_CODES') || '234').split(',').map((s) => s.trim().replace(/^\+/, '')).filter(Boolean);
	},
	get otpPerIpPerHour() {
		return Number(env('OTP_PER_IP_PER_HOUR')) || 10;
	},
	get otpGlobalPerHour() {
		return Number(env('OTP_GLOBAL_PER_HOUR')) || 300;
	},
	get cronSecret() {
		return env('CRON_SECRET');
	}
};
