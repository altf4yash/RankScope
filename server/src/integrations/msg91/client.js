import { ConnectorError, classifyNetworkError, classifyStatus } from '../connector.js';

/**
 * MSG91: WhatsApp templates and SMS through the site's own MSG91 company (one AuthKey per company).
 *
 * Plain `fetch`, no SDK, like every provider here. The request shapes live in this file only, so when MSG91
 * changes a field it is one place to fix. A send that may have reached MSG91 (a timeout, a 5xx, a reset)
 * throws a `ConnectorError` with `ambiguous: true` and is never retried by the caller: the person may
 * already have the message. Nothing here logs or returns the AuthKey.
 */

export const WHATSAPP_SEND_URL = 'https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/';
export const WHATSAPP_TEMPLATES_URL = 'https://control.msg91.com/api/v5/whatsapp/get-template-client/';
// A free-text reply inside WhatsApp's 24-hour window (the customer wrote first); no template needed
export const WHATSAPP_SESSION_URL = 'https://control.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/';
export const SMS_FLOW_URL = 'https://control.msg91.com/api/v5/flow/';
// Adds an SMS template (a DLT-approved text mapped to its DLT template ID) to the MSG91 company
export const SMS_ADD_TEMPLATE_URL = 'https://control.msg91.com/api/v5/sms/addTemplate';
// Submits a WhatsApp template for Meta's review (the body is built by services/messaging/templates.js)
export const WHATSAPP_CREATE_TEMPLATE_URL = 'https://control.msg91.com/api/v5/whatsapp/client-panel-template/';
const TIMEOUT_MS = 20_000;

/**
 * The bulk-send body for one template to one number. MSG91 names the values by where they go in the
 * template: body_1, body_2…, and button_1 for a dynamic URL button. Pure.
 */
export function whatsappTemplateBody({ integratedNumber, to, template, language = 'en', params = [], namespace = null, buttonParam = null }) {
  const components = Object.fromEntries(params.map((value, index) => [`body_${index + 1}`, { type: 'text', value: String(value) }]));
  if (buttonParam != null) components.button_1 = { subtype: 'url', type: 'text', value: String(buttonParam) };
  return {
    integrated_number: String(integratedNumber),
    content_type: 'template',
    payload: {
      messaging_product: 'whatsapp',
      type: 'template',
      template: {
        name: template,
        language: { code: language, policy: 'deterministic' },
        ...(namespace ? { namespace } : {}),
        to_and_components: [{ to: [String(to)], components }],
      },
    },
  };
}

/**
 * The body for a free-text WhatsApp reply. Only valid while the customer's last message is under 24 hours
 * old: the caller checks the window, MSG91 and Meta refuse it after. Pure.
 */
export function whatsappTextBody({ integratedNumber, to, text }) {
  return { integrated_number: String(integratedNumber), recipient_number: String(to), content_type: 'text', text: String(text) };
}

/** The SMS (Flow) body: one recipient, its variables named as in the MSG91 template (var1, var2…). Pure. */
export function smsFlowBody({ templateId, to, variables = {}, shortUrl = false }) {
  return { template_id: String(templateId), short_url: shortUrl ? '1' : '0', recipients: [{ mobiles: String(to), ...variables }] };
}

/** Finds MSG91's reference for a request in whatever shape the answer came. Pure. */
export function requestIdOf(answer) {
  if (!answer || typeof answer !== 'object') return null;
  const candidates = [answer.request_id, answer.requestId, answer.data?.request_id, answer.data?.requestId, answer.data?.uuid, answer.uuid];
  // The SMS Flow API answers `{ type: 'success', message: '<request id>' }`
  if (answer.type === 'success' && typeof answer.message === 'string' && /^[0-9a-f]{16,}$/i.test(answer.message)) candidates.push(answer.message);
  if (typeof answer.data === 'string' && /^[0-9a-f-]{16,}$/i.test(answer.data)) candidates.push(answer.data);
  const found = candidates.find((value) => value != null && String(value).trim());
  return found == null ? null : String(found);
}

/** Did MSG91 say no inside a 200? Returns the reason in words, or null. Pure. */
export function refusalOf(answer) {
  if (!answer || typeof answer !== 'object') return null;
  const failed = answer.hasError === true || answer.status === 'fail' || answer.status === 'error' || answer.type === 'error';
  if (!failed) return null;
  const errors = answer.errors ?? answer.error ?? answer.message ?? answer.data;
  if (Array.isArray(errors)) return errors.map((item) => (typeof item === 'string' ? item : item?.message ?? JSON.stringify(item))).join('; ') || 'MSG91 refused the request.';
  if (errors && typeof errors === 'object') return errors.message ?? JSON.stringify(errors).slice(0, 300);
  return String(errors || 'MSG91 refused the request.').slice(0, 300);
}

