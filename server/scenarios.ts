// Public synthetic records shared by the voice tools and the agent's scenario guide.
type Text = readonly [english: string, german: string]
interface DemoScenario {
  name: string
  description: string
  label: Text
  question: Text
  records: Record<string, Text>
}
export const scenarios: DemoScenario[] = [
  {
    name: 'get_order_status',
    description: 'Look up delivery status by order number.',
    label: ['Orders', 'Bestellungen'],
    question: ['Where is my order #?', 'Wo ist meine Bestellung #?'],
    records: {
      '1042': [
        'In transit. The parcel is with the courier. Expected delivery in two business days.',
        'Das Paket ist beim Zusteller. Erwartete Lieferung in zwei Werktagen.',
      ],
      '1043': [
        'Delivered yesterday to the collection point. Bring your collection code.',
        'Gestern in der Abholstation zugestellt. Bitte den Abholcode mitbringen.',
      ],
    },
  },
  {
    name: 'check_return',
    description: 'Check return eligibility for an order.',
    label: ['Returns', 'Retouren'],
    question: [
      'Can I return order #?',
      'Kann ich die Bestellung # zurückgeben?',
    ],
    records: {
      '1042': [
        'Awaiting delivery. The return window starts on delivery.',
        'Die Lieferung steht noch aus. Die Rückgabefrist beginnt mit der Zustellung.',
      ],
      '1043': [
        'Eligible for 30 days after delivery. Request a prepaid label through the demo customer portal.',
        'Rückgabe bis 30 Tage nach der Zustellung. Das kostenlose Etikett gibt es im Demo-Kundenportal.',
      ],
    },
  },
  {
    name: 'get_invoice',
    description: 'Look up invoice balance and payment status.',
    label: ['Invoices', 'Rechnungen'],
    question: [
      'How much do I owe on invoice #?',
      'Wie viel ist für Rechnung # noch offen?',
    ],
    records: {
      '7102': [
        'EUR 49.90 outstanding. Payment due in 14 days.',
        '49,90 Euro offen und in 14 Tagen fällig.',
      ],
      '7103': ['EUR 25.00 paid in full.', '25,00 Euro, vollständig bezahlt.'],
    },
  },
  {
    name: 'get_appointment',
    description: 'Look up a scheduled service appointment.',
    label: ['Appointments', 'Termine'],
    question: ['When is my appointment #?', 'Wann findet mein Termin # statt?'],
    records: {
      '3301': [
        'Installation booked for Tuesday, 10:00–12:00 local time.',
        'Installation am Dienstag zwischen 10 und 12 Uhr Ortszeit.',
      ],
      '3302': [
        'Telephone appointment booked for Friday, 14:00 local time.',
        'Telefontermin am Freitag um 14 Uhr Ortszeit.',
      ],
    },
  },
  {
    name: 'get_service_status',
    description: 'Look up a service incident by postal code.',
    label: ['Outages', 'Störungen'],
    question: [
      'Is there an outage in postcode #?',
      'Gibt es eine Störung im Postleitzahlgebiet #?',
    ],
    records: {
      '10115': [
        'Broadband incident INC-41. Engineering is investigating. Next update in one hour.',
        'Breitbandstörung INC-41 wird untersucht. Nächste Meldung in einer Stunde.',
      ],
      '20095': [
        'Service operating normally. No active incident.',
        'Normalbetrieb. Es liegt keine Störung vor.',
      ],
    },
  },
]
