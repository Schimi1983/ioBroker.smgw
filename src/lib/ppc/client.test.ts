import { expect } from 'chai';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { GatewayError } from './client';
import { SmgwSession } from './client';

// Self-signed certificate made only for these tests.
const fixture = (name: string): string => readFileSync(join(__dirname, 'fixtures', name), 'utf8');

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
            expect((e as GatewayError).kind).to.equal('auth');
        }
        expect(s.fingerprint).to.match(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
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
        expect((error as GatewayError).kind).to.equal('certificate');
        expect(seen).to.deep.equal([]);
        await s.logout();
    });

    it('accepts the known certificate and probes the HAN interface without credentials', async () => {
        const first = session();
        await first.login().catch(() => undefined);
        const fingerprint = first.fingerprint;
        await first.logout();
        seen.length = 0;

        const s = session(fingerprint);
        await s.login().catch(e => expect((e as GatewayError).kind).to.equal('auth'));
        expect(await s.probeHanApi()).to.equal(404);
        expect(seen[seen.length - 1]).to.equal('GET /smgw/ no-auth');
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
        expect(await s.post({ action: 'meterform' })).to.equal(page);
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
        expect((error as GatewayError).kind).to.equal('certificate');
        expect(received).to.deep.equal([]);
    });
});
