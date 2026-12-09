/* eslint-env mocha */
import assert from 'assert';
import sinon from 'sinon';
import {
  isWalletPreview,
  loadWalletConfiguration,
  resolveWalletTargets,
  createWalletPresentation,
  readWalletClaims,
  prefillWalletTargets,
} from '../../blocks/form/components/eudi-wallet/wallet-api.js';

const formPath = '/content/forms/af/test/application/jcr:content/root/form';
const config = {
  schemaVersion: 1,
  environment: 'test',
  targetFormPath: formPath,
  credential: { format: 'mso_mdoc', type: 'eu.europa.ec.eudi.pid.1' },
  mappings: ['given_name', 'family_name'].map((name, index) => ({
    claimPath: ['eu.europa.ec.eudi.pid.1', name],
    targetField: { path: index === 0 ? 'givenName' : 'familyName' },
  })),
};
const makeModel = () => ({
  properties: { 'fd:path': formPath },
  items: config.mappings.map(({ targetField }, index) => ({
    id: `generated-id-${index}`,
    name: targetField.path,
    properties: { 'fd:path': `${formPath}/${targetField.path}` },
    fieldType: 'text-input',
    type: 'string',
    value: '',
    enabled: true,
  })),
});
const response = (body, status = 200, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  blob: async () => new Blob(['test QR'], { type: 'image/png' }),
  headers: { get: (name) => headers[name.toLowerCase()] ?? null },
});
const session = { transactionId: 'test-transaction', nonce: 'test-nonce', clientId: 'test-client' };

