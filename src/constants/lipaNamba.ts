export const SELCOM_LIPA_NAMBA = '61251618';
export const SELCOM_BUSINESS_NAME = 'NEXTWAVE STORE';
export const MERCHANT_SMS_PHONE = '+255760200072';

export type TillNetworkId = 'vodacom' | 'yas' | 'airtel' | 'halotel';

export interface TillNetworkProcedure {
  id: TillNetworkId;
  label: string;
  shortLabel: string;
  ussd: string;
  accentClass: string;
  activeTabClass: string;
  ringClass: string;
  stepDotClass: string;
  steps: (amountTsh: number) => string[];
}

function formatKiasi(amountTsh: number): string {
  return `${amountTsh.toLocaleString('en-US')} TZS`;
}

export const TILL_NETWORK_PROCEDURES: TillNetworkProcedure[] = [
  {
    id: 'vodacom',
    label: 'Vodacom (M-PESA)',
    shortLabel: 'M-PESA',
    ussd: '*150*00#',
    accentClass: 'text-[#B91C1C] bg-rose-50 border-rose-200',
    activeTabClass: 'bg-rose-50/90 text-[#0A192F] ring-2 ring-[#E60000] shadow-xs',
    ringClass: 'border-l-[3px] border-l-[#E60000]',
    stepDotClass: 'bg-rose-100 text-[#B91C1C]',
    steps: (amountTsh) => [
      'Bonyeza *150*00#',
      'Chagua Lipa kwa M-PESA',
      'Chagua (1) LIPA KWA SIMU',
      'Chagua (1) Ingiza Lipa number',
      'Chagua (6) SELCOM PAY',
      `Weka LIPA NAMBA: ${SELCOM_LIPA_NAMBA}`,
      `Weka kiasi: ${formatKiasi(amountTsh)}`,
      `Weka namba yako ya siri (${SELCOM_BUSINESS_NAME})`,
    ],
  },
  {
    id: 'yas',
    label: 'Mixx by Yas (Tigo)',
    shortLabel: 'Mixx Yas',
    ussd: '*150*01#',
    accentClass: 'text-[#0038A8] bg-blue-50 border-blue-200',
    activeTabClass: 'bg-blue-50/90 text-[#0A192F] ring-2 ring-[#0038A8] shadow-xs',
    ringClass: 'border-l-[3px] border-l-[#0038A8]',
    stepDotClass: 'bg-blue-100 text-[#0038A8]',
    steps: (amountTsh) => [
      'Bonyeza *150*01#',
      'Chagua Lipa kwa simu',
      'Chagua TANQR',
      `Weka LIPA NAMBA: ${SELCOM_LIPA_NAMBA}`,
      `Weka kiasi: ${formatKiasi(amountTsh)}`,
      `Weka namba yako ya siri (${SELCOM_BUSINESS_NAME})`,
    ],
  },
  {
    id: 'airtel',
    label: 'Airtel Money',
    shortLabel: 'Airtel',
    ussd: '*150*60#',
    accentClass: 'text-[#B91C1C] bg-red-50 border-red-200',
    activeTabClass: 'bg-red-50/90 text-[#0A192F] ring-2 ring-[#ED1C24] shadow-xs',
    ringClass: 'border-l-[3px] border-l-[#ED1C24]',
    stepDotClass: 'bg-red-100 text-[#B91C1C]',
    steps: (amountTsh) => [
      'Bonyeza *150*60#',
      'Chagua Lipia Bili',
      'Chagua LIPA KWA SIMU (MITANDAO YOTE)',
      'Chagua TANQR (TIPS)',
      `Ingiza Lipa namba ${SELCOM_LIPA_NAMBA}`,
      `Weka kiasi: ${formatKiasi(amountTsh)}`,
      `Ingiza namba ya siri kuruhusu muamala (${SELCOM_BUSINESS_NAME})`,
    ],
  },
  {
    id: 'halotel',
    label: 'Halotel (Halopesa)',
    shortLabel: 'Halopesa',
    ussd: '*150*88#',
    accentClass: 'text-[#C2410C] bg-orange-50 border-orange-200',
    activeTabClass: 'bg-orange-50/90 text-[#0A192F] ring-2 ring-[#FF6B00] shadow-xs',
    ringClass: 'border-l-[3px] border-l-[#FF6B00]',
    stepDotClass: 'bg-orange-100 text-[#C2410C]',
    steps: (amountTsh) => [
      'Bonyeza *150*88#',
      'Chagua Lipia bidhaa',
      'Chagua 1 PayTanQr',
      `Weka LIPA NAMBA: ${SELCOM_LIPA_NAMBA}`,
      `Weka kiasi: ${formatKiasi(amountTsh)}`,
      `Weka namba yako ya siri (${SELCOM_BUSINESS_NAME})`,
    ],
  },
];

export function sanitizeTillOrderId(network: TillNetworkId, rawReference: string): string {
  const netCode = network.slice(0, 4).toUpperCase();
  const cleanRef = rawReference
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 46);
  const suffix = cleanRef.length >= 3 ? cleanRef : `REF${Date.now().toString().slice(-6)}`;
  return `TILL_${netCode}_${suffix}`.slice(0, 64);
}
