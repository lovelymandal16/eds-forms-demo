import { subscribe } from '../../rules/index.js';
import {
  isWalletPreview,
  loadWalletConfiguration,
  resolveWalletTargets,
  createWalletPresentation,
  readWalletClaims,
  prefillWalletTargets,
} from './wallet-api.js';

export default async function decorate(fieldDiv, field, container, formId) {
  const button = fieldDiv.querySelector('button');
  const preview = isWalletPreview();
  fieldDiv.classList.add('eudi-wallet');

  const heading = document.createElement('h3');
  heading.textContent = 'European Digital Identity Wallet';

  const description = document.createElement('p');
  description.className = 'eudi-wallet-description';
  description.textContent = 'Share selected details from your wallet after your consent.';

  const status = document.createElement('p');
  status.id = `${button.id}-status`;
  status.className = 'eudi-wallet-status';
  status.setAttribute('role', 'status');
  status.textContent = 'Wallet not connected';

  const notice = document.createElement('p');
  notice.id = `${button.id}-notice`;
  notice.className = 'eudi-wallet-notice';
  notice.textContent = preview
    ? 'Author preview POC. Use fictional test credentials only. This is not a production identity check.'
    : 'UI prototype only. No wallet is connected and no identity has been verified.';

  button.type = 'button';
  button.disabled = true;
  button.textContent = 'Fill from wallet';
  button.setAttribute('aria-describedby', `${status.id} ${notice.id}`);
  fieldDiv.replaceChildren(heading, description, button, status, notice);
  if (!preview) return fieldDiv;

  const sharing = document.createElement('div');
  sharing.hidden = true;
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Cancel wallet request';
  cancel.hidden = true;
  fieldDiv.append(sharing, cancel);
  let model;
  let active;
  let qrUrl;
  const clearSharing = () => {
    sharing.replaceChildren();
    sharing.hidden = true;
    if (qrUrl) URL.revokeObjectURL(qrUrl);
    qrUrl = undefined;
  };
  cancel.addEventListener('click', () => {
    active?.abort(new Error('Wallet request cancelled. No fields were changed.'));
  });
  subscribe(fieldDiv, formId, (element, fieldModel, eventType) => {
    if (eventType === 'register') {
      model = fieldModel;
      model.enabled = true;
      status.textContent = 'Ready to request the attributes saved in this form.';
    }
    button.disabled = !model || Boolean(active);
  }, { listenChanges: true });

  button.addEventListener('click', async () => {
    if (active || !model) return;
    active = new AbortController();
    const controller = active;
    const timeout = window.setTimeout(() => {
      controller.abort(new Error('Wallet request expired. Try again.'));
    }, 180000);
    const onPageHide = () => controller.abort(new Error('The form was closed.'));
    window.addEventListener('pagehide', onPageHide, { once: true });
    button.disabled = true;
    cancel.hidden = false;
    status.textContent = 'Reading the saved wallet request configuration...';
    try {
      const config = await loadWalletConfiguration(field, model.form, controller.signal);
      const targets = resolveWalletTargets(model.form, config);
      status.textContent = 'Creating a request with the test verifier...';
      const session = await createWalletPresentation(config, controller.signal);
      qrUrl = URL.createObjectURL(session.qr);
      const qr = document.createElement('img');
      qr.src = qrUrl;
      qr.alt = 'Scan with your test wallet to review the requested attributes.';
      qr.width = 256;
      qr.height = 256;
      const link = document.createElement('a');
      link.href = session.authorizationUri;
      link.textContent = 'Open in wallet';
      sharing.append(qr, document.createElement('br'), link);
      sharing.hidden = false;
      status.textContent = 'Scan the QR code or open your wallet, then review and approve sharing.';
      let completed = false;
      // Poll sequentially; overlapping reads could apply the same presentation twice.
      /* eslint-disable no-await-in-loop */
      while (!completed) {
        controller.signal.throwIfAborted();
        if (!fieldDiv.isConnected) throw new Error('The form was removed. Wallet request stopped.');
        const claims = await readWalletClaims(session, config, controller.signal);
        controller.signal.throwIfAborted();
        if (!fieldDiv.isConnected) throw new Error('The form was removed. Wallet request stopped.');
        if (claims) {
          prefillWalletTargets(targets, claims);
          completed = true;
        } else {
          // Keep the delay abortable so cancellation/expiry stops polling immediately.
          await new Promise((resolve) => {
            let timer;
            const finish = () => {
              window.clearTimeout(timer);
              controller.signal.removeEventListener('abort', finish);
              resolve();
            };
            timer = window.setTimeout(finish, 2000);
            controller.signal.addEventListener('abort', finish, { once: true });
          });
        }
      }
      /* eslint-enable no-await-in-loop */
      status.textContent = 'Your shared test-wallet details have been filled in. Review them before submitting.';
    } catch (error) {
      status.textContent = controller.signal.aborted
        ? controller.signal.reason.message : `Wallet prefill failed: ${error.message}`;
    } finally {
      window.clearTimeout(timeout);
      window.removeEventListener('pagehide', onPageHide);
      clearSharing();
      cancel.hidden = true;
      active = undefined;
      button.disabled = false;
    }
  });
  return fieldDiv;
}
