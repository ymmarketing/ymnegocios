// Guarda interesse sem pagamento: lista de espera (participante), reserva de stand (expositor) e apoiadores.
import { cors, db, json, soDigitos } from "../_shared/comum.ts";

const TIPOS = new Set(["participante", "visitante", "expositor", "apoiador"]);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);
  const d = await req.json().catch(() => ({}));
  const fone = soDigitos(d.whatsapp);
  const tipo = TIPOS.has(d.tipo) ? d.tipo : "apoiador";
  if (!d.nome || fone.length < 10 || d.aceite !== true || (["expositor", "apoiador"].includes(tipo) && !d.marca))
    return json({ erro: "Preencha os campos obrigatórios e o aceite." }, 400);
  const corta = (v: unknown, n: number) => (v ? String(v).slice(0, n) : null);
  const { error } = await db().from("interesses").insert({
    tipo, nome: corta(d.nome, 120), whatsapp: fone, marca: corta(d.marca, 120),
    instagram: corta(d.instagram, 60), segmento: corta(d.segmento, 80), forma: corta(d.forma, 40),
  });
  return error ? json({ erro: "Não foi possível enviar agora." }, 500) : json({ ok: true });
});
