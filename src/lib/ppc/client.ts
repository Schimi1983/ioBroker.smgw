import { request as httpsRequest, Agent } from 'node:https';
import type { TLSSocket } from 'node:tls';
import { type DigestChallenge, digestHeader, parseChallenge } from '../digest';
import { isLocked, lockRemainingMs, pageMessage, parseToken } from './parse';

/** Path of the HAN customer interface on PPC gateways. */
export const HAN_PATH = '/cgi-bin/hanservice.cgi';

/** Why a gateway session failed. */
export type ErrorKind = 'auth' | 'certificate' | 'locked' | 'network' | 'protocol';

/** Error with a category, so the adapter can decide whether to try again. */
export class GatewayError extends Error {
    /**
     * @param kind category of the error
     * @param message description for the log
     * @param retryAfterMs for a lock: time until the gateway accepts logins again
     */
    constructor(
        public readonly kind: ErrorKind,
        message: string,
        /** For a lock: time until the gateway accepts logins again, if it says so */
        public readonly retryAfterMs: number | null = null,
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
    /** Base address, e.g. "https://192.168.1.200" */
    host: string;
    username: string;
    password: string;
    /** Limit for one request in milliseconds */
    timeoutMs: number;
    /** SHA-256 fingerprint of the certificate seen before; no request with credentials goes to another one */
    fingerprint?: string;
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
    private seenFingerprint = '';
    /** The logout, as soon as it was started */
    private closing: Promise<void> | null = null;

    /** @param options connection settings */
    constructor(private readonly options: ClientOptions) {
        this.url = new URL(HAN_PATH, normalizeHost(options.host));
        // The gateway presents a self-signed certificate issued to itself (BSI TR-03109); there is no CA
        // that could verify it, so certificate checks are switched off for this one connection only.
        // Without a TLS session cache every new connection makes the gateway show its certificate again.
        this.agent = new Agent({ rejectUnauthorized: false, keepAlive: true, maxSockets: 1, maxCachedSessions: 0 });
    }

    /** SHA-256 fingerprint of the gateway certificate, known after the first answer. */
    get fingerprint(): string {
        return this.seenFingerprint;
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
                const text = pageMessage(answer.body);
                throw new GatewayError('locked', `HAN access is locked for a while: ${text}`, lockRemainingMs(text));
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
        // After the logout was started, a running poll must not send anything more: its next request would arrive
        // after the logout and could occupy the only session of the gateway again.
        if (!this.token || this.closing) {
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
     * Asks without credentials whether the gateway offers the HAN interface of BSI TR-03109-1 (path "/smgw/").
     * Current PPC firmware answers 404; the request does not appear in the gateway log.
     *
     * @returns HTTP status of the answer
     */
    async probeHanApi(): Promise<number> {
        const answer = await this.raw('GET', null, new URL('/smgw/', this.url), false);
        return answer.status;
    }

    /**
     * Ends the session. Errors are ignored: the gateway ends a forgotten session by itself after a while.
     * Can be called twice (by the poll and when the adapter stops), the logout is sent only once.
     */
    logout(): Promise<void> {
        this.closing ??= this.close();
        return this.closing;
    }

    /** Sends the logout and closes the connection. */
    private async close(): Promise<void> {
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
     * @param url address, default the HAN page
     * @param withAuth send session cookie and Digest answer
     */
    private raw(method: 'GET' | 'POST', body: string | null, url = this.url, withAuth = true): Promise<Answer> {
        const headers: Record<string, string | number> = { Accept: 'text/html, */*' };
        if (this.cookie && withAuth) {
            headers.Cookie = this.cookie;
        }
        if (body !== null) {
            headers['Content-Type'] = 'application/x-www-form-urlencoded';
            headers['Content-Length'] = Buffer.byteLength(body);
        }
        if (this.challenge && withAuth) {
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
                url,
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
            // Trust on first use: the certificate cannot be verified against a CA (see constructor), but it must
            // stay the same. Headers and body are handed over only after the check: Node may otherwise send data
            // that is already waiting before it reports the finished handshake.
            req.on('socket', socket => {
                const tls = socket as TLSSocket;
                const check = (): void => {
                    const fp = tls.getPeerCertificate()?.fingerprint256 ?? '';
                    // At the first use the certificate of the login counts for the rest of the session.
                    const expected = this.options.fingerprint || this.seenFingerprint;
                    if (expected && fp !== expected) {
                        req.destroy(
                            new GatewayError(
                                'certificate',
                                `The gateway at ${this.url.host} presents a different certificate than before`,
                            ),
                        );
                        return;
                    }
                    this.seenFingerprint = fp;
                    req.end(body ?? undefined);
                };
                // A kept-alive socket already knows the certificate; a new one learns it during the handshake.
                if (tls.getPeerCertificate?.()?.fingerprint256) {
                    check();
                } else {
                    tls.once('secureConnect', check);
                }
            });
            req.on('error', err =>
                reject(
                    err instanceof GatewayError
                        ? err
                        : new GatewayError(
                              'network',
                              err.name === 'TimeoutError' || err.name === 'AbortError'
                                  ? `No answer from ${this.url.host} within ${this.options.timeoutMs / 1000} s`
                                  : `${this.url.host}: ${err.message}`,
                          ),
                ),
            );
        });
    }
}

/**
 * Turns the address from the settings into a base URL: "192.168.1.200" becomes "https://192.168.1.200".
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
