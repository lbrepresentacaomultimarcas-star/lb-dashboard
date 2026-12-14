import type { Metadata } from "next";

/**
 * A ÚNICA PÁGINA QUE O GOOGLE PODE MOSTRAR.
 *
 * O resto do sistema segue `noindex` (layout raiz). Só a tela de login entra
 * na busca, para o novato achar o CRM pesquisando "LB CRM" em vez de depender
 * de alguém mandar o link. Ela não mostra dado nenhum: sem código e senha,
 * ninguém passa daqui.
 */
export const metadata: Metadata = {
  title: { absolute: "LB CRM — Acesso do colaborador | LB Representações" },
  description:
    "Acesso ao LB CRM, o sistema dos consultores da LB Representações Multimarcas Consórcios. Entre com seu código de acesso e senha.",
  alternates: { canonical: "/login" },
  // index: aparece na busca. follow: false — os links desta tela não interessam ao Google.
  robots: { index: true, follow: false },
  openGraph: {
    title: "LB CRM — Acesso do colaborador",
    description: "Sistema dos consultores da LB Representações.",
    url: "/login",
  },
};

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
