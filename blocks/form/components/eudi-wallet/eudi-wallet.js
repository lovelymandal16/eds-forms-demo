export default async function decorate(fieldDiv) {
  const button = fieldDiv.querySelector('button');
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
  notice.textContent = 'UI prototype only. No wallet is connected and no identity has been verified.';

  button.type = 'button';
  button.disabled = true;
  button.textContent = 'Fill from wallet';
  button.setAttribute('aria-describedby', `${status.id} ${notice.id}`);
  fieldDiv.replaceChildren(heading, description, button, status, notice);
  return fieldDiv;
}
