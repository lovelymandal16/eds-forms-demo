/* eslint-env mocha */
import assert from 'assert';
import sinon from 'sinon';
import decorate from '../../blocks/form/components/eudi-wallet-v1/eudi-wallet-v1.js';
import { collectWalletMappings } from '../../blocks/form/components/eudi-wallet-v1/wallet-attributes.js';
import { createWalletRequest, readWalletResponse } from '../../blocks/form/components/eudi-wallet-v1/wallet-client.js';
import { createButton } from '../../blocks/form/util.js';

const field = (name, purpose) => ({
  id: name,
  name,
  fieldType: 'text-input',
  properties: { autofillEnabled: true, autofillFieldKeyword: purpose },
});
const signal = () => new AbortController().signal;
const verifier = 'https://dev.verifier-backend.eudiw.dev/';
const qr = (base) => new Response('QR', {
  headers: {
    'Content-Type': 'image/png',
    'Transaction-Id': 'demo-transaction',
    'Authorization-Request-Uri': `haip-vp://?client_id=demo-client&request_uri=${encodeURIComponent(`${base}wallet/request`)}`,
  },
});

describe('Wallet V1 authoring configuration', () => {
  afterEach(() => {
    sinon.restore();
    document.body.innerHTML = '';
    document.getElementById('wallet-v1-test-base')?.remove();
  });

  it('keeps institution separate from employer without author-supplied JSON', () => {
    const form = { items: [field('institution', 'organization'), field('employer', 'organization')] };
    const plan = collectWalletMappings(form);
    assert.deepStrictEqual(plan.manual, ['institution']);
    assert.strictEqual(plan.groups.length, 1);
    assert.strictEqual(plan.groups[0].mappings.length, 1);
    assert.strictEqual(plan.groups[0].mappings[0].target, form.items[1]);
  });

  it('uses the configured base for create, polling, events and both credential validations', async () => {
    const base = 'https://verifier.example.test/service/';
    const { groups } = collectWalletMappings({
      items: [field('given', 'given-name'), field('employee', 'employee-id')],
    });
    const calls = [];
    let pending = true;
    sinon.stub(global, 'fetch').callsFake(async (url, options) => {
      calls.push(url);
      assert.strictEqual(options.credentials, 'omit');
      assert.strictEqual(options.cache, 'no-store');
      assert.strictEqual(options.redirect, 'error');
      if (url.endsWith('/v2')) return qr(base);
      if (url.endsWith('/events')) return Response.json({ transaction_id: 'demo-transaction', events: [] });
      if (url.endsWith('/demo-transaction')) {
        return pending ? Response.json({ error: 'PresentationNotSubmitted' }, { status: 400 })
          : Response.json({ vp_token: Object.fromEntries(groups.map((g) => [g.id, ['test-presentation']])) });
      }
      if (url.endsWith('/sdJwtVc')) return Response.json({ vct: groups[0].type, given_name: 'Demo' });
      return Response.json([{ docType: groups[1].type, attributes: {} }]);
    });
    const session = await createWalletRequest(groups, signal(), base.slice(0, -1));
    assert.strictEqual(session.walletEndpoint, base);
    assert.strictEqual(await readWalletResponse(session, groups, signal()), null);
    pending = false;
    const claims = await readWalletResponse(session, groups, signal());
    assert.strictEqual(claims.get(groups[0].id).given_name, 'Demo');
    assert.deepStrictEqual(calls, [
      `${base}ui/presentations/v2`,
      `${base}ui/presentations/demo-transaction`,
      `${base}ui/presentations/demo-transaction/events`,
      `${base}ui/presentations/demo-transaction`,
      `${base}utilities/validations/sdJwtVc`,
      `${base}utilities/validations/msoMdoc/deviceResponse`,
    ]);
  });

  it('defaults existing forms to the current backend and rejects invalid endpoints and origins', async () => {
    const { groups } = collectWalletMappings({ items: [field('given', 'given-name')] });
    const fetch = sinon.stub(global, 'fetch').callsFake(async () => qr(verifier));
    await Promise.all([
      'http://example.test', 'not a URL', 'https://user:secret@example.test',
      'https://example.test?unexpected=true', 'https://example.test#fragment', {},
    ].map((endpoint) => assert.rejects(createWalletRequest(groups, signal(), endpoint), /Wallet Endpoint/)));
    assert.strictEqual(fetch.callCount, 0);
    await assert.rejects(
      createWalletRequest(groups, signal(), 'https://other.example.test/'),
      /valid transaction/,
    );
    await createWalletRequest(groups, signal());
    await createWalletRequest(groups, signal(), verifier);
    assert.strictEqual(fetch.lastCall.args[0], `${verifier}ui/presentations/v2`);
  });

  it('renders the authored image instead of the default logo and rejects active URLs', () => {
    const base = document.createElement('base');
    base.id = 'wallet-v1-test-base';
    base.href = 'https://author.example.test/';
    document.head.append(base);
    const definition = {
      id: 'wallet-icon',
      name: 'wallet',
      fieldType: 'button',
      label: { value: 'Fill from wallet' },
      properties: { walletIcon: '/content/dam/wallet.png' },
    };
    const wrapper = createButton(definition);
    decorate(wrapper, definition, null, 'wallet-icon-test');
    document.body.append(wrapper);
    const icon = wrapper.querySelector('img.eudi-wallet-v1-brand');
    assert.strictEqual(new URL(icon.src).pathname, '/content/dam/wallet.png');
    assert.strictEqual(icon.alt, '');
    assert.strictEqual(wrapper.querySelector('button').textContent, 'Fill from wallet');
    icon.dispatchEvent(new window.Event('error'));
    assert.match(wrapper.querySelector('[role="status"]').textContent, /could not be loaded/);
    const unsafe = { ...definition, id: 'unsafe-wallet-icon', properties: { walletIcon: 'javascript:alert(1)' } };
    const invalid = createButton(unsafe);
    decorate(invalid, unsafe, null, 'wallet-icon-invalid-test');
    assert.strictEqual(invalid.querySelector('img').hasAttribute('src'), false);
    assert.match(invalid.querySelector('[role="status"]').textContent, /could not be displayed/);
    const empty = { ...definition, id: 'default-wallet-icon', properties: {} };
    const fallback = createButton(empty);
    decorate(fallback, empty, null, 'wallet-icon-default-test');
    assert.ok(fallback.querySelector('img').src.endsWith('/eudi-wallet-v1/wallet-logo.png'));
  });
});
