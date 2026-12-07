export default async function decorate(fieldDiv) {
  const button = fieldDiv.querySelector('button');
  fieldDiv.classList.add('eudi-wallet');

  const header = document.createElement('div');
  header.className = 'eudi-wallet-header';
  const icon = document.createElement('span');
  icon.className = 'eudi-wallet-icon';
  icon.setAttribute('aria-hidden', 'true');
  const heading = document.createElement('h3');
  heading.textContent = 'European Digital Identity Wallet';
  header.append(icon, heading);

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
  fieldDiv.replaceChildren(header, description, button, status, notice);
  return fieldDiv;
}
