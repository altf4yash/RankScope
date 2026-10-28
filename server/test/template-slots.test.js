import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { CALLING_TEMPLATE_SLOTS, knownKinds, suggestTemplates, templateProblem } from '../../client/src/lib/templateSlots.js';
import { fillMessage, sampleValues, variableLabels } from '../../client/src/lib/messageSamples.js';
import { advisorAlert, callbackReminder } from '../src/services/calling/advisor.js';
import { DEFAULT_PROFILE, followupMessages } from '../src/services/calling/rules.js';

const t = (name, variables, status = 'APPROVED', language = 'en') => ({ name, variables, status, language });

describe('calling: WhatsApp templates read from MSG91', () => {
  const approved = [
    t('enquiry_received', 2),
    t('missed_call_followup', 3),
    t('call_details', 2),
    t('advisor_call_alert', 6),
    t('advisor_callback_reminder', 4),
  ];

  test('each empty field gets its template by name', () => {
    assert.deepEqual(suggestTemplates(approved, {}), {
      missed: { name: 'missed_call_followup', language: 'en' },
      details: { name: 'call_details', language: 'en' },
      alert: { name: 'advisor_call_alert', language: 'en' },
      reminder: { name: 'advisor_callback_reminder', language: 'en' },
    });
  });

  test('a field already filled is kept, and its template is not used twice', () => {
    const picks = suggestTemplates(approved, { details: 'my_details', alert: 'advisor_call_alert' });
    assert.equal(picks.details, undefined);
    assert.equal(picks.alert, undefined);
    assert.equal(picks.missed.name, 'missed_call_followup');
  });

  test('only approved templates with the right number of variables are picked', () => {
    const picks = suggestTemplates([t('missed_call_followup', 2), t('advisor_call_alert', 6, 'PENDING'), t('missed_you_hi', 3), t('callback_remind_hi', 4, 'APPROVED', 'hi')], {});
    assert.equal(picks.missed.name, 'missed_you_hi', 'by what its name says, when the known name has the wrong count');
    assert.equal(picks.alert, undefined, 'pending is not approved');
    assert.deepEqual(picks.reminder, { name: 'callback_remind_hi', language: 'hi' });
    assert.equal(picks.details, undefined, 'enquiry-like names are not guessed without "detail"');
  });

  test('a typed name that would be refused says why', () => {
    assert.equal(templateProblem(approved, 'alert', 'advisor_call_alert'), null);
    assert.match(templateProblem(approved, 'alert', 'advisor_alert'), /No template named/);
    assert.match(templateProblem([t('advisor_call_alert', 6, 'PENDING')], 'alert', 'advisor_call_alert'), /pending/);
    assert.match(templateProblem(approved, 'alert', 'call_details'), /has 2 variables; this message sends 6/);
    assert.equal(templateProblem(null, 'alert', 'anything'), null, 'nothing is said before the list is read');
    assert.equal(templateProblem(approved, 'alert', ''), null);
  });

  test('a test send labels and fills each variable with what it truly holds', () => {
    // advisor_callback_reminder as approved: {{2}} after "call Rahul on" is the customer's mobile, not a date
    const reminder = 'Reminder from the AI calling agent: please call {{1}} on {{2}} at {{3}} about their {{4}} enquiry. The full call is in the dashboard. Thank you.';
    const kinds = knownKinds('advisor_callback_reminder', 4);
    assert.deepEqual(variableLabels({ body: reminder, count: 4, kinds }), ['Name', 'Mobile number', 'Date and time', "What it's about"]);
    const values = sampleValues({ body: reminder, count: 4, kinds, topic: 'motor' });
    assert.equal(values[1], '98123 45678');
    assert.equal(values[3], 'motor');
    assert.equal(knownKinds('advisor_callback_reminder', 3), null, 'a template with another count is not trusted');
    // Any other template is read from its words: "on {{2}} at {{3}}" is a date, then a time
    const other = 'Hi {{1}}, your visit is on {{2}} at {{3}}. See you - Acme';
    assert.deepEqual(variableLabels({ body: other, count: 3 }), ['Name', 'Date', 'Time']);
    assert.equal(sampleValues({ body: other, count: 3 })[2], '4:30 PM');
    assert.equal(fillMessage('Hi {#alp#}, about your {#alp#} enquiry', ['Rahul', 'pet insurance']), 'Hi Rahul, about your pet insurance enquiry');
  });

  test('the slots expect as many values as the calling agent sends', () => {
    const slots = Object.fromEntries(CALLING_TEMPLATE_SLOTS.map((slot) => [slot.key, slot.variables]));
    const call = { phone: '9876543210', name: 'Asha', outcome: 'interested', summary: 'Wants a quote.' };
    assert.equal(advisorAlert({ call, topic: 'Health' }).whatsappParams.length, slots.alert);
    assert.equal(callbackReminder({ callback: { phone: '9876543210', name: 'Asha', dueAt: '2026-10-28T06:30:00Z', topic: 'Health' } }).whatsappParams.length, slots.reminder);
    const profile = { ...DEFAULT_PROFILE, followups: { ...DEFAULT_PROFILE.followups, whatsapp: true, whatsappTemplate: 'missed_call_followup' } };
    assert.equal(followupMessages({ call, profile, brandName: 'Acme', categoryLabel: '' }).whatsapp.params.length, slots.missed);
    assert.equal(slots.details, 2, 'advisor.js sends name and topic with the details');
  });
});
