import { request as httpsRequest, Agent } from 'node:https';
import { type DigestChallenge, digestHeader, parseChallenge } from '../digest';
import { isLocked, pageMessage, parseToken } from './parse';

/** Path of the HAN customer interface on PPC gateways. */
export const HAN_PATH = '/cgi-bin/hanservice.cgi';

/** Why a gateway session failed. */
export type ErrorKind = 'auth' | 'locked' | 'network' | 'protocol';

/** Error with a category, so the adapter can decide whether to try again. */
export class GatewayError extends Error {
    /**
     * @param kind category of the error
     * @param message description for the log
     */
    constructor(
        public readonly kind: ErrorKind,
        message: string,
    ) {
        super(message);
        this.name = 'GatewayError';
    }
}

/** Answer of the gateway. */
interface Answer {
    status: number;
    headers: Record<string, string | string[] | undefined>;
    body: string;
}

/** Connection settings. */
export interface ClientOptions {
    /** Base address, e.g. "https://192.168.100.100" */
    host: string;
    username: string;
    password: string;
    /** Limit for one request in milliseconds */
    timeoutMs: number;
}

/**
 * One HAN session with a PPC smart meter gateway: login, form posts with the session key, logout.
 * The gateway allows only one session per user at a time, so every session must end with {@link logout}.
 */
export class SmgwSession {
    private readonly url: URL;
    private readonly agent: Agent;
    private challenge: DigestChallenge | null = null;
    private nc = 0;
    private cookie = '';
    private token: string | null = null;

    /** @param options connection settings */
    constructor(private readonly options: ClientOptions) {
        this.url = new URL(HAN_PATH, normalizeHost(options.host));
        // The gateway presents a self-signed certificate issued to itself (BSI TR-03109); there is no CA
        // that could verify it, so certificate checks are switched off for this one connection only.
        this.agent = new Agent({ rejectUnauthorized: false, keepAlive: true, maxSockets: 1 });
    }

    /** True while logged in. */
    get loggedIn(): boolean {
        return this.token !== null;
    }

    /**
     * Logs in and returns the start page.
     */
    async login(): Promise<string> {
        const answer = await this.send('GET', null);
        if (answer.status === 401) {
            throw new GatewayError('auth', 'The gateway rejected the HAN user name or password');
        }
        if (answer.status !== 200) {
            throw new GatewayError('protocol', `Login answered with HTTP ${answer.status}`);
        }
        this.token = parseToken(answer.body);
        if (!this.token) {
            if (isLocked(answer.body)) {
                throw new GatewayError('locked', `HAN access is locked for a while: ${pageMessage(answer.body)}`);
            }
            throw new GatewayError('protocol', `No session key on the start page: ${pageMessage(answer.body)}`);
        }
        return answer.body;
    }

    /**
     * Sends one action of the customer interface and returns the page.
     *
     * @param fields form fields including "action"
     */
    async post(fields: Record<string, string>): Promise<string> {
        if (!this.token) {
            throw new GatewayError('protocol', 'Not logged in');
        }
        const body = new URLSearchParams({ tkn: this.token, ...fields }).toString();
        const answer = await this.send('POST', body);
        if (answer.status === 401) {
            throw new GatewayError('auth', `The gateway refused "${fields.action}" (HTTP 401)`);
        }
        if (answer.status !== 200) {
            throw new GatewayError('protocol', `"${fields.action}" answered with HTTP ${answer.status}`);
        }
        const token = parseToken(answer.body);
        if (token) {
            this.token = token;
        }
        return answer.body;
    }

    /**
     * Ends the session. Errors are ignored: the gateway ends a forgotten session by itself after a while.
     */
    async logout(): Promise<void> {
        if (this.token) {
            try {
                await this.post({ action: 'logout' });
            } catch {
                // nothing more to do, see above
            }
        }
        this.token = null;
        this.cookie = '';
        this.agent.destroy();
    }

    /**
     * Sends a request with Digest authentication; answers a fresh challenge once.
     *
     * @param method GET or POST
     * @param body form body for POST
     */
    private async send(method: 'GET' | 'POST', body: string | null): Promise<Answer> {
        let answer = await this.raw(method, body);
        if (answer.status === 401) {
            const header = answer.headers['www-authenticate'];
            const challenge = parseChallenge(Array.isArray(header) ? header[0] : header);
            if (challenge) {
                this.challenge = challenge;
                this.nc = 0;
                answer = await this.raw(method, body);
            }
        }
        const setCookie = answer.headers['set-cookie'];
        const session = (Array.isArray(setCookie) ? setCookie.join(';') : (setCookie ?? '')).match(/session=([^;]+)/);
        if (session) {
            this.cookie = `session=${session[1]}`;
        }
        return answer;
    }

    /**
     * One HTTPS request.
     *
     * @param method GET or POST
     * @param body form body for POST
     */
    private raw(method: 'GET' | 'POST', body: string | null): Promise<Answer> {
        const headers: Record<string, string | number> = { Accept: 'text/html' };
        if (this.cookie) {
            headers.Cookie = this.cookie;
        }
        if (body !== null) {
            headers['Content-Type'] = 'application/x-www-form-urlencoded';
            headers['Content-Length'] = Buffer.byteLength(body);
        }
        if (this.challenge) {
            this.nc++;
            headers.Authorization = digestHeader(
                this.challenge,
                this.nc,
                method,
                this.url.pathname,
                this.options.username,
                this.options.password,
            );
        }
        return new Promise((resolve, reject) => {
            const req = httpsRequest(
                this.url,
                { method, agent: this.agent, headers, signal: AbortSignal.timeout(this.options.timeoutMs) },
                res => {
                    const chunks: Buffer[] = [];
                    res.on('data', (chunk: Buffer) => chunks.push(chunk));
                    res.on('end', () =>
                        resolve({
                            status: res.statusCode ?? 0,
                            headers: res.headers,
                            // The gateway sends UTF-8 pages with HTML entities for umlauts.
                            body: Buffer.concat(chunks).toString('utf8'),
                        }),
                    );
                    res.on('error', err => reject(new GatewayError('network', err.message)));
                },
            );
            req.on('error', err =>
                reject(
                    new GatewayError(
                        'network',
                        err.name === 'TimeoutError' || err.name === 'AbortError'
                            ? `No answer from ${this.url.host} within ${this.options.timeoutMs / 1000} s`
                            : `${this.url.host}: ${err.message}`,
                    ),
                ),
            );
            if (body !== null) {
                req.write(body);
            }
            req.end();
        });
    }
}

/**
 * Turns the address from the settings into a base URL: "192.168.100.100" becomes "https://192.168.100.100".
 * IPv6 addresses are put in brackets.
 *
 * @param host address from the settings
 */
export function normalizeHost(host: string): string {
    let h = host.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(h)) {
        if (h.includes(':') && !h.startsWith('[') && (h.match(/:/g) ?? []).length > 1) {
            h = `[${h}]`;
        }
        h = `https://${h}`;
    }
    return h.replace(/^http:\/\//i, 'https://');
}
