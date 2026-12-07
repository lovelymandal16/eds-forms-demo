/* eslint-env mocha */
import assert from 'assert';
import sinon from 'sinon';
import decorate from '../../blocks/form/components/eudi-wallet/eudi-wallet.js';
import { createButton } from '../../blocks/form/util.js';
import { generateFormRendition } from '../../blocks/form/form.js';

describe('European Digital Identity Wallet prototype', () => {
  let originalHlx;

  beforeEach(() => {
    originalHlx = window.hlx;
    window.hlx = { ...originalHlx, codeBasePath: '../..' };
  });

  afterEach(() => {
    document.body.innerHTML = '';
    window.hlx = originalHlx;
    sinon.restore();
  });

  const field = {
    id: 'wallet',
    name: 'wallet',
    fieldType: 'button',
    ':type': 'eudi-wallet',
    label: { value: 'Fill from wallet' },
    enabled: false,
  };

  it('renders the registered component without modifying applicant fields', async () => {
    const form = document.createElement('form');
    await generateFormRendition({
      items: [field, {
        id: 'given-name',
        name: 'givenName',
        fieldType: 'text-input',
        label: { value: 'First name' },
      }],
    }, form, 'application');

    assert.strictEqual(form.querySelector('.eudi-wallet h3').textContent, 'European Digital Identity Wallet');
    assert.strictEqual(form.querySelector('[role="status"]').textContent, 'Wallet not connected');
    assert.strictEqual(form.querySelector('input').value, '');
    assert.strictEqual(form.querySelector('button').disabled, true);
  });

  it('does not submit or make a wallet request when the disabled button is clicked', async () => {
    const form = document.createElement('form');
    const wrapper = createButton({ ...field, enabled: true });
    form.append(wrapper);
    document.body.append(form);
    await decorate(wrapper);
    const submit = sinon.spy();
    form.addEventListener('submit', submit);
    const fetch = sinon.stub(global, 'fetch');

    wrapper.querySelector('button').click();

    assert.strictEqual(wrapper.querySelector('button').type, 'button');
    assert.strictEqual(wrapper.querySelector('button').disabled, true);
    assert.strictEqual(submit.callCount, 0);
    assert.strictEqual(fetch.callCount, 0);
  });

  it('associates each wallet button with its own status and prototype notice', async () => {
    const wrappers = await Promise.all(['wallet-one', 'wallet-two'].map(async (id) => {
      const wrapper = createButton({ ...field, id });
      await decorate(wrapper);
      document.body.append(wrapper);
      return wrapper;
    }));

    wrappers.forEach((wrapper) => {
      const button = wrapper.querySelector('button');
      const descriptions = button.getAttribute('aria-describedby').split(' ')
        .map((id) => document.getElementById(id));
      assert.strictEqual(descriptions[0], wrapper.querySelector('[role="status"]'));
      assert.ok(descriptions[1].textContent.includes('no identity has been verified'));
    });
  });
});
