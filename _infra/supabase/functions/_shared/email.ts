// Modelo do e-mail do ingresso. HTML em tabelas e estilos inline (compatível com Gmail, Outlook e celular).
// As imagens dos QR codes vão como anexos inline (cid:qr0, cid:qr1...). Os logos vêm do site.

export type IngressoEmail = { codigo: string; tipo: string };
export type DadosEmail = {
  nome: string;
  ingressos: IngressoEmail[];
  link: string;          // página dos ingressos
  site: string;          // https://aulaopilatesverao.ymnegocios.com.br
  suporte?: string;      // WhatsApp só dígitos, com DDI
  qrSrc?: (i: number) => string; // para pré-visualização; no envio real é cid:qrN
};

const NOMES: Record<string, string> = { participante: "Participante", visitante: "Visitante" };
const INCLUI: Record<string, string> = {
  participante: "Aulão, aula coletiva surpresa, kit de boas-vindas, café da manhã e sorteios",
  visitante: "Acesso ao evento e café da manhã (sem aulas, kit e sorteios)",
};

const esc = (v: string) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

const fone = (d: string) => {
  const n = d.replace(/^55/, "");
  return n.length === 11 ? `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}` : d;
};

export function assuntoEmail(qtd: number) {
  return qtd > 1 ? `Seus ${qtd} ingressos: Aulão de Pilates - Edição Verão` : "Seu ingresso: Aulão de Pilates - Edição Verão";
}

