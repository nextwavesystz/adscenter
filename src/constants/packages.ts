export type PackageId = 'starter' | 'pro' | 'vip';

export interface CommissionSchedule {
  level1: number;
  level2: number;
  level3: number;
}

export interface PaymentPackage {
  id: PackageId;
  rank: number;
  name: string;
  subtitle: string;
  priceTsh: number;
  badge?: string;
  commissions: CommissionSchedule;
  perks: string[];
}

export const PACKAGE_RANK: Record<PackageId, number> = {
  starter: 1,
  pro: 2,
  vip: 3,
};

export const PACKAGE_COMMISSIONS: Record<PackageId, CommissionSchedule> = {
  starter: { level1: 12000, level2: 3000, level3: 2000 },
  pro: { level1: 19000, level2: 4000, level3: 3000 },
  vip: { level1: 35000, level2: 5000, level3: 4000 },
};

export const PAYMENT_PACKAGES: PaymentPackage[] = [
  {
    id: 'starter',
    rank: 1,
    name: 'Package ya Kwanza',
    subtitle: 'Kifurushi cha Msingi',
    priceTsh: 20000,
    commissions: PACKAGE_COMMISSIONS.starter,
    perks: [
      'Akaunti binafsi yenye Login na maendeleo yako',
      'Kipato cha video zote za wafanyabiashara',
      'Kamisheni za Level 1, Level 2, na Level 3',
    ],
  },
  {
    id: 'pro',
    rank: 2,
    name: 'Package ya Pili',
    subtitle: 'Kifurushi cha Kati',
    priceTsh: 30000,
    badge: 'Maarufu',
    commissions: PACKAGE_COMMISSIONS.pro,
    perks: [
      'Akaunti binafsi yenye ufuatiliaji wa hatua',
      'Kipato cha video zote za wafanyabiashara',
      'Uhakiki wa haraka wa miamala yako',
    ],
  },
  {
    id: 'vip',
    rank: 3,
    name: 'Package ya Tatu',
    subtitle: 'Kifurushi cha Juu',
    priceTsh: 50000,
    badge: 'Bora Zaidi',
    commissions: PACKAGE_COMMISSIONS.vip,
    perks: [
      'Akaunti ya juu yenye kipaumbele cha malipo',
      'Kipato cha video zote za wafanyabiashara',
      'Kamisheni za Level 1, Level 2, na Level 3',
    ],
  },
];

export function getPackageById(id: PackageId): PaymentPackage {
  return PAYMENT_PACKAGES.find((p) => p.id === id) ?? PAYMENT_PACKAGES[0];
}

export function canUpgradePackage(currentId: PackageId, targetId: PackageId): boolean {
  return PACKAGE_RANK[targetId] > PACKAGE_RANK[currentId];
}
