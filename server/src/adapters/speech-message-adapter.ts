/**
 * Fake speech-to-text and message adapters (BUILD_SPEC §12, §15).
 * No real speech service is used — B12 is unresolved.
 */

const PHRASE_LIBRARY: Record<string, string> = {
  brake: 'Front brake pads worn to 1.5 mm. Recommend immediate replacement. Rider reported spongy lever feel.',
  chain: 'Chain slack measured 35 mm against a 25 mm specification. Sprocket teeth show hooking. Recommend chain and sprocket kit.',
  oil: 'Engine oil found dark and below the minimum mark. Recommend oil and filter change.',
  electrical: 'Charging voltage measured 12.4 V at 3000 rpm. Regulator rectifier output below specification.',
  tyre: 'Front tyre tread at 1.8 mm with uneven wear on the left shoulder. Rear tyre at 3.1 mm.',
  clutch: 'Clutch slip reported at high load. Free play measured 18 mm against 10 to 15 mm specification.',
  default:
    'Inspected the reported concern, verified operation, and recorded the finding against the corresponding inspection line item.',
};

export function fakeTranscribe(hint: string): string {
  const lower = hint.toLowerCase();
  for (const [key, value] of Object.entries(PHRASE_LIBRARY)) {
    if (key !== 'default' && lower.includes(key)) return value;
  }
  return PHRASE_LIBRARY.default as string;
}

export interface OutboundMessage {
  to: string;
  channel: 'SMS' | 'WHATSAPP';
  template: string;
  body: string;
  link?: string;
}

export function renderTemplate(
  template: string,
  vars: Record<string, string | number>,
): string {
  const templates: Record<string, string> = {
    APPOINTMENT_REMINDER:
      'Reminder: your Royal Enfield {{model}} ({{reg}}) service is booked at {{centre}} on {{when}}. Reply CANCEL to cancel.',
    GATE_TOKEN:
      'Welcome to {{centre}}. Your job token is {{token}}. Your service advisor will meet you shortly.',
    VOC_SELF_LINK:
      'Please share what needs attention on your {{model}} ({{reg}}) before service: {{link}}. This link expires in {{hours}} hours.',
    JOB_CARD_CREATED:
      'Job card {{jc}} created for {{reg}}. Committed delivery: {{pdt}}. Track status in the app.',
    ADDITIONAL_WORK_APPROVAL:
      'Additional work recommended on {{reg}}: {{items}}. View photos and approve here: {{link}}',
    PDT_REVISED:
      'Revised delivery time for {{reg}} is now {{pdt}}. Original commitment {{oldPdt}}. Reason: {{reason}}.',
    READY_FOR_DELIVERY:
      'Your {{model}} ({{reg}}) is ready. Invoice {{invoice}} for {{amount}} is available. Pay and collect your gate pass: {{link}}',
    PAYMENT_RECEIPT:
      'Payment of {{amount}} received for {{reg}}. Receipt {{receipt}}. Gate pass {{gatePass}} is active for 24 hours.',
  };
  const tpl = templates[template] ?? template;
  return tpl.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => String(vars[key] ?? ''));
}