export function montarEmail(d: DadosEmail) {
  const qtd = d.ingressos.length;
  const primeiro = esc(String(d.nome).trim().split(/\s+/)[0] || "");
  const src = d.qrSrc ?? ((i: number) => `cid:qr${i}`);
  const F = "font-family:Arial,Helvetica,sans-serif;";

  const cartoes = d.ingressos.map((g, i) => `
  <tr><td style="padding:0 24px 16px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:2px dashed #F2925A;border-radius:16px;background:#FFFFFF">
      <tr><td style="padding:18px 18px 6px;text-align:center;${F}">
        <span style="display:inline-block;background:${g.tipo === "participante" ? "#1E3A5F" : "#FBE3D2"};color:${g.tipo === "participante" ? "#FFFFFF" : "#8A3A12"};font:700 12px Arial,sans-serif;letter-spacing:1px;text-transform:uppercase;padding:4px 12px;border-radius:99px">${esc(NOMES[g.tipo] ?? g.tipo)}</span>
        <div style="${F}font-size:13px;color:#6B7280;margin-top:6px">Ingresso ${i + 1} de ${qtd}</div>
      </td></tr>
      <tr><td style="text-align:center;padding:4px 18px">
        <img src="${src(i)}" width="180" height="180" alt="QR code do ingresso ${esc(g.codigo)}" style="display:block;margin:0 auto;border:0">
      </td></tr>
      <tr><td style="text-align:center;padding:4px 18px 18px;${F}">
        <div style="font:700 22px 'Courier New',monospace;letter-spacing:3px;color:#1B2433">${esc(g.codigo)}</div>
        <div style="${F}font-size:12px;color:#6B7280;margin-top:6px">${esc(INCLUI[g.tipo] ?? "")}</div>
      </td></tr>
    </table>
  </td></tr>`).join("");

  const suporte = d.suporte
    ? `Algum problema? Fale com a gente no WhatsApp <a href="https://wa.me/${esc(d.suporte)}" style="color:#B8501E;font-weight:700">${fone(d.suporte)}</a>.`
    : "Algum problema? Responda este e-mail.";

  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${assuntoEmail(qtd)}</title></head>
<body style="margin:0;padding:0;background:#F3EDE4">
<div style="display:none;max-height:0;overflow:hidden">Pagamento confirmado. ${qtd > 1 ? `Seus ${qtd} QR codes de entrada` : "Seu QR code de entrada"} para sábado, 23/01, na Arena Comercial.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3EDE4"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FBF4EA;border-radius:20px;overflow:hidden">

  <tr><td style="background:#1E3A5F;padding:24px;text-align:center">
    <img src="${d.site}/img/logo-nayara-email.png" width="72" height="72" alt="Nayara Cortez Fisioterapia &amp; Pilates" style="display:block;margin:0 auto 10px;border:0">
    <div style="font:800 24px Arial,sans-serif;color:#FFFFFF;letter-spacing:1px">AULÃO <span style="font-weight:400;font-size:15px">de</span> PILATES</div>
    <div style="font:italic 18px Georgia,serif;color:#FFC98F;margin-top:2px">edição verão</div>
  </td></tr>

  <tr><td style="padding:24px 24px 8px;${F}color:#1B2433">
    <div style="display:inline-block;background:#E3F4E8;color:#1D6B3A;font:700 13px Arial,sans-serif;padding:6px 12px;border-radius:99px">&#10003; Pagamento confirmado</div>
    <h1 style="${F}font-size:22px;color:#1E3A5F;margin:14px 0 6px">Oi, ${primeiro}! ${qtd > 1 ? "Seus ingressos estão aqui." : "Seu ingresso está aqui."}</h1>
    <p style="${F}font-size:15px;line-height:1.5;margin:0">${qtd > 1 ? `São ${qtd} QR codes, um para cada pessoa. Encaminhe para quem vai com você ou mostre todos na entrada.` : "Mostre este QR code na entrada, no celular ou impresso."}</p>
  </td></tr>

  <tr><td style="padding:16px 24px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FFFFFF;border-radius:14px">
      <tr><td style="padding:14px 16px;${F}font-size:14px;color:#1B2433;line-height:1.6">
        <b style="color:#1E3A5F">&#128197; Sábado, 23/01/2027</b> · chegada a partir das 7h30<br>
        <b style="color:#1E3A5F">&#128205; Arena Comercial</b> · R. Américo Magalhães, 375 · Barreiro, BH<br>
        <a href="https://www.google.com/maps/search/?api=1&amp;query=R.+Am%C3%A9rico+Magalh%C3%A3es,+375+-+Barreiro,+Belo+Horizonte" style="color:#B8501E;font-weight:700">Abrir no mapa</a>
      </td></tr>
    </table>
  </td></tr>

  ${cartoes}

  <tr><td style="padding:4px 24px 20px;text-align:center">
    <a href="${d.link}" style="display:inline-block;background:#F2925A;color:#1B2433;${F}font-weight:700;font-size:15px;text-decoration:none;padding:14px 26px;border-radius:99px">Abrir ingressos no celular</a>
  </td></tr>

  <tr><td style="padding:0 24px 20px;${F}font-size:14px;color:#1B2433;line-height:1.55">
    <b style="color:#1E3A5F">Para o dia:</b> protetor solar, roupa confortável, óculos de sol ou boné. A garrafinha de água e o tatame são por nossa conta.<br>
    <span style="color:#6B7280;font-size:13px">Cada QR code vale uma entrada. Na recepção você recebe a pulseira de identificação.</span>
  </td></tr>

  <tr><td style="padding:0 24px 24px;${F}font-size:13px;color:#4B5563;line-height:1.5">${suporte}</td></tr>

  <tr><td style="background:#0E1A2B;padding:20px 24px;text-align:center">
    <div style="${F}font-size:12px;color:#B9C3D0;margin-bottom:8px">Realização: Nayara Cortez Fisioterapia &amp; Pilates</div>
    <a href="https://ymnegocios.com.br/?utm_source=aulao-pilates&amp;utm_medium=email" style="text-decoration:none;color:#B9C3D0">
      <div style="${F}font-size:11px;color:#B9C3D0;margin-bottom:6px">Desenvolvido por</div>
      <img src="${d.site}/img/logo-ym-email.png" width="150" height="47" alt="YM Marketing &amp; Negócios" style="display:block;margin:0 auto;border:0">
    </a>
  </td></tr>

</table>
</td></tr></table>
</body></html>`;
}
