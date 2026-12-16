import { expect } from 'chai';
import { digestHeader, parseChallenge } from './digest';

describe('digest authentication', () => {
    it('answers the challenge of RFC 2617', () => {
        const ch = parseChallenge(
            'Digest realm="testrealm@host.com", qop="auth,auth-int", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", opaque="5ccc069c403ebaf9f0171e9517f40e41"',
        );
        expect(ch).to.not.equal(null);
        const header = digestHeader(ch!, 1, 'GET', '/dir/index.html', 'Mufasa', 'Circle Of Life', '0a4f113b');
        expect(header).to.contain('response="6629fae49393a05397450978507c4ef1"');
        expect(header).to.contain('nc=00000001');
    });
});
