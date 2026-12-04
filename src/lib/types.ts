import type { LocationType, MovementType, Role, SubscriptionStatus } from "@shared/domain";

export interface Me {
  user: { id: string; name: string; email: string; isOwner?: boolean } | null;
  establishments: Array<{
    id: string;
    name: string;
    role: Role;
    kind: string;
    city: string | null;
    onboardingStep: number;
  }>;
}

export interface Establishment {
  id: string;
  name: string;
  kind: string;
  city: string | null;
  timezone: string;
  expiryWarningDays: number;
  mapCols: number;
  mapRows: number;
  onboardingStep: number;
  today: string;
  role: Role;
  billing: EstablishmentBilling;
}

export interface EstablishmentBilling {
  ownerIsYou: boolean;
  status: SubscriptionStatus;
  writable: boolean;
  readOnly: boolean;
  trialDaysLeft: number | null;
}

export interface Billing {
  plan: string;
  status: SubscriptionStatus;
  billingCycle: "monthly" | "yearly";
  trialEndsAt: string;
  trialDaysLeft: number | null;
  currentPeriodEnd: string | null;
  includedEstablishments: number;
  extraEstablishments: number;
  establishmentLimit: number;
  establishmentsUsed: number;
  priceCents: number;
  writable: boolean;
  readOnly: boolean;
  enforced: boolean;
  checkout: { monthly: string | null; yearly: string | null; extra: string | null } | null;
}

export interface Area {
  id: string;
  name: string;
  color: string;
  sort: number;
  equipmentCount: number;
}

export interface LocationStats {
  itemCount: number;
  lotCount: number;
  expired: number;
  soon: number;
  low: number;
  divergences: number;
}

export interface Location {
  id: string;
  type: LocationType;
  name: string;
  code: string;
  qrToken: string;
  areaId: string | null;
  parentId: string | null;
  posX: number;
  posZ: number;
  rot: number;
  sizeW: number;
  sizeD: number;
  sort: number;
  stats?: LocationStats | null;
}

export type ExpiryStatus = "expired" | "soon" | "ok" | "none";

export interface StockLine {
  lotId: string;
  lotCode: string;
  lotQrToken: string;
  itemId: string;
  itemName: string;
  category: string;
  baseUnit: string;
  quantity: number;
  expiresAt: string | null;
  openedAt: string | null;
  receivedAt: string;
  supplier: string | null;
  status: ExpiryStatus;
  daysLeft: number | null;
  locationId: string;
  locationName: string;
  equipmentId: string;
  equipmentName: string;
  equipmentType: string;
  areaId: string | null;
}

export interface Item {
  id: string;
  name: string;
  category: string;
  baseUnit: string;
  minQty: number | null;
  total: number;
  lotCount: number;
  locationCount: number;
  nextExpiry: string | null;
  expired: number;
  soon: number;
  low: boolean;
  shelfLifeDays: number | null;
  openedShelfLifeDays: number | null;
  notes: string | null;
  units: Array<{ unit: string; factor: number }>;
  locationIds: string[];
}

export interface Movement {
  id: string;
  groupId: string;
  type: MovementType;
  itemId: string;
  itemName: string;
  baseUnit: string;
  lotId: string | null;
  lotCode: string | null;
  toLotId: string | null;
  toLotCode: string | null;
  fromLocationId: string | null;
  fromLocation: string | null;
  toLocationId: string | null;
  toLocation: string | null;
  quantity: number;
  delta: number;
  inputQuantity: number | null;
  inputUnit: string | null;
  balanceAfter: number | null;
  countedQuantity: number | null;
  reason: string | null;
  notes: string | null;
  userId: string;
  userName: string;
  createdAt: string;
}

export interface Divergence {
  id: string;
  itemId: string;
  itemName: string;
  lotId: string;
  lotCode: string;
  locationId: string;
  locationName: string;
  equipmentId: string;
  expected: number;
  counted: number;
  baseUnit: string;
  countedBy: string;
  createdAt: string;
}

export interface Alerts {
  expired: StockLine[];
  soon: StockLine[];
  low: Item[];
  divergences: Divergence[];
}

export interface Dashboard {
  alerts: Alerts;
  locationStats: Record<string, LocationStats>;
  recent: Movement[];
  totals: { items: number; equipment: number; lots: number; movements24h: number };
}

export interface LocationDetail {
  location: Location & {
    areaName: string | null;
    areaColor: string | null;
    parentName: string | null;
    parentType: string | null;
  };
  children: Location[];
  stock: StockLine[];
  movements: Movement[];
  stats: LocationStats | null;
  allowedItems: Array<{ id: string; name: string; baseUnit: string; category: string }>;
}

export interface LotDetail {
  lot: {
    id: string;
    code: string;
    qrToken: string;
    itemId: string;
    itemName: string;
    category: string;
    baseUnit: string;
    receivedQty: number;
    receivedUnit: string;
    receivedQtyBase: number;
    receivedAt: string;
    expiresAt: string | null;
    openedAt: string | null;
    supplier: string | null;
    supplierLot: string | null;
    notes: string | null;
    parentLotId: string | null;
    parentCode: string | null;
    createdBy: string | null;
    createdAt: string;
    status: ExpiryStatus;
    daysLeft: number | null;
  };
  balances: Array<{
    locationId: string;
    quantity: number;
    locationName: string;
    code: string;
    equipmentId: string;
    equipmentType: string;
  }>;
  children: Array<{ id: string; code: string }>;
  movements: Movement[];
}

export interface MovementResult {
  groupId: string;
  type: MovementType;
  item: { id: string; name: string; baseUnit: string };
  lines: Array<{
    lotId: string;
    lotCode: string;
    expiresAt: string | null;
    quantity: number;
    fromLocation: string | null;
    toLocation: string | null;
  }>;
  locationTotal: number;
  locationName: string;
  itemTotal: number;
  message: string;
  replayed?: boolean;
}

export interface Member {
  id: string;
  name: string;
  email: string | null;
  role: Role;
  active: boolean;
  createdAt: string;
  lastMovementAt: string | null;
}

export interface Invitation {
  id: string;
  email: string;
  role: Role;
  createdAt: string;
  expiresAt: string;
  expired: boolean;
  invitedBy: string;
}

export interface CountSheetLine {
  lotId: string;
  lotCode: string;
  itemId: string;
  itemName: string;
  category: string;
  baseUnit: string;
  expiresAt: string | null;
  locationId: string;
  locationName: string;
  equipmentId: string;
  equipmentName: string;
  expected: number;
}

export interface SearchResult {
  locations: Array<{ id: string; name: string; code: string; type: LocationType; parentName: string | null }>;
  items: Array<{ id: string; name: string; category: string; baseUnit: string }>;
  lots: Array<{ id: string; code: string; itemName: string; expiresAt: string | null }>;
}
