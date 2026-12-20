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
});
