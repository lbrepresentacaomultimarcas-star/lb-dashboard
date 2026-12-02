import {
  Flame,
  CalendarDays,
  Gavel,
  Award,
  BarChart3,
  Bot,
  BrainCircuit,
  CalendarClock,
  ClipboardList,
  IdCard,
  History,
  Inbox,
  Landmark,
  LayoutDashboard,
  LifeBuoy,
  Medal,
  Lightbulb,
  Palette,
  Settings,
  Shield,
  ShoppingCart,
  Sparkles,
  Target,
  Trophy,
  UserCircle,
  Users,
  UsersRound,
  Wallet,
  GraduationCap,
} from "lucide-react";
import type { Papel, SessionUser } from "@/lib/types";
import { temPermissao } from "@/lib/permissions";

export type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  minimo?: Papel;
  /** Só aparece com desafio no ar (o administrador sempre vê). */
  soComDesafio?: boolean;
};

export type NavGroup = {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  items: NavItem[];
  minimo?: Papel;
};

export const NAV: (NavItem | NavGroup)[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  {
    label: "Central de Leads",
    icon: Inbox,
    items: [
      { href: "/central", label: "Fila de Leads", icon: Inbox },
      { href: "/central/painel", label: "Painel do Gestor", icon: BarChart3, minimo: "supervisor" },
    ],
  },
  // "Minha Equipe" mostra a carteira dos outros: exige SUPERVISOR.
  // O Líder é cargo de formação, não de gestão -- ver lib/scope.ts.
  { href: "/equipe", label: "Minha Equipe", icon: UsersRound, minimo: "supervisor" },
  { href: "/analise", label: "Análise Comercial", icon: BrainCircuit, minimo: "admin" },
  { href: "/agenda", label: "Agenda", icon: CalendarDays },
  { href: "/analises", label: "Análise de Propostas", icon: ClipboardList },
  { href: "/perfil", label: "Meu Perfil", icon: IdCard },
  { href: "/ia", label: "Central de IA", icon: Bot, minimo: "admin" },
  {
    label: "Gameficação",
    icon: Trophy,
    items: [
      { href: "/ranking", label: "Rankings", icon: Trophy },
      { href: "/desafio", label: "Desafio", icon: Medal, soComDesafio: true },
      { href: "/performance", label: "Performance", icon: Sparkles },
      { href: "/configuracoes/temporadas", label: "Temporadas", icon: Palette, minimo: "admin" },
      { href: "/configuracoes/personalizacao", label: "Personalização Visual", icon: Palette, minimo: "admin" },
      { href: "/metas", label: "Metas mensais", icon: Target, minimo: "supervisor" },
    ],
  },
  {
    label: "Negócios",
    icon: ShoppingCart,
    items: [
      { href: "/vendas", label: "Vendas", icon: ShoppingCart },
      { href: "/leads", label: "Pipeline / Leads", icon: Sparkles },
      { href: "/recuperacao", label: "Recuperação de Leads", icon: LifeBuoy, minimo: "admin" },
      { href: "/oportunidades", label: "Oportunidades", icon: Lightbulb },
      { href: "/consorcio", label: "Consórcio", icon: Landmark },
      { href: "/lances", label: "Lances e Assembleias", icon: Gavel },
      { href: "/resultados", label: "Resultados LB", icon: Award },
      { href: "/clientes", label: "Clientes", icon: UserCircle },
    ],
  },
  {
    label: "Administrativo",
    icon: Users,
    minimo: "admin",
    items: [
      { href: "/admin/colaboradores", label: "Colaboradores", icon: Shield, minimo: "admin" },
      { href: "/admin/desenvolvimento", label: "Desenvolvimento da equipe", icon: GraduationCap, minimo: "admin" },
      { href: "/admin/equipes", label: "Equipes", icon: Users, minimo: "admin" },
      { href: "/admin/eventos", label: "Evento em destaque", icon: Flame, minimo: "admin" },
      { href: "/admin/producoes", label: "Produções", icon: BarChart3, minimo: "admin" },
      { href: "/admin/fechamento", label: "Fechamento", icon: CalendarClock, minimo: "admin" },
      { href: "/admin/performance", label: "Índice de Performance", icon: Trophy, minimo: "admin" },
      { href: "/vendedores", label: "Vendedores", icon: Users, minimo: "supervisor" },
    ],
  },
  { href: "/financeiro", label: "Financeiro", icon: Wallet, minimo: "coordenador" },
  { href: "/relatorios", label: "Relatórios", icon: BarChart3, minimo: "coordenador" },
  { href: "/historico", label: "Histórico", icon: History },
  { href: "/configuracoes", label: "Configurações", icon: Settings, minimo: "admin" },
];

export function filterNav(session: SessionUser | null, temDesafio = false): (NavItem | NavGroup)[] {
  const pode = (it: NavItem) =>
    (!it.minimo || temPermissao(session, it.minimo)) && (!it.soComDesafio || temDesafio || temPermissao(session, "admin"));
  const out: (NavItem | NavGroup)[] = [];
  for (const entry of NAV) {
    if ("items" in entry) {
      const filhos = entry.items.filter(pode);
      if (filhos.length > 0) out.push({ ...entry, items: filhos });
    } else if (!entry.minimo || temPermissao(session, entry.minimo)) {
      out.push(entry);
    }
  }
  return out;
}
