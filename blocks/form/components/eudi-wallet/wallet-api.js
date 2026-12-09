const VERIFIER = 'https://dev.verifier-backend.eudiw.dev';
const QUERY_ID = 'wallet_prefill';
const FORM_PATH = '/content/forms/af/';

export function isWalletPreview(location = window.location) {
  return /^author-[a-z0-9-]+\.adobeaemcloud\.com$/.test(location.hostname)
    && new URLSearchParams(location.search).get('walletPreview') === 'true';
}

async function request(url, options, signal) {
  return fetch(url, {
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    ...options,
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
}

function assertConfiguration(config, formPath) {
  const { credential, mappings } = config || {};
  const valid = config?.schemaVersion === 1 && config.environment === 'test'
    && config.targetFormPath === formPath
    && ['mso_mdoc', 'dc+sd-jwt'].includes(credential?.format)
    && typeof credential.type === 'string' && credential.type.length > 0
    && Array.isArray(mappings) && mappings.length > 0
    && mappings.every(({ claimPath, targetField }) => Array.isArray(claimPath)
      && claimPath.length > 0 && claimPath.every((part) => typeof part === 'string'
        && part.length > 0 && !['__proto__', 'constructor', 'prototype'].includes(part))
      && typeof targetField?.path === 'string'
      && /^[\w:-]+(?:\/[\w:-]+)*$/.test(targetField.path));
  if (!valid || new Set(mappings.map(({ targetField }) => targetField.path)).size
    !== mappings.length) {
    throw new Error('The saved wallet configuration is invalid or belongs to another form.');
  }
}

export async function loadWalletConfiguration(field, formModel, signal) {
  const formPath = formModel.properties?.['fd:path'];
  const walletPath = field.properties?.['fd:path'];
  if (!isWalletPreview() || !formPath?.startsWith(FORM_PATH)
    || !walletPath?.startsWith(`${formPath}/`)
    || !/^\/[\w:/-]+$/.test(walletPath) || walletPath.split('/').includes('..')) {
    throw new Error('Wallet configuration can only be read from this form in Author preview.');
  }
  const response = await request(`${walletPath}/metadata.1.json`, {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  }, signal);
  if (!response.ok) {
    throw new Error(`Wallet configuration could not be read (HTTP ${response.status}). Check your Author login.`);
  }
  let config;
  try {
    config = JSON.parse((await response.json()).walletPrefill);
  } catch {
    throw new Error('The wallet metadata does not contain a valid saved configuration.');
  }
  assertConfiguration(config, formPath);
  return config;
}

export function resolveWalletTargets(formModel, config) {
  const fields = [];
  const visit = (model) => {
    fields.push(model);
    model.items?.forEach(visit);
  };
  visit(formModel);
  return config.mappings.map(({ claimPath, targetField }) => {
    const path = `${config.targetFormPath}/${targetField.path}`;
    const matches = fields.filter((model) => model.properties?.['fd:path'] === path);
    const target = matches[0];
    if (matches.length !== 1 || target.fieldType !== 'text-input'
      || target.type !== 'string' || target.readOnly || target.enabled === false) {
      throw new Error(`The mapped field "${targetField.path}" must be a unique, editable text field.`);
    }
    return { claimPath, target };
  });
}

export async function createWalletPresentation(config, signal) {
  const nonce = Array.from(
    crypto.getRandomValues(new Uint8Array(32)),
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('');
  const mdoc = config.credential.format === 'mso_mdoc';
  const claims = [...new Map(config.mappings
    .map(({ claimPath }) => [JSON.stringify(claimPath), { path: claimPath }])).values()];
  const body = {
    dcql_query: {
      credentials: [{
        id: QUERY_ID,
        format: config.credential.format,
        meta: mdoc ? { doctype_value: config.credential.type }
          : { vct_values: [config.credential.type] },
        claims,
      }],
    },
    nonce,
    jar_mode: 'by_reference',
    request_uri_method: 'get',
    response_mode: 'direct_post.jwt',
    profile: 'openid4vp',
    intended_use_id: 'TEST-01',
  };
  // The verifier can return the QR for this same transaction; no external QR service is used.
  const response = await request(`${VERIFIER}/ui/presentations/v2`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'image/png' },
    body: JSON.stringify(body),
  }, signal);
  if (!response.ok) {
    throw new Error(`The test verifier could not create a wallet request (HTTP ${response.status}).`);
  }
  const transactionId = response.headers.get('Transaction-Id');
  const authorizationUri = response.headers.get('Authorization-Request-Uri');
  let uri;
  try {
    uri = new URL(authorizationUri);
  } catch {
    throw new Error('The verifier did not return a valid wallet link.');
  }
  if (!transactionId || !['haip-vp:', 'openid4vp:', 'eudi-openid4vp:'].includes(uri.protocol)
    || !uri.searchParams.get('client_id')
    || response.headers.get('Content-Type')?.split(';')[0] !== 'image/png') {
    throw new Error('The verifier response is missing its transaction, client ID, or QR image.');
  }
  return {
    transactionId,
    authorizationUri,
    clientId: uri.searchParams.get('client_id'),
    nonce,
    qr: await response.blob(),
  };
}

export async function readWalletClaims(session, config, signal) {
  const response = await request(`${VERIFIER}/ui/presentations/${encodeURIComponent(session.transactionId)}`, {
    headers: { Accept: 'application/json' },
  }, signal);
  if (response.status === 404) throw new Error('The wallet request expired. Start a new request.');
  const result = await response.json();
  if (response.status === 400 && result.error === 'PresentationNotSubmitted') return null;
  if (!response.ok) throw new Error(`The wallet result could not be read (HTTP ${response.status}).`);
  if (result.error) {
    throw new Error(result.error === 'access_denied'
      ? 'Wallet sharing was declined. No fields were changed.'
      : 'The wallet or verifier rejected this request. No fields were changed.');
  }
  const presentations = result.vp_token?.[QUERY_ID];
  if (!Array.isArray(presentations) || presentations.length !== 1
    || typeof presentations[0] !== 'string' || !presentations[0]) {
    throw new Error('The verifier did not return exactly one supported wallet presentation.');
  }
  const mdoc = config.credential.format === 'mso_mdoc';
  const data = new URLSearchParams(mdoc
    ? { device_response: presentations[0] }
    : { sd_jwt_vc: presentations[0], nonce: session.nonce, audience: session.clientId });
  const validated = await request(`${VERIFIER}/utilities/validations/${mdoc ? 'msoMdoc/deviceResponse' : 'sdJwtVc'}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: data.toString(),
  }, signal);
  if (!validated.ok) {
    throw new Error(`The test verifier could not validate the shared credential (HTTP ${validated.status}). No fields were changed.`);
  }
  const claims = await validated.json();
  if (mdoc) {
    const documents = Array.isArray(claims)
      ? claims.filter(({ docType }) => docType === config.credential.type) : [];
    if (documents.length !== 1 || !documents[0].attributes) {
      throw new Error('The validated document does not match the configured credential type.');
    }
    return documents[0].attributes;
  }
  if (claims?.vct !== config.credential.type) {
    throw new Error('The validated credential does not match the configured credential type.');
  }
  return claims;
}

export function prefillWalletTargets(targets, claims) {
  const assignments = targets.map(({ claimPath, target }) => {
    const value = claimPath.reduce((current, key) => (
      current && Object.hasOwn(current, key) ? current[key] : undefined
    ), claims);
    if (typeof value !== 'string' || !value.trim()) {
      throw new Error('The wallet did not share every mapped text attribute. No fields were changed.');
    }
    if (target.readOnly || target.enabled === false) {
      throw new Error('A mapped field is no longer editable. No fields were changed.');
    }
    return { target, value };
  });
  assignments.forEach(({ target, value }) => {
    target.value = value;
  });
}
