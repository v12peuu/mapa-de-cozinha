// Domínio compartilhado entre API e interface: tipos de local, unidades, movimentações e permissões.

export const ROLES = ["admin", "manager", "staff"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  admin: "Administrador",
  manager: "Gerente",
  staff: "Funcionário",
};

export const ROLE_HINT: Record<Role, string> = {
  admin: "Configura a cozinha, os itens e os acessos.",
  manager: "Registra movimentações, contagens e ajustes autorizados.",
  staff: "Registra entradas, retiradas, transferências, perdas e contagens.",
};

/** Ações sujeitas a permissão. */
export type Permission =
  | "movement.entry"
  | "movement.withdrawal"
  | "movement.transfer"
  | "movement.loss"
  | "movement.open"
  | "movement.adjustment"
  | "count.submit"
  | "count.apply"
  | "items.manage"
  | "map.manage"
  | "settings.manage"
  | "members.manage";

const STAFF: Permission[] = [
  "movement.entry",
  "movement.withdrawal",
  "movement.transfer",
  "movement.loss",
  "movement.open",
  "count.submit",
];
const MANAGER: Permission[] = [...STAFF, "movement.adjustment", "count.apply", "items.manage"];
const ADMIN: Permission[] = [...MANAGER, "map.manage", "settings.manage", "members.manage"];

const MATRIX: Record<Role, Set<Permission>> = {
  staff: new Set(STAFF),
  manager: new Set(MANAGER),
  admin: new Set(ADMIN),
};

export function can(role: Role | null | undefined, permission: Permission): boolean {
  if (!role) return false;
  return MATRIX[role].has(permission);
}

// ---------------------------------------------------------------- Locais

export const EQUIPMENT_TYPES = [
  "dry_storage",
  "shelf",
  "fridge",
  "freezer",
  "drawer",
  "counter",
  "cold_room",
  "custom",
] as const;
export type EquipmentType = (typeof EQUIPMENT_TYPES)[number];
export type LocationType = EquipmentType | "compartment";

export interface EquipmentSpec {
  label: string;
  plural: string;
  prefix: string;
  /** Pegada padrão no mapa, em células da grade (largura x profundidade). */
  size: [number, number];
  /** Cor de identificação do tipo (não é cor de alerta). */
  tint: string;
  hint: string;
  temperature?: string;
}

export const EQUIPMENT: Record<EquipmentType, EquipmentSpec> = {
  dry_storage: {
    label: "Estoque seco",
    plural: "Estoques secos",
    prefix: "SEC",
    size: [3, 1],
    tint: "#C9A46A",
    hint: "Estante ou despensa para secos e enlatados",
  },
  shelf: {
    label: "Prateleira",
    plural: "Prateleiras",
    prefix: "PRA",
    size: [2, 1],
    tint: "#B7AFA3",
    hint: "Prateleira aberta ou de parede",
  },
  fridge: {
    label: "Geladeira",
    plural: "Geladeiras",
    prefix: "GEL",
    size: [1, 1],
    tint: "#7CC4E8",
    hint: "Refrigerador vertical",
    temperature: "0 a 5 °C",
  },
  freezer: {
    label: "Freezer",
    plural: "Freezers",
    prefix: "FRZ",
    size: [2, 1],
    tint: "#8EA6F5",
    hint: "Freezer horizontal ou vertical",
    temperature: "−18 °C",
  },
  drawer: {
    label: "Gaveta refrigerada",
    plural: "Gavetas refrigeradas",
    prefix: "GAV",
    size: [2, 1],
    tint: "#6FD3C1",
    hint: "Bancada refrigerada com gavetas",
    temperature: "0 a 5 °C",
  },
  counter: {
    label: "Bancada",
    plural: "Bancadas",
    prefix: "BAN",
    size: [2, 1],
    tint: "#A9B4BE",
    hint: "Bancada de inox ou de apoio",
  },
  cold_room: {
    label: "Câmara fria",
    plural: "Câmaras frias",
    prefix: "CAM",
    size: [3, 3],
    tint: "#5B9BD5",
    hint: "Opcional: só se o restaurante tiver",
    temperature: "0 a 4 °C",
  },
  custom: {
    label: "Local personalizado",
    plural: "Locais personalizados",
    prefix: "LOC",
    size: [1, 1],
    tint: "#D2A0C8",
    hint: "Qualquer outro lugar onde algo fica guardado",
  },
};

export const COMPARTMENT_PREFIX = "CMP";

export function locationTypeLabel(type: LocationType): string {
  return type === "compartment" ? "Compartimento" : EQUIPMENT[type].label;
}

// ---------------------------------------------------------------- Unidades

export const UNITS = ["kg", "g", "L", "ml", "un", "pct", "cx", "dz", "lata", "garrafa", "saco", "bandeja"] as const;
export type Unit = (typeof UNITS)[number];

export const UNIT_LABEL: Record<Unit, { short: string; one: string; many: string }> = {
  kg: { short: "kg", one: "quilo", many: "quilos" },
  g: { short: "g", one: "grama", many: "gramas" },
  L: { short: "L", one: "litro", many: "litros" },
  ml: { short: "ml", one: "mililitro", many: "mililitros" },
  un: { short: "un", one: "unidade", many: "unidades" },
  pct: { short: "pct", one: "pacote", many: "pacotes" },
  cx: { short: "cx", one: "caixa", many: "caixas" },
  dz: { short: "dz", one: "dúzia", many: "dúzias" },
  lata: { short: "lata", one: "lata", many: "latas" },
  garrafa: { short: "garrafa", one: "garrafa", many: "garrafas" },
  saco: { short: "saco", one: "saco", many: "sacos" },
  bandeja: { short: "bandeja", one: "bandeja", many: "bandejas" },
};

