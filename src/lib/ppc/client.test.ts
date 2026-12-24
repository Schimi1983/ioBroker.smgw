import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { GatewayError } from './client';
import { normalizeHost, SmgwSession } from './client';

// Self-signed certificate made only for these tests.
const fixture = (name: string): string => readFileSync(join(__dirname, 'fixtures', name), 'utf8');

describe('normalizeHost', () => {
    it('turns the usual ways to write an address into a valid URL', () => {
        assert.equal(normalizeHost(' 192.168.1.200 '), 'https://192.168.1.200');
        assert.equal(normalizeHost('http://192.168.1.200/'), 'https://192.168.1.200');
        assert.equal(normalizeHost('fe80::1'), 'https://[fe80::1]');
        for (const host of ['192.168.1.200', 'smgw.fritz.box:443', 'https://192.168.1.200/', 'fe80::1', '[fe80::1]']) {
            assert.ok(URL.canParse(normalizeHost(host)), host);
        }
    });

    it('leaves typing errors recognisable, the adapter reports them at the start', () => {
        for (const host of ['my gateway', '192.168.1.300', '192.168.1.200:abc']) {
            assert.equal(URL.canParse(normalizeHost(host)), false, host);
        }
    });
});

describe('PPC client logout', () => {
    it('sends nothing more when the adapter stops during a running request', async () => {
        const actions: string[] = [];
        const page = '<input type="hidden" name="tkn" value="0123456789abcdef">';
        const server = createServer(
            { key: fixture('test-gateway.key'), cert: fixture('test-gateway.crt') },
            (req, res) => {
                let body = '';
                req.on('data', (d: Buffer) => (body += d.toString()));
                req.on('end', () => {
                    actions.push(new URLSearchParams(body).get('action') ?? req.method ?? '');
                    // The gateway needs a moment for a page, so the logout has to wait for the running request.
                    setTimeout(() => res.end(page), 50);
                });
            },
        );
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
        const s = new SmgwSession({
            host: `127.0.0.1:${(server.address() as AddressInfo).port}`,
            username: 'user',
            password: 'secret',
            timeoutMs: 5_000,
        });
        await s.login();
        // What a poll does: the next request right after the answer, the logout at the end in any case.
        const poll = (async () => {
            try {
                await s.post({ action: 'meterform' });
                await s.post({ action: 'tariffform' });
            } finally {
                await s.logout();
            }
        })().catch((e: unknown) => e);
        await s.logout();
        assert.ok((await poll) instanceof Error);
        await new Promise(resolve => setTimeout(resolve, 100));
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
        assert.deepEqual(actions, ['GET', 'meterform', 'logout']);
    });
});

describe('PPC client certificate check', () => {
    let server: Server;
    let host = '';
    const seen: string[] = [];

    before(done => {
        server = createServer({ key: fixture('test-gateway.key'), cert: fixture('test-gateway.crt') }, (req, res) => {
            seen.push(`${req.method} ${req.url} ${req.headers.authorization ? 'auth' : 'no-auth'}`);
            res.statusCode = req.url === '/smgw/' ? 404 : 401;
            res.setHeader('WWW-Authenticate', 'Digest realm="SmartMeterGateway", nonce="abc", qop="auth"');
            res.end();
        });
        server.listen(0, '127.0.0.1', () => {
            host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
            done();
        });
    });

    after(done => {
        server.close(() => done());
    });

    beforeEach(() => {
        seen.length = 0;
    });

    const session = (fingerprint?: string): SmgwSession =>
        new SmgwSession({ host, username: 'user', password: 'secret', timeoutMs: 5_000, fingerprint });

    it('learns the fingerprint on first use', async () => {
        const s = session();
        try {
            await s.login();
        } catch (e) {
            assert.equal((e as GatewayError).kind, 'auth');
        }
        assert.match(s.fingerprint, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
        await s.logout();
    });

    it('sends nothing to a gateway with another certificate', async () => {
        const s = session('00:11');
        let error: unknown;
        try {
            await s.login();
        } catch (e) {
            error = e;
        }
        assert.equal((error as GatewayError).kind, 'certificate');
        assert.deepEqual(seen, []);
        await s.logout();
    });

    it('accepts the known certificate and probes the HAN interface without credentials', async () => {
        const first = session();
        await first.login().catch(() => undefined);
        const fingerprint = first.fingerprint;
        await first.logout();
        seen.length = 0;

        const s = session(fingerprint);
        await s.login().catch(e => assert.equal((e as GatewayError).kind, 'auth'));
        assert.equal(await s.probeHanApi(), 404);
        assert.equal(seen[seen.length - 1], 'GET /smgw/ no-auth');
        await s.logout();
    });

    it('sends neither credentials nor form data when the certificate changes during a session', async () => {
        const page = "<input type='hidden' name='tkn' value='abc'>";
        const received: string[] = [];
        // Starts a gateway that asks for a Digest login and records every decrypted byte it gets.
        const start = (cert: string, port: number, record: boolean): Promise<Server> =>
            new Promise(resolve => {
                const s = createServer({ key: fixture(`${cert}.key`), cert: fixture(`${cert}.crt`) }, (req, res) => {
                    if (!req.headers.authorization) {
                        res.statusCode = 401;
                        res.setHeader('WWW-Authenticate', 'Digest realm="SmartMeterGateway", nonce="abc", qop="auth"');
                    }
                    res.end(page);
                });
                if (record) {
                    s.on('secureConnection', socket => socket.on('data', (d: Buffer) => received.push(d.toString())));
                }
                s.listen(port, '127.0.0.1', () => resolve(s));
            });
        const stop = (s: Server): Promise<void> =>
            new Promise(resolve => {
                s.close(() => resolve());
                s.closeAllConnections();
            });

        const known = await start('test-gateway', 0, false);
        const port = (known.address() as AddressInfo).port;
        const options = { host: `127.0.0.1:${port}`, username: 'user', password: 'secret', timeoutMs: 5_000 };
        const first = new SmgwSession(options);
        await first.login();
        const s = new SmgwSession({ ...options, fingerprint: first.fingerprint });
        await s.login();
        assert.equal(await s.post({ action: 'meterform' }), page);
        await stop(known);

        // Same address, other certificate: the session still holds the Digest challenge and a cached TLS session.
        const other = await start('test-gateway2', port, true);
        let error: unknown;
        try {
            await s.post({ action: 'meterform' });
        } catch (e) {
            error = e;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
        await s.logout();
        await first.logout();
        await stop(other);
        assert.equal((error as GatewayError).kind, 'certificate');
        assert.deepEqual(received, []);
    });
});
