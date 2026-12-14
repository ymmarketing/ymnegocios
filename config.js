// Configuração do site. A chave "anon" é pública por natureza; a service role NUNCA vai aqui.
// vendasAbertas: false → botões abrem a lista de espera. Mudar para true quando o Mercado Pago estiver configurado.
// suporteWhatsApp: só dígitos com DDI (ex.: 5531999999999). Aparece nas telas de pagamento, erro e ingresso.
window.CONFIG = {
  supabaseUrl: "https://vddoeczjnvihxgjrbvtf.supabase.co",
  supabaseAnonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZkZG9lY3pqbnZpaHhnanJidnRmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4NDM2NzIsImV4cCI6MjExMjQxOTY3Mn0.7lHHchLi2sZm2X2ujG8O82_G9aDfuTN7bcLmJzbV4Uc",
  precoParticipante: 59.90,
  precoVisitante: 15,
  precoStand: 150,
  maxPorCompra: 5,
  // Cartão: taxa do Mercado Pago repassada ao cliente (precisa ser igual à TAXA_CARTAO da função criar-pedido)
  taxaCartao: 0.0498,
  maxParcelas: 5,
  vendasAbertas: true,
  suporteWhatsApp: "5531975073862",
};

// Modo teste interno (só a YM usa): ?teste=ym abre o checkout mesmo com as vendas fechadas
// e desliga as métricas neste navegador, para o teste não contar como visita.
try {
  if (new URLSearchParams(location.search).get("teste") === "ym") {
    window.CONFIG.vendasAbertas = true;
    localStorage.setItem("va-disable", "true");
  }
} catch (e) {}
