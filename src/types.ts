export interface User {
  id: number;
  name: string;
}

export interface Item {
  id: number;
  name: string;
  category: string;
  qty: number;
  min: number | null;
  unit: string;
  note: string;
  updatedAt: number;
}

export interface Movement {
  id: number;
  itemId: number;
  delta: number;
  note: string;
  who: string;
  ts: number;
  /** nome do item (join no servidor) */
  item: string;
  category: string;
  unit: string;
}

export const CATEGORIES = [
  'Cabos e conectores',
  'Periféricos',
  'Toners e suprimentos',
  'Peças e componentes',
  'Equipamentos',
] as const;

export const UNITS = ['un', 'm', 'cx', 'pct'] as const;

export const isLow = (it: Item): boolean => it.min != null && it.qty < it.min;
