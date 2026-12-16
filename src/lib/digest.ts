import { createHash, randomBytes } from 'node:crypto';

/** Parameters of a "WWW-Authenticate: Digest ..." challenge. */
export interface DigestChallenge {
    realm: string;
    nonce: string;
    qop?: string;
    opaque?: string;
    algorithm?: string;
}

/**
 * Reads a Digest challenge from a WWW-Authenticate header.
 *
 * @param header header value
 */
export function parseChallenge(header: string | undefined): DigestChallenge | null {
    if (!header || !/^\s*Digest\s/i.test(header)) {
        return null;
    }
    const values: Record<string, string> = {};
    for (const m of header.matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]+))/g)) {
        values[m[1].toLowerCase()] = m[2] ?? m[3];
    }
    if (!values.realm || !values.nonce) {
        return null;
    }
    return {
        realm: values.realm,
        nonce: values.nonce,
        qop: values.qop,
        opaque: values.opaque,
        algorithm: values.algorithm,
    };
}

const md5 = (text: string): string => createHash('md5').update(text).digest('hex');

/**
 * Builds the Authorization header for one request (RFC 7616, MD5, qop=auth).
 * The gateway only offers MD5; this is its HAN login, not a choice of this adapter.
 *
 * @param challenge challenge of the gateway
 * @param nc request counter for this nonce, starting at 1
 * @param method HTTP method
 * @param uri request path
 * @param username HAN user
 * @param password HAN password
 * @param cnonce client nonce, random if left out (fixed only in tests)
 */
export function digestHeader(
    challenge: DigestChallenge,
    nc: number,
    method: string,
    uri: string,
    username: string,
    password: string,
    cnonce = randomBytes(8).toString('hex'),
): string {
    const ha1 = md5(`${username}:${challenge.realm}:${password}`);
    const ha2 = md5(`${method}:${uri}`);
    const useQop = challenge.qop?.split(',').some(q => q.trim() === 'auth');
    const ncText = nc.toString(16).padStart(8, '0');
    const response = useQop
        ? md5(`${ha1}:${challenge.nonce}:${ncText}:${cnonce}:auth:${ha2}`)
        : md5(`${ha1}:${challenge.nonce}:${ha2}`);
    const parts = [
        `username="${username}"`,
        `realm="${challenge.realm}"`,
        `nonce="${challenge.nonce}"`,
        `uri="${uri}"`,
        `response="${response}"`,
    ];
    if (useQop) {
        parts.push('qop=auth', `nc=${ncText}`, `cnonce="${cnonce}"`);
    }
    if (challenge.opaque) {
        parts.push(`opaque="${challenge.opaque}"`);
    }
    if (challenge.algorithm) {
        parts.push(`algorithm=${challenge.algorithm}`);
    }
    return `Digest ${parts.join(', ')}`;
}
