import {
  Car,
  LayoutDashboard,
  Store,
  Users,
  FileText,
  FileCheck,
  Settings,
  ShoppingCart,
  Wallet,
  Bike,
  Landmark,
  BarChart3,
  Building2,
  Megaphone,
  Route,
  ShieldCheck,
  FileSpreadsheet,
  Truck,
  Boxes,
  Crown,
  ReceiptText,
} from 'lucide-react';

export type SidebarGroup = 'operacao' | 'documentos' | 'gestao' | 'sistema';

export const SIDEBAR_GROUPS: { key: SidebarGroup; label: string }[] = [
  { key: 'operacao', label: 'Operação' },
  { key: 'documentos', label: 'Documentos' },
  { key: 'gestao', label: 'Gestão' },
  { key: 'sistema', label: 'Sistema' },
];

export type SidebarMenuItem = {
  icon: typeof LayoutDashboard;
  label: string;
  path: string;
  roles?: string[];
  ownerOnly?: boolean;
  group: SidebarGroup;
};

export const ALL_MENU_ITEMS: SidebarMenuItem[] = [
  { icon: Crown, label: 'Cockpit da Diretoria', path: '/owner-dashboard', roles: ['admin', 'gerente', 'dono_loja'], group: 'operacao' },
  { icon: LayoutDashboard, label: 'Dashboard', path: '/', group: 'operacao' },
  { icon: Car, label: 'Estoque', path: '/vehicles', group: 'operacao' },
  { icon: Store, label: 'Catálogo de Motos', path: '/catalog-control', roles: ['admin', 'gerente'], group: 'operacao' },
  { icon: ShieldCheck, label: 'Vistoria & Laudos', path: '/inspections', group: 'operacao' },
  { icon: ShoppingCart, label: 'Vendas', path: '/sales', group: 'operacao' },
  { icon: Truck, label: 'Logística & Entregas', path: '/logistics', group: 'operacao' },
  { icon: Route, label: 'Vendas Externas', path: '/external-sales', roles: ['admin', 'gerente'], group: 'operacao' },
  { icon: Landmark, label: 'Financiamentos', path: '/financing', roles: ['admin', 'gerente'], group: 'operacao' },
  { icon: FileText, label: 'Contratos', path: '/contracts', roles: ['admin', 'gerente'], group: 'documentos' },
  { icon: ReceiptText, label: 'Recibo de Balcão', path: '/counter-receipts', roles: ['admin'], ownerOnly: true, group: 'documentos' },
  { icon: FileText, label: 'Consignações', path: '/consignments', roles: ['admin', 'gerente'], group: 'documentos' },
  { icon: Building2, label: 'Organização', path: '/organization', roles: ['admin', 'gerente'], group: 'gestao' },
  { icon: Wallet, label: 'Folha de Pagamento', path: '/payroll', roles: ['admin', 'gerente'], group: 'gestao' },
  { icon: Megaphone, label: 'Anúncios', path: '/ads', roles: ['admin', 'gerente'], group: 'gestao' },
  { icon: BarChart3, label: 'Relatórios e Metas', path: '/reports', roles: ['admin', 'gerente'], group: 'gestao' },
  { icon: FileSpreadsheet, label: 'Planilhas', path: '/spreadsheets', roles: ['admin', 'gerente'], group: 'gestao' },
  { icon: ShieldCheck, label: 'Administração', path: '/admin', roles: ['admin', 'gerente'], group: 'gestao' },
  { icon: ReceiptText, label: 'Entrada & Cancelamento NF', path: '/admin?tab=nfs-lojas', roles: ['admin', 'gerente'], group: 'gestao' },
  { icon: Settings, label: 'Configurações', path: '/settings', group: 'sistema' },
];