async function call(url, { method = 'GET', authkey, body = null, form = null, fetchImpl = fetch }) {
  if (!authkey) throw new ConnectorError('No MSG91 AuthKey is saved for this site (Messaging → Settings).');
  let response;
  try {
    // A form goes as multipart (fetch sets its boundary); anything else as JSON
    const payload = form ? Object.entries(form).reduce((data, [key, value]) => (value == null ? data : (data.append(key, String(value)), data)), new FormData()) : body ? JSON.stringify(body) : undefined;
    response = await fetchImpl(url, {
      method,
      headers: { authkey, accept: 'application/json', ...(body && !form ? { 'content-type': 'application/json' } : {}) },
      body: payload,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const kind = classifyNetworkError(err);
    throw new ConnectorError(kind.ambiguous ? 'MSG91 did not answer in time; the message may or may not have been sent.' : 'Could not reach MSG91.', kind);
  }
  const text = await response.text();
  let answer = null;
  try {
    answer = text ? JSON.parse(text) : null;
  } catch {
    answer = { raw: text.slice(0, 300) };
  }
  if (!response.ok) {
    const kind = classifyStatus(response.status);
    const reason = refusalOf({ hasError: true, ...(answer ?? {}) }) ?? `HTTP ${response.status}`;
    const words = response.status === 401 || response.status === 403 ? `MSG91 refused the AuthKey (${reason}). Check it in Messaging → Settings.` : `MSG91 answered ${response.status}: ${reason}`;
    throw new ConnectorError(words, { ...kind, status: response.status });
  }
  const refused = refusalOf(answer);
  if (refused) throw new ConnectorError(`MSG91 refused it: ${refused}`, { status: response.status, details: answer });
  return answer;
}

/** Sends one approved WhatsApp template. Returns `{ requestId, answer }`. */
export async function sendWhatsappTemplate({ authkey, fetchImpl, ...message }) {
  const answer = await call(WHATSAPP_SEND_URL, { method: 'POST', authkey, body: whatsappTemplateBody(message), fetchImpl });
  return { requestId: requestIdOf(answer), answer };
}

/** Sends one free-text WhatsApp reply inside the 24-hour window. Returns `{ requestId, answer }`. */
export async function sendWhatsappText({ authkey, fetchImpl, ...message }) {
  const answer = await call(WHATSAPP_SESSION_URL, { method: 'POST', authkey, body: whatsappTextBody(message), fetchImpl });
  return { requestId: requestIdOf(answer), answer };
}

/** Sends one DLT-approved SMS through an MSG91 template (Flow). Returns `{ requestId, answer }`. */
export async function sendSms({ authkey, fetchImpl, ...message }) {
  const answer = await call(SMS_FLOW_URL, { method: 'POST', authkey, body: smsFlowBody(message), fetchImpl });
  return { requestId: requestIdOf(answer), answer };
}

/**
 * Submits a WhatsApp template; Meta reviews it (minutes to a day) and its status is read back from the template
 * list. A repeat with the same name is refused by Meta, so a timeout here is safe to check, not to fear.
 * Returns `{ providerId, answer }`.
 */
export async function createWhatsappTemplate({ authkey, fetchImpl, body }) {
  const answer = await call(WHATSAPP_CREATE_TEMPLATE_URL, { method: 'POST', authkey, body, fetchImpl });
  const providerId = answer?.data?.template_id ?? answer?.data?.id ?? answer?.template_id ?? answer?.id ?? null;
  return { providerId: providerId == null ? null : String(providerId), answer };
}

/**
 * Adds a DLT-approved SMS template to the MSG91 company, so it can be sent through Flow. `template` is the text
 * with MSG91's ##var1##… placeholders. MSG91 checks it against DLT itself. Returns `{ providerId, answer }`.
 */
export async function createSmsTemplate({ authkey, fetchImpl, template, senderId, name, dltTemplateId, smsType = 'NORMAL' }) {
  const answer = await call(SMS_ADD_TEMPLATE_URL, {
    method: 'POST',
    authkey,
    form: { template, sender_id: senderId, template_name: name, dlt_template_id: dltTemplateId, smsType },
    fetchImpl,
  });
  const providerId = answer?.data?.template_id ?? answer?.data?.id ?? answer?.template_id ?? null;
  return { providerId: providerId == null ? null : String(providerId), answer };
}

/** The WhatsApp templates on an integrated number, as MSG91 returns them (read with `readTemplates`). */
export async function fetchWhatsappTemplates({ authkey, integratedNumber, fetchImpl }) {
  return call(`${WHATSAPP_TEMPLATES_URL}${encodeURIComponent(String(integratedNumber))}`, { authkey, fetchImpl });
}

const BODY_VARIABLE = /\{\{\s*(\d+)\s*\}\}/g;

/**
 * Templates from MSG91's answer, whatever its exact shape: `[{ name, language, status, category, body,
 * variables, namespace, buttons }]`, one per name and language. Pure.
 */
export function readTemplates(answer) {
  const list = Array.isArray(answer) ? answer : Array.isArray(answer?.data) ? answer.data : Array.isArray(answer?.data?.data) ? answer.data.data : Array.isArray(answer?.templates) ? answer.templates : [];
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object' || !item.name) continue;
    const languages = Array.isArray(item.languages) && item.languages.length ? item.languages : [item];
    for (const lang of languages) {
      const parts = Array.isArray(lang.code) ? lang.code : Array.isArray(lang.components) ? lang.components : Array.isArray(item.components) ? item.components : [];
      const bodyPart = parts.find((part) => String(part?.type).toUpperCase() === 'BODY');
      const body = String(bodyPart?.text ?? lang.body ?? item.body ?? '');
      const numbers = [...body.matchAll(BODY_VARIABLE)].map((match) => Number(match[1]));
      const buttonsPart = parts.find((part) => String(part?.type).toUpperCase() === 'BUTTONS');
      out.push({
        name: String(item.name),
        language: String(lang.language ?? lang.code_name ?? item.language ?? 'en'),
        status: String(lang.status ?? item.status ?? '').toUpperCase() || 'UNKNOWN',
        category: String(lang.category ?? item.category ?? '').toUpperCase() || null,
        body,
        variables: numbers.length ? Math.max(...numbers) : 0,
        namespace: item.namespace ?? lang.namespace ?? null,
        reason: lang.rejected_reason ?? lang.rejection_reason ?? item.rejected_reason ?? item.reason ?? null,
        buttons: (buttonsPart?.buttons ?? []).map((button) => ({ type: String(button.type ?? '').toUpperCase(), text: button.text ?? '', url: button.url ?? null, phone: button.phone_number ?? null })),
      });
    }
  }
  return out;
}