describe('Author preview wallet API', () => {
  let fetch;
  let signal;
  let originalWindow;

  beforeEach(() => {
    originalWindow = global.window;
    global.window = {
      location: {
        hostname: 'author-p1-e1.adobeaemcloud.com',
        search: '?wcmmode=disabled&walletPreview=true',
      },
    };
    fetch = sinon.stub(global, 'fetch');
    signal = new AbortController().signal;
  });

  afterEach(() => {
    global.window = originalWindow;
    sinon.restore();
  });

  it('only enables explicitly opted-in AEM Author previews', () => {
    assert.strictEqual(isWalletPreview(), true);
    assert.strictEqual(isWalletPreview({ hostname: 'publish-p1-e1.adobeaemcloud.com', search: '?walletPreview=true' }), false);
    assert.strictEqual(isWalletPreview({ hostname: 'author-p1-e1.adobeaemcloud.com', search: '' }), false);
    assert.strictEqual(isWalletPreview({ hostname: 'author-p1-e1.adobeaemcloud.com.evil.test', search: '?walletPreview=true' }), false);
  });

  it('reads only same-origin wallet metadata, with the Author session and no cache', async () => {
    fetch.resolves(response({ walletPrefill: JSON.stringify(config) }));
    const saved = await loadWalletConfiguration({
      properties: { 'fd:path': `${formPath}/wallet` },
    }, makeModel(), signal);
    assert.deepStrictEqual(saved, config);
    const [url, options] = fetch.firstCall.args;
    assert.strictEqual(url, `${formPath}/wallet/metadata.1.json`);
    assert.strictEqual(options.credentials, 'same-origin');
    assert.strictEqual(options.cache, 'no-store');
    assert.strictEqual(options.headers.Authorization, undefined);
  });

  it('refuses another form, a corrupt configuration, and an expired Author login', async () => {
    const field = { properties: { 'fd:path': `${formPath}/wallet` } };
    fetch.resolves(response({ walletPrefill: JSON.stringify({ ...config, targetFormPath: '/another-form' }) }));
    await assert.rejects(loadWalletConfiguration(field, makeModel(), signal), /another form/);
    fetch.resolves(response({ walletPrefill: 'invalid JSON' }));
    await assert.rejects(loadWalletConfiguration(field, makeModel(), signal), /valid saved configuration/);
    fetch.resolves(response(null, 401));
    await assert.rejects(loadWalletConfiguration(field, makeModel(), signal), /HTTP 401/);
    fetch.resetHistory();
    await assert.rejects(loadWalletConfiguration({
      properties: { 'fd:path': '/content/unrelated/wallet' },
    }, makeModel(), signal), /only be read from this form/);
    assert.strictEqual(fetch.callCount, 0);
  });

  it('requests exactly the saved mdoc claims, with a fresh nonce and QR for that transaction', async () => {
    fetch.resolves(response(null, 200, {
      'content-type': 'image/png',
      'transaction-id': session.transactionId,
      'authorization-request-uri': 'haip-vp://?client_id=test-client&request_uri=https%3A%2F%2Fverifier.test%2Frequest',
    }));
    const first = await createWalletPresentation(config, signal);
    await createWalletPresentation(config, signal);
    const body = JSON.parse(fetch.firstCall.args[1].body);
    assert.deepStrictEqual(body.dcql_query.credentials, [{
      id: 'wallet_prefill',
      format: 'mso_mdoc',
      meta: { doctype_value: config.credential.type },
      claims: config.mappings.map(({ claimPath }) => ({ path: claimPath })),
    }]);
    assert.notStrictEqual(body.nonce, JSON.parse(fetch.secondCall.args[1].body).nonce);
    assert.strictEqual(first.nonce, body.nonce);
    assert.strictEqual(first.transactionId, session.transactionId);
    assert.strictEqual(first.clientId, session.clientId);
    assert.strictEqual(fetch.firstCall.args[1].credentials, 'omit');
    assert.strictEqual(fetch.firstCall.args[1].headers.Accept, 'image/png');
  });

  it('constructs SD-JWT requests without silently changing the selected format', async () => {
    fetch.resolves(response(null, 200, {
      'content-type': 'image/png',
      'transaction-id': session.transactionId,
      'authorization-request-uri': 'haip-vp://?client_id=test-client',
    }));
    const sdConfig = {
      ...config,
      credential: { format: 'dc+sd-jwt', type: 'urn:eudi:pid:1' },
      mappings: [{ ...config.mappings[0], claimPath: ['given_name'] }],
    };
    await createWalletPresentation(sdConfig, signal);
    const credential = JSON.parse(fetch.firstCall.args[1].body).dcql_query.credentials[0];
    assert.strictEqual(credential.format, 'dc+sd-jwt');
    assert.deepStrictEqual(credential.meta, { vct_values: ['urn:eudi:pid:1'] });
    assert.deepStrictEqual(credential.claims, [{ path: ['given_name'] }]);
  });

  it('rejects missing QR headers and unsafe wallet-link schemes', async () => {
    fetch.resolves(response(null, 200, { 'content-type': 'image/png' }));
    await assert.rejects(createWalletPresentation(config, signal), /valid wallet link/);
    fetch.resolves(response(null, 200, {
      'content-type': 'image/png',
      'transaction-id': 'transaction',
      'authorization-request-uri': 'https://untrusted.example/request',
    }));
    await assert.rejects(createWalletPresentation(config, signal), /missing its transaction/);
  });

  it('treats only PresentationNotSubmitted on HTTP 400 as pending', async () => {
    fetch.resolves(response({ error: 'PresentationNotSubmitted' }, 400));
    assert.strictEqual(await readWalletClaims(session, config, signal), null);
    assert.strictEqual(fetch.callCount, 1);
    fetch.resolves(response({ error: 'InvalidResponseCode' }, 400));
    await assert.rejects(readWalletClaims(session, config, signal), /HTTP 400/);
    fetch.resolves(response(null, 404));
    await assert.rejects(readWalletClaims(session, config, signal), /expired/);
    fetch.resolves(response({ error: 'access_denied' }));
    await assert.rejects(readWalletClaims(session, config, signal), /declined/);
  });

  it('validates the submitted mdoc through the verifier before returning attributes', async () => {
    const attributes = { 'eu.europa.ec.eudi.pid.1': { given_name: 'Fictional', family_name: 'Example' } };
    fetch.onFirstCall().resolves(response({ vp_token: { wallet_prefill: ['encoded-test-presentation'] } }));
    fetch.onSecondCall().resolves(response([{ docType: config.credential.type, attributes }]));
    assert.deepStrictEqual(await readWalletClaims(session, config, signal), attributes);
    assert.ok(fetch.secondCall.args[0].endsWith('/utilities/validations/msoMdoc/deviceResponse'));
    assert.strictEqual(new URLSearchParams(fetch.secondCall.args[1].body).get('device_response'), 'encoded-test-presentation');
    assert.strictEqual(fetch.secondCall.args[1].credentials, 'omit');
  });

  it('sends the original nonce and audience when validating SD-JWT', async () => {
    const sdConfig = { ...config, credential: { format: 'dc+sd-jwt', type: 'urn:eudi:pid:1' } };
    fetch.onFirstCall().resolves(response({ vp_token: { wallet_prefill: ['encoded-test-sd-jwt'] } }));
    fetch.onSecondCall().resolves(response({ vct: sdConfig.credential.type, given_name: 'Fictional' }));
    await readWalletClaims(session, sdConfig, signal);
    const body = new URLSearchParams(fetch.secondCall.args[1].body);
    assert.strictEqual(body.get('nonce'), session.nonce);
    assert.strictEqual(body.get('audience'), session.clientId);
    assert.strictEqual(body.get('sd_jwt_vc'), 'encoded-test-sd-jwt');
  });

  it('does not accept failed validation, wrong document types, or multiple presentations', async () => {
    fetch.onFirstCall().resolves(response({ vp_token: { wallet_prefill: ['test-presentation'] } }));
    fetch.onSecondCall().resolves(response({ type: 'InvalidDocuments' }, 400));
    await assert.rejects(readWalletClaims(session, config, signal), /could not validate/);
    fetch.resetBehavior();
    fetch.onCall(2).resolves(response({ vp_token: { wallet_prefill: ['test-presentation'] } }));
    fetch.onCall(3).resolves(response([{ docType: 'wrong-document', attributes: {} }]));
    await assert.rejects(readWalletClaims(session, config, signal), /does not match/);
    fetch.resetBehavior();
    fetch.onCall(4).resolves(response({ vp_token: { wallet_prefill: ['one', 'two'] } }));
    await assert.rejects(readWalletClaims(session, config, signal), /exactly one/);
    assert.strictEqual(fetch.callCount, 5);
  });

  it('resolves model fields by exact form-relative path, not generated IDs or shared names', () => {
    const model = makeModel();
    model.items.push({ ...model.items[0], properties: { 'fd:path': `${formPath}/panel/givenName` } });
    const targets = resolveWalletTargets(model, config);
    assert.strictEqual(targets[0].target, model.items[0]);
    prefillWalletTargets(targets, {
      'eu.europa.ec.eudi.pid.1': { given_name: 'Fictional', family_name: 'Example' },
    });
    assert.strictEqual(model.items[0].value, 'Fictional');
    assert.strictEqual(model.items[1].value, 'Example');
    assert.strictEqual(model.items[2].value, '');
  });

  it('does not partially prefill when any mapped claim is missing or has the wrong type', () => {
    const model = makeModel();
    const targets = resolveWalletTargets(model, config);
    [undefined, 12, { value: 'Example' }, ''].forEach((familyName) => {
      assert.throws(() => prefillWalletTargets(targets, {
        'eu.europa.ec.eudi.pid.1': { given_name: 'Fictional', family_name: familyName },
      }), /did not share every/);
      assert.strictEqual(model.items[0].value, '');
      assert.strictEqual(model.items[1].value, '');
    });
  });

  it('refuses ambiguous, missing, non-text, and read-only targets', () => {
    const model = makeModel();
    model.items.push({ ...model.items[0] });
    assert.throws(() => resolveWalletTargets(model, config), /unique, editable/);
    model.items.pop();
    model.items[0].readOnly = true;
    assert.throws(() => resolveWalletTargets(model, config), /unique, editable/);
    model.items[0].readOnly = false;
    model.items[0].fieldType = 'plain-text';
    assert.throws(() => resolveWalletTargets(model, config), /unique, editable/);
    model.items.shift();
    assert.throws(() => resolveWalletTargets(model, config), /unique, editable/);
  });
});