/** Conversões fixas entre unidades métricas (sempre disponíveis). */
export const METRIC: Partial<Record<Unit, { base: Unit; factor: number }>> = {
  g: { base: "kg", factor: 0.001 },
  ml: { base: "L", factor: 0.001 },
};

// ---------------------------------------------------------------- Movimentações

export const MOVEMENT_TYPES = ["entry", "withdrawal", "transfer", "loss", "open", "count", "adjustment"] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export const MOVEMENT_LABEL: Record<MovementType, { label: string; verb: string; past: string }> = {
  entry: { label: "Entrada", verb: "Registrar entrada", past: "Entrada registrada" },
  withdrawal: { label: "Retirada", verb: "Retirar", past: "Retirada registrada" },
  transfer: { label: "Transferência", verb: "Transferir", past: "Transferência registrada" },
  loss: { label: "Perda", verb: "Registrar perda", past: "Perda registrada" },
  open: { label: "Abertura", verb: "Abrir embalagem", past: "Abertura registrada" },
  count: { label: "Contagem", verb: "Contar", past: "Contagem registrada" },
  adjustment: { label: "Ajuste", verb: "Ajustar saldo", past: "Ajuste registrado" },
};

export const MOVEMENT_PERMISSION: Record<MovementType, Permission> = {
  entry: "movement.entry",
  withdrawal: "movement.withdrawal",
  transfer: "movement.transfer",
  loss: "movement.loss",
  open: "movement.open",
  count: "count.submit",
  adjustment: "movement.adjustment",
};

export const LOSS_REASONS = [
  "Vencido",
  "Estragado",
  "Contaminado",
  "Queda ou acidente",
  "Erro de preparo",
  "Temperatura inadequada",
  "Outro",
] as const;

export const ADJUSTMENT_REASONS = [
  "Divergência na contagem",
  "Erro de digitação anterior",
  "Retirada não registrada",
  "Entrada não registrada",
  "Outro",
] as const;

// ---------------------------------------------------------------- Alertas

export type ExpiryStatus = "expired" | "soon" | "ok" | "none";

export const AREA_COLORS = ["#C8F135", "#7CC4E8", "#F5A97F", "#B79CF5", "#F2D16B", "#6FD3C1", "#F08DB0", "#A9B4BE"];

export const AREA_SUGGESTIONS = [
  "Cozinha quente",
  "Cozinha fria",
  "Estoque",
  "Confeitaria",
  "Pré-preparo",
  "Bar",
  "Salão",
  "Área externa",
];

export const ESTABLISHMENT_KINDS = [
  "Restaurante",
  "Bar",
  "Padaria",
  "Confeitaria",
  "Cozinha industrial",
  "Dark kitchen",
  "Hotel",
  "Outro",
];

export const CATEGORY_SUGGESTIONS = [
  "Carnes",
  "Aves",
  "Peixes e frutos do mar",
  "Laticínios",
  "Hortifrúti",
  "Secos",
  "Molhos e temperos",
  "Bebidas",
  "Congelados",
  "Panificação",
  "Descartáveis",
  "Preparos",
];

export const INGREDIENT_SUGGESTIONS: Array<{ name: string; category: string; unit: Unit }> = [
  { name: "Peito de frango", category: "Aves", unit: "kg" },
  { name: "Carne moída", category: "Carnes", unit: "kg" },
  { name: "Filé mignon", category: "Carnes", unit: "kg" },
  { name: "Salmão", category: "Peixes e frutos do mar", unit: "kg" },
  { name: "Queijo muçarela", category: "Laticínios", unit: "kg" },
  { name: "Leite integral", category: "Laticínios", unit: "L" },
  { name: "Creme de leite", category: "Laticínios", unit: "un" },
  { name: "Manteiga", category: "Laticínios", unit: "kg" },
  { name: "Ovos", category: "Laticínios", unit: "dz" },
  { name: "Tomate", category: "Hortifrúti", unit: "kg" },
  { name: "Cebola", category: "Hortifrúti", unit: "kg" },
  { name: "Alho", category: "Hortifrúti", unit: "kg" },
  { name: "Arroz", category: "Secos", unit: "kg" },
  { name: "Feijão", category: "Secos", unit: "kg" },
  { name: "Farinha de trigo", category: "Secos", unit: "kg" },
  { name: "Azeite", category: "Molhos e temperos", unit: "L" },
  { name: "Batata palito congelada", category: "Congelados", unit: "kg" },
];

// ---------------------------------------------------------------- Plano e assinatura

/** Plano único do Estocaí: tudo liberado, até 3 estabelecimentos; cada estabelecimento a mais é cobrado à parte. */
export const PLAN = {
  name: "Estocaí",
  monthlyCents: 14900,
  /** Anual: 12 meses pelo preço de 10. */
  yearlyCents: 14900 * 10,
  includedEstablishments: 3,
  extraEstablishmentMonthlyCents: 3900,
  extraEstablishmentYearlyCents: 3900 * 10,
  trialDays: 14,
  /** Dias de tolerância depois do vencimento antes de o app entrar em modo consulta. */
  graceDays: 3,
} as const;

export const SUBSCRIPTION_STATUSES = ["trialing", "active", "past_due", "canceled", "courtesy"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const SUBSCRIPTION_STATUS_LABEL: Record<SubscriptionStatus, string> = {
  trialing: "Teste grátis",
  active: "Assinatura ativa",
  past_due: "Pagamento pendente",
  canceled: "Assinatura cancelada",
  courtesy: "Cortesia",
};
